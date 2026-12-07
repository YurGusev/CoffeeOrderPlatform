import assert from "node:assert/strict";
import { test } from "vitest";
import {
  aromaLinkLabel,
  detailPrice,
  grindSummary,
  grindVariantsLabel,
  supplierDiscountsText,
  tablePrice,
} from "../src/browser/features/aurora/product-view.js";

type GrindProduct = Parameters<typeof grindSummary>[0];

function grindProduct(count: number): GrindProduct {
  return {
    grindOptionCount: count,
    grindOptions: Array.from({ length: count }, (_, index) => ({
      sourceGrindKeyHash: "b".repeat(64),
      displayName: `Помол ${String(index + 1)}`,
    })),
  };
}

test("grindSummary pluralizes counts and previews two names with overflow", () => {
  assert.deepEqual(grindSummary(grindProduct(0)), {
    count: 0,
    countLabel: "0 вариантов",
    preview: null,
  });
  assert.deepEqual(grindSummary(grindProduct(1)), {
    count: 1,
    countLabel: "1 вариант",
    preview: "Помол 1",
  });
  assert.deepEqual(grindSummary(grindProduct(2)), {
    count: 2,
    countLabel: "2 варианта",
    preview: "Помол 1 · Помол 2",
  });
  assert.deepEqual(grindSummary(grindProduct(10)), {
    count: 10,
    countLabel: "10 вариантов",
    preview: "Помол 1 · Помол 2 · +8",
  });
});

test("grindVariantsLabel follows Russian plural rules", () => {
  assert.equal(grindVariantsLabel(1), "1 вариант");
  assert.equal(grindVariantsLabel(3), "3 варианта");
  assert.equal(grindVariantsLabel(11), "11 вариантов");
  assert.equal(grindVariantsLabel(21), "21 вариант");
  assert.equal(grindVariantsLabel(23), "23 варианта");
  assert.equal(grindVariantsLabel(111), "111 вариантов");
});

test("grindSummary falls back to grindOptions length without server count", () => {
  const product = grindProduct(3);
  const summary = grindSummary({
    grindOptions: product.grindOptions,
  });
  assert.equal(summary.count, 3);
  assert.equal(summary.countLabel, "3 варианта");
  assert.equal(summary.preview, "Помол 1 · Помол 2 · +1");
});

test("prices degrade to dash in the registry and to on-request in details", () => {
  const priced = {
    prices: {
      currency: "RUB",
      saleUnitMinor: "23590",
      supplierUnitMinor: "18015",
    },
  };
  assert.equal(tablePrice(priced, "supplierUnitMinor"), "180,15 ₽");
  assert.equal(tablePrice(priced, "saleUnitMinor"), "235,90 ₽");
  assert.equal(detailPrice(priced, "supplierUnitMinor"), "180,15 ₽");
  assert.equal(tablePrice({}, "saleUnitMinor"), "—");
  assert.equal(detailPrice({}, "saleUnitMinor"), "Цена по запросу");
});

test("supplier discounts and AROMA link are typed server data", () => {
  assert.equal(supplierDiscountsText({}), "—");
  assert.equal(
    supplierDiscountsText({
      supplierPromotions: [
        {
          discountBasisPoints: 3500,
          minimumWeightRaw: "0",
          providerCreatedAt: "2026-09-28T12:00:00.000000Z",
          providerUpdatedAt: "2026-09-28T12:00:00.000000Z",
        },
        {
          discountBasisPoints: 1000,
          minimumWeightRaw: "1.5",
          providerCreatedAt: "2026-09-28T12:00:00.000000Z",
          providerUpdatedAt: "2026-09-28T12:00:00.000000Z",
        },
      ],
    }),
    "Скидка 35% / 10% · есть условия",
  );
  assert.equal(aromaLinkLabel({ mappingAvailable: true }), "Есть привязка");
  assert.equal(aromaLinkLabel({ mappingAvailable: false }), "Нет привязки");
});
