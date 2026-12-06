import assert from "node:assert/strict";
import { test } from "vitest";
import {
  aromaLabel,
  aromaTone,
  firstInvoiceLabel,
  invoiceGroupSummary,
  isAromaReview,
  orderRegistryParams,
  orderRegistryPath,
  parseOrdersRegistryResponse,
} from "../src/browser/api/order-registry.js";
import { queryKeys } from "../src/browser/app/query-keys.js";

const orderRef = "ord_01ARZ3NDEKTSV4RRFFQ69G5FAV";
const customerRef = "cus_01ARZ3NDEKTSV4RRFFQ69G5FAV";

const row = {
  orderRef,
  createdAt: "2026-09-28T12:00:00.000000Z",
  status: "Draft",
  customer: {
    customerRef,
    displayName: "Иван Петров",
    contactLabel: "+799••••4567",
  },
  invoiceRefs: ["inv_0001"],
  linePositionCount: 1,
  unitCount: 2,
  weightLabel: "250 г",
  composition: {
    firstItemName: "Капучино",
    firstItemSize: "250 мл",
    extraCount: 0,
  },
  totalMinor: "50000",
  currency: "RUB",
  aroma: { state: "NotRequested", blockerCount: 0 },
  payment: { state: "unpaid", paidAt: null },
  allowedActions: ["open-card"],
} as const;

const envelope = {
  nextCursor: null,
  summary: {
    ordersTotal: 1,
    draftCount: 1,
    confirmedCount: 0,
    aromaReviewCount: 0,
    totalMinor: "50000",
    currency: "RUB",
  },
  page: {
    positionCount: 1,
    unitCount: 2,
    totalMinor: "50000",
    currency: "RUB",
  },
  projection: { state: "ready", watermark: "2026-09-28T12:00:00.000000Z" },
} as const;

const group = {
  groupRef: "inv_0001",
  invoiceRef: "inv_0001",
  orderCount: 1,
  draftCount: 1,
  clientCount: 1,
  totals: {
    positionCount: 1,
    unitCount: 2,
    totalMinor: "50000",
    currency: "RUB",
  },
  aroma: { inCartCount: 0, reviewCount: 0 },
  partial: false,
  orders: [row],
} as const;

test("реестр адресует два серверных чтения и не трогает /orders", () => {
  assert.equal(
    orderRegistryPath("invoices"),
    "/api/client-v1/order-registry/invoices",
  );
  assert.equal(orderRegistryPath("list"), "/api/client-v1/order-registry");
  assert.ok(!orderRegistryPath("list").startsWith("/api/client-v1/orders"));
});

test("параметры реестра: limit/sort по умолчанию, пустые поля отбрасываются", () => {
  const defaults = orderRegistryParams({});
  assert.equal(defaults.limit, "20");
  assert.equal(defaults.sort, "createdAt:desc");
  assert.equal(defaults.cursor, undefined);
  assert.equal(defaults.status, undefined);
  assert.equal(defaults.withoutInvoice, undefined);
  const params = orderRegistryParams({
    cursor: "cursor-1",
    customerRef,
    invoiceRef: "inv_0001",
    limit: 5,
    orderRef,
    sort: "createdAt:asc",
    withoutInvoice: true,
  });
  assert.equal(params.limit, "5");
  assert.equal(params.cursor, "cursor-1");
  assert.equal(params.customerRef, customerRef);
  assert.equal(params.orderRef, orderRef);
  assert.equal(params.sort, "createdAt:asc");
  assert.equal(params.withoutInvoice, "true");
  assert.throws(() => orderRegistryParams({ limit: 0 }), /1\.\.50/u);
  assert.throws(() => orderRegistryParams({ limit: 51 }), /1\.\.50/u);
  assert.throws(() => orderRegistryParams({ limit: 1.5 }), /целым/u);
  const filters = orderRegistryParams({
    createdFrom: "2026-09-01T00:00:00.000Z",
    createdTo: "2026-10-01T00:00:00.000Z",
    invoiceRef: "inv_0001",
    segment: "aroma-review",
    status: "Draft",
    withoutInvoice: false,
  });
  assert.equal(filters.status, "Draft");
  assert.equal(filters.segment, "aroma-review");
  assert.equal(filters.createdFrom, "2026-09-01T00:00:00.000Z");
  assert.equal(filters.createdTo, "2026-10-01T00:00:00.000Z");
  assert.equal(filters.invoiceRef, "inv_0001");
  assert.equal(filters.withoutInvoice, undefined);
  assert.throws(() => orderRegistryParams({ limit: -1 }), /1\.\.50/u);
  assert.equal(orderRegistryParams({ limit: 1 }).limit, "1");
  assert.equal(orderRegistryParams({ limit: 50 }).limit, "50");
});

