import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { canonicalRequestHash } from "../../packages/platform-idempotency/dist/index.js";
import {
  createDatabase,
  withTransaction,
} from "../../packages/platform-database/dist/index.js";
import { defineStatement } from "../../packages/platform-database/dist/owner.js";
import { createInvoicesStores } from "../../apps/invoices-service/dist/infrastructure/database/stores.js";
import {
  INVOICES_DATABASE,
  INVOICES_RUNTIME_ROLE,
  invoicesLiveProofEnabled,
  openInvoicesPostgres,
} from "./fixtures/invoices-postgres.mjs";

const skip = !invoicesLiveProofEnabled();

function envelopeFor(messageId, messageType, payload) {
  const occurredAt = new Date().toISOString();
  const traceparent = "00-11111111111111111111111111111111-2222222222222222-00";
  return {
    envelopeVersion: "1",
    messageId,
    messageType,
    occurredAt,
    producer: "invoices-service",
    correlationId: `corr_${messageId}`,
    causationId: null,
    traceparent,
    aggregate: {
      type: "Invoice",
      ref: "inv_01JAV3M8Z0A1B2C3D4E5F6G7H8",
      version: "1",
    },
    payload,
  };
}

function inboxMessage(messageId, envelope) {
  return {
    messageId,
    messageType: envelope.messageType,
    receivedAt: new Date().toISOString(),
    payloadHash: canonicalRequestHash(envelope),
    payload: envelope,
  };
}

void test(
  "GREEN a2: Inbox и Outbox идемпотентны на реальной транзакции владельца",
  { skip },
  async () => {
    const proof = await openInvoicesPostgres();
    const database = createDatabase({
      owner: "invoices-service",
      database: INVOICES_DATABASE,
      allowedDatabase: INVOICES_DATABASE,
      host: proof.host,
      port: proof.port,
      user: INVOICES_RUNTIME_ROLE,
      password: proof.runtimePassword,
      ssl: false,
      shutdownGraceMs: 40_000,
      pool: {
        max: 2,
        checkoutTimeoutMs: 1_000,
        lockTimeoutMs: 1_000,
        interactiveStatementTimeoutMs: 1_500,
        backgroundStatementTimeoutMs: 5_000,
        terminalTimeoutMs: 2_000,
        transactionTimeoutMs: 10_000,
        idleTimeoutMs: 30_000,
        maxLifetimeMs: 1_800_000,
      },
    });
    const signal = new AbortController().signal;
    await database.resource.start(signal);
    const { inbox, outbox } = createInvoicesStores(database);
    const admin = await proof.connect("postgres", proof.adminPassword);
    try {
      const messageId = `msg_${randomUUID()}`;
      const envelope = envelopeFor(
        messageId,
        "InvoiceMaterializationRequested.v1",
        { invoiceRef: "inv_01JAV3M8Z0A1B2C3D4E5F6G7H8", profile: "p" },
      );
      const message = inboxMessage(messageId, envelope);
      const first = await withTransaction(
        database,
        { mode: "background" },
        async (tx) => {
          const acquired = await inbox.begin(
            tx,
            message,
            "worker-a",
            Date.now(),
            30_000,
          );
          assert.equal(acquired.kind, "acquired");
          await inbox.markProcessed(
            tx,
            messageId,
            "worker-a",
            new Date().toISOString(),
          );
          return acquired;
        },
      );
      assert.equal(first.kind, "acquired");
      const replay = await withTransaction(
        database,
        { mode: "background" },
        (tx) => inbox.begin(tx, message, "worker-b", Date.now(), 30_000),
      );
      assert.deepEqual(replay, { kind: "duplicate", state: "Processed" });
      const changed = {
        ...message,
        payloadHash: canonicalRequestHash({
          ...envelope,
          payload: { other: true },
        }),
        payload: { ...envelope, payload: { other: true } },
      };
      const conflict = await withTransaction(
        database,
        { mode: "background" },
        (tx) => inbox.begin(tx, changed, "worker-c", Date.now(), 30_000),
      );
      assert.deepEqual(conflict, {
        kind: "conflict",
        reason: "payload_hash_mismatch",
      });
      assert.equal(
        (
          await admin.query(
            "SELECT count(*)::int AS n FROM invoices.inbox_messages WHERE message_id=$1",
            [messageId],
          )
        ).rows[0].n,
        1,
      );

      const headerRef = `hdr_${String(1).padStart(26, "0")}`;
      const insertHeader = defineStatement(
        database,
        `INSERT INTO invoices.invoice_headers
           (header_ref, provider_account_scope, supplier_invoice_ref, identity_state, semantic_hash)
         VALUES ($1,'aroma:supplier:1','INV-OUTBOX','Stable',$2)`,
      );
      const insertInvoice = defineStatement(
        database,
        `INSERT INTO invoices.invoices (invoice_ref, header_ref, state)
         VALUES ($1,$2,'InWork')`,
      );
      await withTransaction(database, { mode: "background" }, async (tx) => {
        await insertHeader(tx, [headerRef, "d".repeat(64)]);
        await insertInvoice(tx, ["inv_01JAV3M8Z0A1B2C3D4E5F6G7H8", headerRef]);
      });
      const outboxEnvelope = envelopeFor(
        "msg_outbox_proof",
        "InvoiceOrderAllocationsChanged.v1",
        { invoiceRef: "inv_01JAV3M8Z0A1B2C3D4E5F6G7H8" },
      );
      const outboxMessage = {
        messageId: "msg_outbox_proof",
        messageType: "InvoiceOrderAllocationsChanged.v1",
        topic: "coffee.invoices.events.v1",
        aggregateRef: "inv_01JAV3M8Z0A1B2C3D4E5F6G7H8",
        aggregateSequence: 1,
        ownerVersion: "1",
        partitionKey: "inv_01JAV3M8Z0A1B2C3D4E5F6G7H8",
        schemaVersion: "1",
        occurredAt: outboxEnvelope.occurredAt,
        correlationId: outboxEnvelope.correlationId,
        traceparent: outboxEnvelope.traceparent,
        envelope: outboxEnvelope,
        payload: outboxEnvelope.payload,
      };
      assert.equal(
        await withTransaction(database, { mode: "background" }, (tx) =>
          outbox.enqueue(tx, outboxMessage),
        ),
        "created",
      );
      assert.equal(
        await withTransaction(database, { mode: "background" }, (tx) =>
          outbox.enqueue(tx, outboxMessage),
        ),
        "duplicate",
      );
      assert.equal(
        (
          await admin.query(
            "SELECT count(*)::int AS n FROM invoices.outbox_messages",
          )
        ).rows[0].n,
        1,
      );
    } finally {
      await admin.end();
      await database.resource.stop(signal);
      await proof.close();
    }
  },
);

