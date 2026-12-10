import { createHash, randomUUID } from "node:crypto";
import {
  withTransaction,
  type Database,
  type Transaction,
} from "@coffee-platform/database";
import { defineStatement } from "@coffee-platform/database/owner";
import type { KafkaEnvelope } from "@coffee-platform/kafka-runtime";
import { InboxProcessingError } from "@coffee-platform/inbox";
import {
  createSqlOutboxStore,
  type OutboxStore,
} from "@coffee-platform/outbox";
import { toInstant } from "@coffee-platform/platform-time";
import {
  decodeInvoiceEnvelope,
  readAllocationsSnapshot,
  type InvoiceAllocation,
  type InvoiceEnvelope,
} from "../application/messages.js";

export const INVOICE_EVENTS_TOPIC = "coffee.invoices.events.v1";
export const REALTIME_TOPIC = "coffee.realtime.invalidate.v1";

type StateRow = Readonly<{
  last_source_sequence: string;
  payload_hash: string;
}>;
type AllocationRow = Readonly<{ order_ref: string }>;
type BumpRow = Readonly<{ projection_version: string }>;
type SequenceRow = Readonly<{ sequence: string }>;

function permanent(reason: string): never {
  throw new InboxProcessingError({ kind: "permanent", reason });
}
function instant(value: string): string {
  return toInstant(value.replace(" ", "T")).toString();
}
/**
 * Решение по ревизии: stale игнорируется, повтор с тем же payload — no-op,
 * тот же sequence с другим payload — конфликт (карантин, HTTP fail closed).
 */
export type RevisionDecision = "apply" | "stale" | "duplicate" | "conflict";
export function revisionDecision(
  current:
    | Readonly<{ last_source_sequence: string; payload_hash: string }>
    | undefined,
  incoming: Readonly<{ sequence: string; payloadHash: string }>,
): RevisionDecision {
  if (current === undefined) return "apply";
  const previous = BigInt(current.last_source_sequence);
  const next = BigInt(incoming.sequence);
  if (next < previous) return "stale";
  if (next === previous)
    return current.payload_hash === incoming.payloadHash
      ? "duplicate"
      : "conflict";
  return "apply";
}

/** Детерминированный message id: повторная доставка не плодит инвалидации. */
export function invoiceMessageRef(
  invoiceRef: string,
  sequence: string,
  orderRef: string,
): string {
  const digest = createHash("sha256")
    .update(`invoice-projection|${invoiceRef}|${sequence}|${orderRef}`)
    .digest();
  const alphabet = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
  let value = BigInt(`0x${digest.subarray(0, 16).toString("hex")}`) << 2n;
  let suffix = "";
  for (let index = 0; index < 26; index++) {
    suffix = alphabet[Number(value & 31n)] + suffix;
    value >>= 5n;
  }
  return `msg_${suffix}`;
}

export type InvoiceProjectionStore = Readonly<{
  handle: (
    transaction: Transaction,
    envelope: KafkaEnvelope,
    signal: AbortSignal,
  ) => Promise<void>;
  heartbeat: (transaction: Transaction) => Promise<void>;
  recordLag: (lag: number) => Promise<void>;
  outbox: OutboxStore;
}>;

