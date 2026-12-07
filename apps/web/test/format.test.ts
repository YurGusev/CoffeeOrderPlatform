import assert from "node:assert/strict";
import { test } from "vitest";
import {
  formatCustomerTotals,
  formatPrivatePhone,
  formatRegistryDate,
} from "../src/browser/api/format.js";

test("formatPrivatePhone preserves only a short operator-safe hint", () => {
  assert.equal(formatPrivatePhone("+79999994567"), "+799••••4567");
  assert.equal(formatPrivatePhone("invalid"), "Телефон скрыт");
});

test("formatRegistryDate renders registry day as DD.MM.YY and a dash", () => {
  assert.equal(formatRegistryDate(null), "—");
  assert.equal(formatRegistryDate("2026-09-28T12:00:00.000000Z"), "28.09.26");
  assert.equal(formatRegistryDate("not-a-date"), "—");
});

test("formatCustomerTotals joins server currency totals or shows a dash", () => {
  assert.equal(formatCustomerTotals([]), "—");
  assert.equal(
    formatCustomerTotals([{ currency: "RUB", totalMinor: "150000" }]),
    "1\u00A0500,00 ₽",
  );
  assert.equal(
    formatCustomerTotals([
      { currency: "RUB", totalMinor: "150000" },
      { currency: "USD", totalMinor: "2500" },
    ]),
    "1\u00A0500,00 ₽ · 25,00 USD",
  );
});
