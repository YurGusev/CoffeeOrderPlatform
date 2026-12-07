import assert from "node:assert/strict";
import { test } from "node:test";
import {
  INVOICES_RUNTIME_ROLE,
  invoicesLiveProofEnabled,
  openInvoicesPostgres,
} from "./fixtures/invoices-postgres.mjs";

const skip = !invoicesLiveProofEnabled();

void test(
  "GREEN a1: runtime-роль работает через grants и не имеет DDL/DELETE",
  { skip },
  async () => {
    const proof = await openInvoicesPostgres();
    try {
      const runtime = await proof.connect(
        INVOICES_RUNTIME_ROLE,
        proof.runtimePassword,
      );
      try {
        await runtime.query(
          `INSERT INTO invoices.invoice_headers
             (header_ref, provider_account_scope, supplier_invoice_ref, identity_state, semantic_hash)
           VALUES ($1,'aroma:supplier:1','INV-GRANT','Stable',$2)`,
          [`hdr_${String(1).padStart(26, "0")}`, "c".repeat(64)],
        );
        assert.equal(
          (
            await runtime.query(
              "SELECT count(*)::int AS n FROM invoices.invoice_headers",
            )
          ).rows[0].n,
          1,
        );
        await assert.rejects(
          runtime.query("DELETE FROM invoices.invoice_headers"),
          (error) => error.code === "42501",
        );
        await assert.rejects(
          runtime.query("CREATE TABLE invoices.forbidden_ddl (id int)"),
          (error) => error.code === "42501",
        );
        await assert.rejects(
          runtime.query(
            "UPDATE invoices.inbox_quarantine SET reason='tampered'",
          ),
          (error) => error.code === "42501",
        );
      } finally {
        await runtime.end();
      }
    } finally {
      await proof.close();
    }
  },
);