export function createInvoiceProjectionStore(
  database: Database,
): InvoiceProjectionStore {
  const selectState = defineStatement<StateRow, readonly [string]>(
    database,
    `SELECT last_source_sequence::text AS last_source_sequence, payload_hash
       FROM orders.invoice_projection WHERE invoice_ref = $1 FOR UPDATE`,
  );
  const selectAllocations = defineStatement<AllocationRow, readonly [string]>(
    database,
    `SELECT order_ref FROM orders.invoice_projection_allocation WHERE invoice_ref = $1`,
  );
  const deleteAllocations = defineStatement<never, readonly [string]>(
    database,
    `DELETE FROM orders.invoice_projection_allocation WHERE invoice_ref = $1`,
  );
  const upsertState = defineStatement<
    never,
    readonly [string, string, string, string, number]
  >(
    database,
    `INSERT INTO orders.invoice_projection
       (invoice_ref, last_source_sequence, payload_hash, source_message_id, allocation_count)
     VALUES ($1, $2::bigint, $3, $4, $5)
     ON CONFLICT (invoice_ref) DO UPDATE SET
       last_source_sequence = EXCLUDED.last_source_sequence,
       payload_hash = EXCLUDED.payload_hash,
       source_message_id = EXCLUDED.source_message_id,
       allocation_count = EXCLUDED.allocation_count,
       received_at = transaction_timestamp()`,
  );
  const insertAllocation = defineStatement<
    never,
    readonly [
      string,
      string,
      string,
      string,
      string,
      string | null,
      "RUB",
      string,
    ]
  >(
    database,
    `INSERT INTO orders.invoice_projection_allocation
       (invoice_ref, allocation_ref, order_ref, order_item_ref, quantity,
        allocated_minor, currency, allocation_status)
     VALUES ($1, $2, $3, $4, $5::numeric, $6::bigint, $7, $8)`,
  );
  /** Sanctioned bump: только эта функция двигает Card projection_version. */
  const bumpCard = defineStatement<BumpRow, readonly [string]>(
    database,
    `SELECT projection_version::text AS projection_version
       FROM orders.write_card_projection($1, NULL::jsonb)`,
  );
  const nextOutboxSequence = defineStatement<SequenceRow, readonly [string]>(
    database,
    `SELECT (COALESCE(max(aggregate_sequence), 0) + 1)::text AS sequence
       FROM orders.outbox_messages WHERE aggregate_ref = $1`,
  );
  const touchStatus = defineStatement<never, readonly [string]>(
    database,
    `UPDATE orders.invoice_projection_status
        SET last_applied_sequence = GREATEST(COALESCE(last_applied_sequence, 0), $1::bigint),
            last_processed_at = transaction_timestamp(),
            updated_at = transaction_timestamp()
      WHERE id`,
  );
  const recordLagStatement = defineStatement<never, readonly [number]>(
    database,
    `UPDATE orders.invoice_projection_status
        SET lag_messages = $1::bigint,
            updated_at = transaction_timestamp()
      WHERE id`,
  );
  const touchPoll = defineStatement<never, readonly []>(
    database,
    `UPDATE orders.invoice_projection_status
        SET last_poll_at = transaction_timestamp(),
            updated_at = transaction_timestamp()
      WHERE id`,
  );
  const outbox = createSqlOutboxStore(database, {
    schema: "orders",
    envelopeBytes: true,
    topics: [REALTIME_TOPIC],
  });

  async function replaceSet(
    transaction: Transaction,
    envelope: InvoiceEnvelope,
  ): Promise<void> {
    const snapshot = readAllocationsSnapshot(envelope);
    const current = (await selectState(transaction, [snapshot.invoiceRef]))
      .rows[0];
    const decision = revisionDecision(current, snapshot);
    if (decision === "stale" || decision === "duplicate") return;
    if (decision === "conflict")
      permanent("INVOICE_PROJECTION_REVISION_CONFLICT");
    const previousOrders = (
      await selectAllocations(transaction, [snapshot.invoiceRef])
    ).rows.map((row) => row.order_ref);
    const affected = [
      ...new Set([
        ...previousOrders,
        ...snapshot.allocations.map((allocation) => allocation.orderRef),
      ]),
    ].sort();
    await deleteAllocations(transaction, [snapshot.invoiceRef]);
    await upsertState(transaction, [
      snapshot.invoiceRef,
      snapshot.sequence,
      snapshot.payloadHash,
      envelope.messageId,
      snapshot.allocations.length,
    ]);
    for (const allocation of snapshot.allocations)
      await insertAllocation(transaction, [
        snapshot.invoiceRef,
        allocation.allocationRef,
        allocation.orderRef,
        allocation.orderItemRef,
        allocation.quantity,
        allocation.allocatedMinor,
        allocation.currency,
        allocation.allocationStatus,
      ]);
    for (const orderRef of affected) {
      const bumped = (await bumpCard(transaction, [orderRef])).rows[0];
      // Сирота или tombstone: проекция записана, карточка и outbox не двигаются.
      if (bumped === undefined) continue;
      const ownerVersion = bumped.projection_version;
      const next = (await nextOutboxSequence(transaction, [orderRef])).rows[0];
      if (next === undefined)
        throw new Error("INVOICE_PROJECTION_SEQUENCE_MISSING");
      const messageId = invoiceMessageRef(
        snapshot.invoiceRef,
        snapshot.sequence,
        orderRef,
      );
      const payload = {
        subjectType: "order",
        subjectRef: orderRef,
        ownerVersion,
        reason: "OrderChanged",
      };
      const occurredAt = instant(envelope.occurredAt);
      const result = await outbox.enqueue(transaction, {
        messageId,
        messageType: "RealtimeInvalidated.v1",
        topic: REALTIME_TOPIC,
        aggregateRef: orderRef,
        aggregateSequence: BigInt(next.sequence),
        ownerVersion,
        partitionKey: orderRef,
        schemaVersion: "1",
        envelope: {
          envelopeVersion: "1",
          messageId,
          messageType: "RealtimeInvalidated.v1",
          occurredAt,
          producer: "orders-invoice-consumer",
          correlationId: envelope.correlationId,
          causationId: envelope.messageId,
          traceparent: envelope.traceparent,
          aggregate: { type: "Order", ref: orderRef, version: ownerVersion },
          payload,
        },
        payload,
        occurredAt,
        correlationId: envelope.correlationId,
        causationId: envelope.messageId,
        traceparent: envelope.traceparent,
      });
      if (result === "conflict")
        throw new Error("INVOICE_PROJECTION_OUTBOX_CONFLICT");
    }
    await touchStatus(transaction, [snapshot.sequence]);
  }

  return {
    outbox,
    heartbeat: async (transaction) => {
      await touchPoll(transaction, []);
    },
    recordLag: async (lag) => {
      await withTransaction(
        database,
        { mode: "background", correlationId: randomUUID() },
        (transaction) => recordLagStatement(transaction, [lag]),
      );
    },
    handle: async (transaction, value, signal) => {
      signal.throwIfAborted();
      const envelope = decodeInvoiceEnvelope(value);
      await replaceSet(transaction, envelope);
    },
  };
}

export type { InvoiceAllocation };
