import assert from "node:assert/strict";
import test from "node:test";
import {
  decodeInvoiceEnvelope,
  readAllocationsSnapshot,
} from "../../apps/orders-invoice-consumer/dist/application/messages.js";
import {
  invoiceMessageRef,
  revisionDecision,
} from "../../apps/orders-invoice-consumer/dist/infrastructure/projection-store.js";

const INVOICE_REF = "inv_01ARZ3NDEKTSV4RRFFQ69G5FAV";
const ORDER_REF = "ord_01ARZ3NDEKTSV4RRFFQ69G5FAV";
const ITEM_REF = "itm_01ARZ3NDEKTSV4RRFFQ69G5FAV";
const ALLOCATION_REF = "alc_01ARZ3NDEKTSV4RRFFQ69G5FAV";

function allocation(overrides = {}) {
  return {
    allocationRef: ALLOCATION_REF,
    orderRef: ORDER_REF,
    orderItemRef: ITEM_REF,
    quantity: "1.000",
    allocatedMinor: "12000",
    currency: "RUB",
    allocationStatus: "Applied",
    ...overrides,
  };
}
function envelope(payload, overrides = {}) {
  return {
    envelopeVersion: "1",
    messageId: "msg_01ARZ3NDEKTSV4RRFFQ69G5FAV",
    messageType: "InvoiceOrderAllocationsChanged.v1",
    occurredAt: "2026-12-09T10:00:00.000000Z",
    producer: "invoices-command-handler",
    correlationId: "corr-1",
    causationId: null,
    traceparent: null,
    aggregate: { type: "Invoice", ref: INVOICE_REF, version: "2" },
    payload,
    ...overrides,
  };
}
function payload(overrides = {}) {
  return {
    invoiceRef: INVOICE_REF,
    sequence: "2",
    allocations: [allocation()],
    ...overrides,
  };
}
function rejects(action) {
  assert.throws(action, TypeError);
}

void test("v1: валидный полный снимок и payload hash", () => {
  const decoded = decodeInvoiceEnvelope(envelope(payload()));
  const snapshot = readAllocationsSnapshot(decoded);
  assert.equal(snapshot.invoiceRef, INVOICE_REF);
  assert.equal(snapshot.sequence, "2");
  assert.equal(snapshot.allocations.length, 1);
  assert.match(snapshot.payloadHash, /^[0-9a-f]{64}$/u);
});

void test("снимок: hash не зависит от порядка allocations", () => {
  const second = allocation({
    allocationRef: "alc_01ARZ3NDEKTSV4RRFFQ69G5FAB",
    orderItemRef: "itm_01ARZ3NDEKTSV4RRFFQ69G5FAB",
  });
  const forward = readAllocationsSnapshot(
    decodeInvoiceEnvelope(
      envelope(payload({ allocations: [allocation(), second] })),
    ),
  );
  const reversed = readAllocationsSnapshot(
    decodeInvoiceEnvelope(
      envelope(payload({ allocations: [second, allocation()] })),
    ),
  );
  assert.equal(forward.payloadHash, reversed.payloadHash);
});

void test("снимок: InvoiceRef и quantity ограничены схемой", () => {
  const lower = "inv_01arz3ndektsv4rrffq69g5fav";
  rejects(() =>
    decodeInvoiceEnvelope(
      envelope(
        {
          invoiceRef: lower,
          sequence: "2",
          allocations: [allocation()],
        },
        { aggregate: { type: "Invoice", ref: lower, version: "2" } },
      ),
    ),
  );
  rejects(() =>
    readAllocationsSnapshot(
      decodeInvoiceEnvelope(
        envelope(
          payload({ allocations: [allocation({ quantity: "1234567.000" })] }),
        ),
      ),
    ),
  );
  assert.equal(
    readAllocationsSnapshot(
      decodeInvoiceEnvelope(
        envelope(
          payload({ allocations: [allocation({ quantity: "999999.999" })] }),
        ),
      ),
    ).allocations[0].quantity,
    "999999.999",
  );
});

