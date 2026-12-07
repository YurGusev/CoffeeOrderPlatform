import type { OrderCurrencyTotal } from "@coffee-platform/generated-client-v1";
import { instantEpochMilliseconds } from "../../shared/time.js";

export function formatMoney(minor: string, currency = "RUB"): string {
  try {
    const negative = minor.startsWith("-");
    const digits = negative ? minor.slice(1) : minor;
    const padded = digits.padStart(3, "0");
    const major = padded.slice(0, -2);
    const fraction = padded.slice(-2);
    return `${negative ? "−" : ""}${major.replace(/\B(?=(\d{3})+(?!\d))/gu, " ")},${fraction} ${currency === "RUB" ? "₽" : currency}`;
  } catch {
    return `${minor} ${currency}`;
  }
}

export function formatPrivatePhone(phone: string): string {
  if (!phone.startsWith("+") || phone.length < 9) return "Телефон скрыт";
  return `${phone.slice(0, 4)}••••${phone.slice(-4)}`;
}

export function formatRegistryDate(value: string | null): string {
  if (value === null) return "—";
  try {
    return new Intl.DateTimeFormat("ru-RU", {
      day: "2-digit",
      month: "2-digit",
      year: "2-digit",
    }).format(instantEpochMilliseconds(value));
  } catch {
    return "—";
  }
}

export function formatCustomerTotals(
  totals: readonly OrderCurrencyTotal[],
): string {
  if (totals.length === 0) return "—";
  return totals
    .map((total) => formatMoney(total.totalMinor, total.currency))
    .join(" · ");
}

export function compareDecimalVersion(left: string, right: string): number {
  if (left.length !== right.length) return left.length < right.length ? -1 : 1;
  return left === right ? 0 : left < right ? -1 : 1;
}

export function formatOrderCreatedAt(value: string): string {
  try {
    return new Intl.DateTimeFormat("ru-RU", {
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      month: "2-digit",
      year: "numeric",
    }).format(instantEpochMilliseconds(value));
  } catch {
    return value;
  }
}
