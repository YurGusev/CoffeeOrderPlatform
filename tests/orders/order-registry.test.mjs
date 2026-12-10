import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

const contractRequire = createRequire(
  new URL("../../packages/platform-time/package.json", import.meta.url),
);
globalThis.Temporal = contractRequire("@js-temporal/polyfill").Temporal;
const {
  OrderListError,
  decodeOrderListCursor,
  encodeOrderListCursor,
  parseInvoiceRegistryQuery,
  parseOrderListQuery,
} = await import("../../apps/orders-service/dist/domain/order-list.js");
const { invoiceFiltersAvailable, projectionDecision } =
  await import("../../apps/orders-service/dist/domain/invoice-projection.js");

const ORDER_REF = "ord_01ARZ3NDEKTSV4RRFFQ69G5FAV";
const INVOICE_REF = "inv_01ARZ3NDEKTSV4RRFFQ69G5FAV";
const CUSTOMER_REF = "cus_01ARZ3NDEKTSV4RRFFQ69G5FAV";
const NOW = "2026-12-09T10:00:00.000000Z";

function code(action) {
  try {
    action();
    return null;
  } catch (error) {
    assert.ok(error instanceof OrderListError, "ожидался OrderListError");
    return error.code;
  }
}

void test("listOrders: invoiceRef и withoutInvoice фильтры", () => {
  const byInvoice = parseOrderListQuery({ invoiceRef: INVOICE_REF });
  assert.equal(byInvoice.filter.invoiceRef, INVOICE_REF);
  assert.equal(byInvoice.filter.withoutInvoice, undefined);
  const withoutInvoice = parseOrderListQuery({ withoutInvoice: "true" });
  assert.equal(withoutInvoice.filter.withoutInvoice, true);
  assert.equal(
    code(() =>
      parseOrderListQuery({ invoiceRef: INVOICE_REF, withoutInvoice: "true" }),
    ),
    "VALIDATION_FAILED",
  );
  assert.equal(
    code(() => parseOrderListQuery({ withoutInvoice: "false" })),
    "VALIDATION_FAILED",
  );
  assert.equal(
    code(() =>
      parseOrderListQuery({ invoiceRef: "ord_01ARZ3NDEKTSV4RRFFQ69G5FAV" }),
    ),
    "VALIDATION_FAILED",
  );
});

void test("listOrders: filterHash учитывает invoice-фильтры и сбрасывает старый cursor", () => {
  const base = parseOrderListQuery({});
  const withInvoice = parseOrderListQuery({ invoiceRef: INVOICE_REF });
  const withoutInvoice = parseOrderListQuery({ withoutInvoice: "true" });
  assert.notEqual(base.filterHash, withInvoice.filterHash);
  assert.notEqual(withInvoice.filterHash, withoutInvoice.filterHash);
  const cursor = encodeOrderListCursor(
    { createdAt: NOW, orderRef: ORDER_REF },
    withInvoice.filterHash,
  );
  assert.deepEqual(decodeOrderListCursor(cursor, withInvoice.filterHash), {
    createdAt: NOW,
    orderRef: ORDER_REF,
  });
  assert.equal(
    code(() => decodeOrderListCursor(cursor, base.filterHash)),
    "INVALID_CURSOR",
  );
});

void test("порядок и defaults реестра счетов", () => {
  const parsed = parseInvoiceRegistryQuery({});
  assert.equal(parsed.limit, 20);
  assert.equal(parsed.direction, "desc");
  assert.equal(
    parseInvoiceRegistryQuery({ sort: "createdAt:asc" }).direction,
    "asc",
  );
  assert.equal(
    code(() => parseInvoiceRegistryQuery({ sort: "invoiceRef:asc" })),
    "VALIDATION_FAILED",
  );
  assert.equal(
    code(() => parseInvoiceRegistryQuery({ withoutInvoice: "true" })),
    "VALIDATION_FAILED",
  );
  // sort — только у реестра; /orders не должен молча игнорировать его.
  assert.equal(
    code(() => parseOrderListQuery({ sort: "createdAt:asc" })),
    "VALIDATION_FAILED",
  );
  assert.equal(
    code(() => parseInvoiceRegistryQuery({ limit: "0" })),
    "VALIDATION_FAILED",
  );
  assert.equal(
    code(() => parseInvoiceRegistryQuery({ limit: "51" })),
    "VALIDATION_FAILED",
  );
});

void test("готовность счётной проекции: ready / lag / stale / quarantine", () => {
  const facts = {
    ready: true,
    lagMessages: 0,
    lastPollAt: NOW,
    quarantined: false,
    now: NOW,
  };
  assert.deepEqual(projectionDecision(facts), { state: "ready", reason: null });
  assert.equal(invoiceFiltersAvailable(facts), true);
  assert.deepEqual(projectionDecision({ ...facts, lagMessages: 3 }), {
    state: "lagging",
    reason: "LAG",
  });
  assert.equal(invoiceFiltersAvailable({ ...facts, lagMessages: 3 }), false);
  assert.deepEqual(projectionDecision({ ...facts, ready: false }), {
    state: "unavailable",
    reason: "NOT_READY",
  });
  assert.deepEqual(projectionDecision({ ...facts, quarantined: true }), {
    state: "unavailable",
    reason: "QUARANTINE",
  });
  assert.deepEqual(
    projectionDecision({ ...facts, lastPollAt: "2026-12-09T09:59:00.000000Z" }),
    { state: "lagging", reason: "HEALTH_STALE" },
  );
  assert.deepEqual(
    projectionDecision({ ...facts, lastPollAt: "2026-12-09T09:50:00.000000Z" }),
    { state: "unavailable", reason: "HEALTH_STALE" },
  );
  // Fail closed: тот же предикат, что у реестра — без heartbeat фильтры 503.
  assert.equal(invoiceFiltersAvailable({ ...facts, lastPollAt: null }), false);
  assert.equal(invoiceFiltersAvailable({ ...facts, lagMessages: null }), true);
  assert.equal(
    invoiceFiltersAvailable({
      ...facts,
      lastPollAt: "2026-12-09T09:59:00.000000Z",
    }),
    false,
  );
});

void test("фильтр заказов принимает customerRef и отклоняет неизвестные параметры", () => {
  const parsed = parseOrderListQuery({ customerRef: CUSTOMER_REF, limit: "5" });
  assert.equal(parsed.filter.customerRef, CUSTOMER_REF);
  assert.equal(parsed.limit, 5);
  assert.equal(
    code(() => parseOrderListQuery({ unknown: "1" })),
    "VALIDATION_FAILED",
  );
  assert.equal(
    code(() =>
      parseOrderListQuery({ createdFrom: "2026-13-09T10:00:00.000000Z" }),
    ),
    "VALIDATION_FAILED",
  );
});