void test(
  "GREEN a3: откат транзакции владельца не оставляет частичных записей",
  { skip },
  async () => {
    const proof = await openInvoicesPostgres();
    const database = createDatabase({
      owner: "invoices-service",
      database: INVOICES_DATABASE,
      allowedDatabase: INVOICES_DATABASE,
      host: proof.host,
      port: proof.port,
      user: INVOICES_RUNTIME_ROLE,
      password: proof.runtimePassword,
      ssl: false,
      shutdownGraceMs: 40_000,
      pool: {
        max: 1,
        checkoutTimeoutMs: 1_000,
        lockTimeoutMs: 1_000,
        interactiveStatementTimeoutMs: 1_500,
        backgroundStatementTimeoutMs: 5_000,
        terminalTimeoutMs: 2_000,
        transactionTimeoutMs: 10_000,
        idleTimeoutMs: 30_000,
        maxLifetimeMs: 1_800_000,
      },
    });
    const signal = new AbortController().signal;
    await database.resource.start(signal);
    const { inbox, outbox } = createInvoicesStores(database);
    const admin = await proof.connect("postgres", proof.adminPassword);
    try {
      const messageId = `msg_${randomUUID()}`;
      const envelope = envelopeFor(
        messageId,
        "InvoiceMaterializationRequested.v1",
        { invoiceRef: "inv_01JAV3M8Z0A1B2C3D4E5F6G7H8" },
      );
      const outboxEnvelope = envelopeFor(
        "msg_rollback_proof",
        "InvoiceOrderAllocationsChanged.v1",
        { invoiceRef: "inv_01JAV3M8Z0A1B2C3D4E5F6G7H8" },
      );
      const outboxMessage = {
        messageId: "msg_rollback_proof",
        messageType: "InvoiceOrderAllocationsChanged.v1",
        topic: "coffee.invoices.events.v1",
        aggregateRef: "inv_01JAV3M8Z0A1B2C3D4E5F6G7H8",
        aggregateSequence: 1,
        ownerVersion: "1",
        partitionKey: "inv_01JAV3M8Z0A1B2C3D4E5F6G7H8",
        schemaVersion: "1",
        occurredAt: outboxEnvelope.occurredAt,
        correlationId: outboxEnvelope.correlationId,
        traceparent: outboxEnvelope.traceparent,
        envelope: outboxEnvelope,
        payload: outboxEnvelope.payload,
      };
      await assert.rejects(
        withTransaction(database, { mode: "background" }, async (tx) => {
          const rollbackHeaderRef = `hdr_${String(2).padStart(26, "0")}`;
          await defineStatement(
            database,
            `INSERT INTO invoices.invoice_headers
               (header_ref, provider_account_scope, supplier_invoice_ref, identity_state, semantic_hash)
             VALUES ($1,'aroma:supplier:1','INV-ROLLBACK','Stable',$2)`,
          )(tx, [rollbackHeaderRef, "e".repeat(64)]);
          await defineStatement(
            database,
            `INSERT INTO invoices.invoices (invoice_ref, header_ref, state)
             VALUES ('inv_01JAV3M8Z0A1B2C3D4E5F6G7H8',$1,'InWork')`,
          )(tx, [rollbackHeaderRef]);
          await inbox.begin(
            tx,
            inboxMessage(messageId, envelope),
            "worker-rollback",
            Date.now(),
            30_000,
          );
          await outbox.enqueue(tx, outboxMessage);
          throw new Error("rollback proof");
        }),
        () => true,
      );
      for (const table of [
        "invoice_headers",
        "invoices",
        "inbox_messages",
        "outbox_messages",
      ])
        assert.equal(
          (
            await admin.query(
              `SELECT count(*)::int AS n FROM invoices.${table}`,
            )
          ).rows[0].n,
          0,
          `${table}: частичная запись осталась после отката`,
        );
    } finally {
      await admin.end();
      await database.resource.stop(signal);
      await proof.close();
    }
  },
);
