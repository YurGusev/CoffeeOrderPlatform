import assert from "node:assert/strict";
import { test } from "node:test";
import {
  INVOICES_DATABASE,
  INVOICES_RUNTIME_ROLE,
  invoicesLiveProofEnabled,
  openInvoicesPostgres,
} from "./fixtures/invoices-postgres.mjs";

const skip = !invoicesLiveProofEnabled();

let sequence = 0;
function ref(prefix) {
  sequence += 1;
  return `${prefix}${String(sequence).padStart(26, "0")}`;
}

void test(
  "GREEN a1: миграции создают invoices-схему, не трогая чужие схемы",
  { skip },
  async () => {
    const proof = await openInvoicesPostgres();
    try {
      assert.deepEqual(proof.migrations, [
        "0001_invoices_schema.sql",
        "0002_invoices_indexes.sql",
        "0003_invoices_outbox_inbox.sql",
      ]);
      assert.deepEqual(
        proof.foreignSchemaBefore,
        proof.foreignSchemaAfter,
        "миграции не должны создавать/удалять объекты вне схемы invoices",
      );
      const admin = await proof.connect("postgres", proof.adminPassword);
      try {
        const tables = (
          await admin.query(
            "SELECT tablename FROM pg_tables WHERE schemaname='invoices' ORDER BY tablename",
          )
        ).rows.map((row) => row.tablename);
        assert.deepEqual(tables, [
          "allocations",
          "inbox_messages",
          "inbox_quarantine",
          "invoice_header_observations",
          "invoice_headers",
          "invoices",
          "outbox_messages",
          "review",
          "revisions",
        ]);
        const grants = (
          await admin.query(
            `SELECT table_name, string_agg(privilege_type, ',' ORDER BY privilege_type) AS privileges
               FROM information_schema.role_table_grants
              WHERE grantee=$1 AND table_schema='invoices'
              GROUP BY table_name ORDER BY table_name`,
            [INVOICES_RUNTIME_ROLE],
          )
        ).rows;
        assert.deepEqual(
          Object.fromEntries(
            grants.map((row) => [row.table_name, row.privileges]),
          ),
          {
            allocations: "INSERT,SELECT,UPDATE",
            inbox_messages: "INSERT,SELECT,UPDATE",
            inbox_quarantine: "INSERT,SELECT",
            invoice_header_observations: "INSERT,SELECT",
            invoice_headers: "INSERT,SELECT,UPDATE",
            invoices: "INSERT,SELECT,UPDATE",
            outbox_messages: "INSERT,SELECT,UPDATE",
            review: "INSERT,SELECT,UPDATE",
            revisions: "INSERT,SELECT",
          },
        );
        assert.equal(
          (
            await admin.query(
              "SELECT has_schema_privilege($1,'invoices','USAGE') AS usage",
              [INVOICES_RUNTIME_ROLE],
            )
          ).rows[0].usage,
          true,
        );
        assert.equal(
          (await admin.query("SELECT current_database() AS name")).rows[0].name,
          INVOICES_DATABASE,
        );
      } finally {
        await admin.end();
      }
    } finally {
      await proof.close();
    }
  },
);

void test(
  "GREEN a1: identity/coverage-инварианты схемы работают на реальной БД",
  { skip },
  async () => {
    const proof = await openInvoicesPostgres();
    try {
      const admin = await proof.connect("postgres", proof.adminPassword);
      try {
        const header = (identityState, supplierRef) =>
          admin.query(
            `INSERT INTO invoices.invoice_headers
               (header_ref, provider_account_scope, supplier_invoice_ref, identity_state, semantic_hash)
             VALUES ($1,$2,$3,$4,$5)`,
            [
              ref("hdr_"),
              "aroma:supplier:1",
              supplierRef,
              identityState,
              "a".repeat(64),
            ],
          );
        await header("Stable", "INV-1");
        await assert.rejects(header("Stable", "INV-1"), /duplicate key/u);
        await header("Unstable", null);
        await header("Unstable", null);
        await assert.rejects(
          admin.query(
            `INSERT INTO invoices.invoice_headers
               (header_ref, provider_account_scope, supplier_invoice_ref, identity_state, semantic_hash)
             VALUES ($1,'aroma:supplier:1',NULL,'Stable',$2)`,
            [ref("hdr_"), "b".repeat(64)],
          ),
          /check constraint/u,
        );
        const invoiceRef = "inv_01JAV3M8Z0A1B2C3D4E5F6G7H8";
        const headerRef = (
          await admin.query(
            "SELECT header_ref FROM invoices.invoice_headers WHERE supplier_invoice_ref='INV-1'",
          )
        ).rows[0].header_ref;
        await admin.query(
          `INSERT INTO invoices.invoices (invoice_ref, header_ref, state, total_minor)
           VALUES ($1,$2,'InWork',1000)`,
          [invoiceRef, headerRef],
        );
        const allocation = (status, minor) =>
          admin.query(
            `INSERT INTO invoices.allocations
               (allocation_ref, invoice_ref, order_ref, order_item_ref, quantity_milli, allocated_minor, allocation_status)
             VALUES ($1,$2,'ord_1','itm_1',1500,$3,$4)`,
            [ref("alc_"), invoiceRef, minor, status],
          );
        await assert.rejects(allocation("Applied", null), /check constraint/u);
        await assert.rejects(allocation("Pending", 10), /check constraint/u);
        await allocation("Applied", 10);
        await assert.rejects(
          admin.query(
            `INSERT INTO invoices.review (review_ref, reason_code, state)
             VALUES ($1,'coverage_mismatch','Open')`,
            [ref("rvw_")],
          ),
          /check constraint/u,
        );
      } finally {
        await admin.end();
      }
    } finally {
      await proof.close();
    }
  },
);