test("ответ «По счетам» принимается с groups и получает mode", () => {
  const parsed = parseOrdersRegistryResponse(
    "invoices",
    { ...envelope, groups: [group] },
    "GET /api/client-v1/order-registry/invoices",
  );
  assert.equal(parsed.mode, "invoices");
  assert.equal(
    parsed.groups[0]?.orders[0]?.customer.contactLabel,
    "+799••••4567",
  );
  assert.equal(parsed.summary.ordersTotal, 1);
});

test("ответ «Список» принимается с items и получает mode", () => {
  const parsed = parseOrdersRegistryResponse(
    "list",
    { ...envelope, items: [row] },
    "GET /api/client-v1/order-registry",
  );
  assert.equal(parsed.mode, "list");
  assert.equal(parsed.items[0]?.orderRef, orderRef);
});

test("локальная схема реестра строгая: пропуск и лишнее поле падают", () => {
  const { groups: _groups, ...withoutGroups } = {
    ...envelope,
    groups: [group],
  };
  assert.throws(
    () => parseOrdersRegistryResponse("invoices", withoutGroups, "реестр"),
    /groups|required/u,
  );
  assert.throws(
    () =>
      parseOrdersRegistryResponse(
        "list",
        { ...envelope, items: [{ ...row, unexpected: 1 }] },
        "реестр",
      ),
    /unexpected|additional/u,
  );
  assert.throws(
    () =>
      parseOrdersRegistryResponse(
        "list",
        {
          ...envelope,
          projection: { state: "unknown", watermark: null },
          items: [],
        },
        "реестр",
      ),
    /projection/u,
  );
  assert.deepEqual(
    parseOrdersRegistryResponse(
      "invoices",
      { ...envelope, groups: [] },
      "реестр",
    ).groups,
    [],
  );
  assert.deepEqual(
    parseOrdersRegistryResponse("list", { ...envelope, items: [] }, "реестр")
      .items,
    [],
  );
  const { customer: _customer, ...rowWithoutCustomer } = row;
  assert.throws(
    () =>
      parseOrdersRegistryResponse(
        "list",
        { ...envelope, items: [rowWithoutCustomer] },
        "реестр",
      ),
    /customer|required/u,
  );
  assert.throws(
    () =>
      parseOrdersRegistryResponse(
        "list",
        { ...envelope, items: [{ ...row, status: "Unknown" }] },
        "реестр",
      ),
    /status|enum/u,
  );
});

test("групповая сводка и первый счёт повторяют тексты 4.7", () => {
  assert.equal(
    invoiceGroupSummary({
      aroma: { inCartCount: 2, reviewCount: 0 },
      orderCount: 2,
    }).label,
    "В корзине · 2/2",
  );
  assert.equal(
    invoiceGroupSummary({
      aroma: { inCartCount: 1, reviewCount: 1 },
      orderCount: 2,
    }).label,
    "1/2 в корзине",
  );
  assert.equal(
    invoiceGroupSummary({
      aroma: { inCartCount: 0, reviewCount: 1 },
      orderCount: 2,
    }).tone,
    "warning",
  );
  assert.equal(
    invoiceGroupSummary({
      aroma: { inCartCount: 0, reviewCount: 0 },
      orderCount: 0,
    }).label,
    "Не подтверждено",
  );
  assert.deepEqual(firstInvoiceLabel([]), { extra: 0, label: "Без счёта" });
  assert.deepEqual(firstInvoiceLabel(["inv_0001"]), {
    extra: 0,
    label: "inv_0001",
  });
  assert.deepEqual(firstInvoiceLabel(["inv_0001", "inv_0002"]), {
    extra: 1,
    label: "inv_0001",
  });
});

test("AROMA: подписи и состояния проверки совпадают с 4.7", () => {
  assert.equal(aromaLabel("InSync"), "В корзине");
  assert.equal(aromaLabel("NotRequested"), "Не отправлен");
  assert.equal(aromaLabel("UnknownOutcome"), "Исход неизвестен");
  assert.equal(isAromaReview("OutOfSync"), true);
  assert.equal(isAromaReview("Blocked"), true);
  assert.equal(isAromaReview("UnknownOutcome"), true);
  assert.equal(isAromaReview("Converging"), false);
  assert.equal(aromaTone("InSync"), "success");
  assert.equal(aromaTone("Blocked"), "warning");
  assert.equal(aromaTone("PendingObservation"), "neutral");
});

test("ключ реестра отделён от list/detail и нормализует limit и sort", () => {
  assert.deepEqual(queryKeys.ordersRegistry("invoices", {}), [
    "orders",
    "registry",
    "invoices",
    { limit: 20, sort: "createdAt:desc" },
  ]);
  assert.notDeepEqual(
    queryKeys.ordersRegistry("list", {}),
    queryKeys.ordersRegistry("invoices", {}),
  );
  assert.notDeepEqual(
    queryKeys.ordersRegistry("list", {}),
    queryKeys.ordersList({}),
  );
});
