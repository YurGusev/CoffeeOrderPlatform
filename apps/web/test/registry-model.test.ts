import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { test } from "vitest";
import type { OrderSummary } from "@coffee-platform/generated-client-v1";
import { queryKeys } from "../src/browser/app/query-keys.js";
import { InvoiceGroupRow } from "../src/browser/features/aurora/InvoiceGroupRow.js";
import { OrderRow } from "../src/browser/features/aurora/OrderRow.js";
import {
  aromaLabel,
  aromaTone,
  firstInvoiceLabel,
  invoiceGroupSummary,
  isAromaReview,
  registryRowFromOrderSummary,
  registryRowsFromOrderList,
  type InvoiceGroup,
  type RegistryRow,
} from "../src/browser/features/aurora/registry-model.js";

const orderRef = "ord_01ARZ3NDEKTSV4RRFFQ69G5FAV";
const customerRef = "cus_01ARZ3NDEKTSV4RRFFQ69G5FAV";

const summary: OrderSummary = {
  orderRef,
  createdAt: "2026-09-28T12:00:00.000000Z",
  status: "Draft",
  customer: { customerRef, displayName: "Иван Петров" },
  totalMinor: null,
};

test("строка реестра строится из реального OrderSummary и не выдумывает поля", () => {
  const row = registryRowFromOrderSummary(summary);
  assert.equal(row.orderRef, orderRef);
  assert.equal(row.status, "Draft");
  assert.equal(row.customer.displayName, "Иван Петров");
  assert.equal(row.customer.contactLabel, null);
  assert.deepEqual(row.invoiceRefs, []);
  assert.equal(row.linePositionCount, null);
  assert.equal(row.unitCount, null);
  assert.equal(row.weightLabel, null);
  assert.equal(row.composition, null);
  assert.equal(row.totalMinor, null);
  assert.equal(row.currency, "RUB");
  assert.equal(row.aroma.state, "UnknownOutcome");
  assert.equal(row.payment.state, "unknown");
  assert.deepEqual(row.allowedActions, []);
});

test("маппинг списка сохраняет порядок и серверную сумму", () => {
  const confirmed: OrderSummary = {
    ...summary,
    orderRef: "ord_01ARZ3NDEKTSV4RRFFQ69G5FAW",
    status: "Confirmed",
    totalMinor: "50000",
  };
  const rows = registryRowsFromOrderList([confirmed, summary]);
  assert.deepEqual(
    rows.map((row) => row.orderRef),
    [confirmed.orderRef, summary.orderRef],
  );
  assert.equal(rows[0]?.totalMinor, "50000");
  assert.equal(rows[1]?.totalMinor, null);
});

test("ключ «Списка» — реальный ordersList, отдельного ключа реестра больше нет", () => {
  assert.deepEqual(queryKeys.ordersList({}), ["orders", "list", { limit: 20 }]);
  assert.equal(
    Object.hasOwn(
      queryKeys as unknown as Record<string, unknown>,
      "ordersRegistry",
    ),
    false,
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

test("группировка «счёт → заказ» остаётся компонентом и рисуется без сети", () => {
  const row = registryRowFromOrderSummary(summary);
  const group: InvoiceGroup = {
    groupRef: "inv_0001",
    invoiceRef: "inv_0001",
    orderCount: 2,
    draftCount: 1,
    clientCount: 1,
    totals: {
      positionCount: 5,
      unitCount: 4,
      totalMinor: "123456",
      currency: "RUB",
    },
    aroma: { inCartCount: 0, reviewCount: 0 },
    partial: false,
    orders: [row],
  };
  const markup = renderToStaticMarkup(
    createElement(
      "table",
      null,
      createElement(
        "tbody",
        null,
        createElement(InvoiceGroupRow, {
          expanded: false,
          group,
          onToggle: () => undefined,
        }),
        createElement(OrderRow, {
          flat: false,
          isExpanded: false,
          onToggleOrder: () => undefined,
          row: row as RegistryRow,
        }),
      ),
    ),
  );
  assert.match(markup, /Счёт № inv_0001/u);
  assert.match(markup, /1 клиент\(а\)/u);
  assert.match(markup, /2 заказ\(а\) · 1 чернов\./u);
  assert.match(markup, /5 \/ 4/u);
  assert.match(markup, /1\u00a0234,56 ₽/u);
  assert.match(markup, /registry-row-nested/u);
  assert.match(markup, new RegExp(`№ ${orderRef}`, "u"));
});
