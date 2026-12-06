import type {
  CatalogProductSummary,
  CatalogSupplierPromotion,
} from "@coffee-platform/generated-client-v1";
import { formatMoney } from "../../api/format.js";

export const catalogAvailabilityLabels = {
  Available: "Доступен",
  Stopped: "Остановлен",
  Unavailable: "Недоступен",
} as const;

export const catalogUnitLabels = {
  gram: "грамм",
  kilogram: "килограмм",
  piece: "штука",
} as const;

export type GrindSummary = Readonly<{
  count: number;
  countLabel: string;
  preview: string | null;
}>;

export function grindOptionCount(
  product: Pick<CatalogProductSummary, "grindOptionCount" | "grindOptions">,
): number {
  return product.grindOptionCount ?? product.grindOptions?.length ?? 0;
}

export function variantsNoun(count: number): string {
  const rest = count % 100;
  if (rest >= 11 && rest <= 14) return "вариантов";
  const last = count % 10;
  if (last === 1) return "вариант";
  if (last >= 2 && last <= 4) return "варианта";
  return "вариантов";
}

export function grindVariantsLabel(count: number): string {
  return `${String(count)} ${variantsNoun(count)}`;
}

export function grindSummary(
  product: Pick<CatalogProductSummary, "grindOptionCount" | "grindOptions">,
): GrindSummary {
  const names = (product.grindOptions ?? []).map(
    (option) => option.displayName,
  );
  const count = grindOptionCount(product);
  const shown = names.slice(0, 2);
  const extra = count - shown.length;
  return {
    count,
    countLabel: grindVariantsLabel(count),
    preview: shown.length
      ? `${shown.join(" · ")}${extra > 0 ? ` · +${String(extra)}` : ""}`
      : null,
  };
}

export function tablePrice(
  product: Pick<CatalogProductSummary, "prices">,
  field: "saleUnitMinor" | "supplierUnitMinor",
): string {
  const prices = product.prices;
  return prices ? formatMoney(prices[field], prices.currency) : "—";
}

export function detailPrice(
  product: Pick<CatalogProductSummary, "prices">,
  field: "saleUnitMinor" | "supplierUnitMinor",
): string {
  const prices = product.prices;
  return prices
    ? formatMoney(prices[field], prices.currency)
    : "Цена по запросу";
}

export function promotionText(promotion: CatalogSupplierPromotion): string {
  const percent = (promotion.discountBasisPoints / 100).toLocaleString("ru-RU");
  return `${percent}%${/[1-9]/u.test(promotion.minimumWeightRaw) ? " · есть условия" : ""}`;
}

export function supplierDiscountsText(
  product: Pick<CatalogProductSummary, "supplierPromotions">,
): string {
  const promotions = product.supplierPromotions ?? [];
  if (!promotions.length) return "—";
  return `Скидка ${promotions.map((promotion) => promotionText(promotion)).join(" / ")}`;
}

export function aromaLinkLabel(
  product: Pick<CatalogProductSummary, "mappingAvailable">,
): string {
  return product.mappingAvailable ? "Есть привязка" : "Нет привязки";
}