void test("v1 отклоняет пустой состав, v2 разрешает пустой snapshot", () => {
  rejects(() =>
    readAllocationsSnapshot(
      decodeInvoiceEnvelope(envelope(payload({ allocations: [] }))),
    ),
  );
  const v2 = envelope(
    {
      invoiceRef: INVOICE_REF,
      schemaVersion: "2",
      sequence: "2",
      allocations: [],
    },
    { messageType: "InvoiceOrderAllocationsChanged.v2" },
  );
  assert.equal(
    readAllocationsSnapshot(decodeInvoiceEnvelope(v2)).allocations.length,
    0,
  );
  const v2WithoutVersion = envelope(
    { invoiceRef: INVOICE_REF, sequence: "2", allocations: [] },
    { messageType: "InvoiceOrderAllocationsChanged.v2" },
  );
  rejects(() =>
    readAllocationsSnapshot(decodeInvoiceEnvelope(v2WithoutVersion)),
  );
});

void test("envelope: producer, aggregate и invoiceRef согласованы", () => {
  rejects(() =>
    decodeInvoiceEnvelope(envelope(payload(), { producer: "orders-service" })),
  );
  rejects(() =>
    decodeInvoiceEnvelope(
      envelope(payload({ invoiceRef: "inv_01ARZ3NDEKTSV4RRFFQ69G5FAA" })),
    ),
  );
  rejects(() =>
    decodeInvoiceEnvelope(
      envelope(payload(), {
        aggregate: { type: "Invoice", ref: INVOICE_REF, version: "3" },
      }),
    ),
  );
  rejects(() => decodeInvoiceEnvelope(envelope(payload({ sequence: "0" }))));
});

void test("снимок: уникальность, валюта, статус и сумма", () => {
  rejects(() =>
    readAllocationsSnapshot(
      decodeInvoiceEnvelope(
        envelope(payload({ allocations: [allocation(), allocation()] })),
      ),
    ),
  );
  rejects(() =>
    readAllocationsSnapshot(
      decodeInvoiceEnvelope(
        envelope(payload({ allocations: [allocation({ currency: "USD" })] })),
      ),
    ),
  );
  rejects(() =>
    readAllocationsSnapshot(
      decodeInvoiceEnvelope(
        envelope(
          payload({ allocations: [allocation({ allocatedMinor: null })] }),
        ),
      ),
    ),
  );
  rejects(() =>
    readAllocationsSnapshot(
      decodeInvoiceEnvelope(
        envelope(
          payload({
            allocations: [allocation({ allocationStatus: "Pending" })],
          }),
        ),
      ),
    ),
  );
  rejects(() =>
    readAllocationsSnapshot(
      decodeInvoiceEnvelope(
        envelope(payload({ allocations: [allocation({ quantity: "0.000" })] })),
      ),
    ),
  );
});

void test("решение по ревизии: apply / stale / duplicate / conflict", () => {
  const current = { last_source_sequence: "5", payload_hash: "a".repeat(64) };
  assert.equal(
    revisionDecision(undefined, { sequence: "1", payloadHash: "b" }),
    "apply",
  );
  assert.equal(
    revisionDecision(current, { sequence: "6", payloadHash: "b" }),
    "apply",
  );
  assert.equal(
    revisionDecision(current, { sequence: "4", payloadHash: "b" }),
    "stale",
  );
  assert.equal(
    revisionDecision(current, { sequence: "5", payloadHash: "a".repeat(64) }),
    "duplicate",
  );
  assert.equal(
    revisionDecision(current, { sequence: "5", payloadHash: "b".repeat(64) }),
    "conflict",
  );
});

void test("message id инвалидации детерминирован", () => {
  const first = invoiceMessageRef(INVOICE_REF, "2", ORDER_REF);
  assert.match(first, /^msg_[0-9A-HJKMNP-TV-Z]{26}$/u);
  assert.equal(first, invoiceMessageRef(INVOICE_REF, "2", ORDER_REF));
  assert.notEqual(first, invoiceMessageRef(INVOICE_REF, "3", ORDER_REF));
  assert.notEqual(
    first,
    invoiceMessageRef(INVOICE_REF, "2", "ord_01ARZ3NDEKTSV4RRFFQ69G5FAA"),
  );
});
