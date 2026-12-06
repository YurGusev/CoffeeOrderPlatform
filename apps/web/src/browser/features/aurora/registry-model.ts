import type { OrderSummary } from "@coffee-platform/generated-client-v1";

/**
 * Модель строк реестра заказов.
 *
 * Источник — реальный `GET /api/client-v1/orders` (`OrderListResponse`).
 * Поля, которых нет в контракте списка (счёт, контакт, состав, число позиций,
 * вес, AROMA, оплата, права), не выдумываются: они остаются `null` и
 * показываются как «—». Группировка «По счетам» — серверная проекция #423;
 * пока её нет, экран не делает HTTP-запросов, а групповые компоненты
 * покрываются тестом на фикстурах.
 */
export type RegistryMode = "invoices" | "list";
export type RegistryStatus = OrderSummary["status"];
export type RegistrySort = "createdAt:desc" | "createdAt:asc";
export type RegistryAromaState =
  | "NotRequested"
  | "PendingObservation"
  | "OutOfSync"
  | "Converging"
  | "InSync"
  | "Blocked"
  | "UnknownOutcome";

export type RegistryRow = Readonly<{
  orderRef: string;
  createdAt: string;
  status: RegistryStatus;
  customer: Readonly<{
    customerRef: string;
    displayName: string;
    contactLabel: string | null;
  }>;
  invoiceRefs: readonly string[];
  linePositionCount: number | null;
  unitCount: number | null;
  weightLabel: string | null;
  composition: Readonly<{
    firstItemName: string | null;
    firstItemSize: string | null;
    extraCount: number;
  }> | null;
  totalMinor: string | null;
  currency: string;
  aroma: Readonly<{ state: RegistryAromaState; blockerCount: number }>;
  payment: Readonly<{
    state: "paid" | "unpaid" | "unknown";
    paidAt: string | null;
  }>;
  allowedActions: readonly ("open-card" | "delete-order")[];
}>;

export type InvoiceGroup = Readonly<{
  groupRef: string;
  invoiceRef: string | null;
  orderCount: number;
  draftCount: number;
  clientCount: number;
  totals: Readonly<{
    positionCount: number;
    unitCount: number;
    totalMinor: string;
    currency: string;
  }>;
  aroma: Readonly<{ inCartCount: number; reviewCount: number }>;
  partial: boolean;
  orders: readonly RegistryRow[];
}>;

/**
 * Маппинг серверной строки списка в модель реестра.
 *
 * Overview `OrderListResponse` содержит только `orderRef`, `createdAt`,
 * `status`, `customer{customerRef,displayName}`, `totalMinor`; остальные
 * поля отсутствуют в контракте и отображаются как «—».
 */
export function registryRowFromOrderSummary(order: OrderSummary): RegistryRow {
  return {
    orderRef: order.orderRef,
    createdAt: order.createdAt,
    status: order.status,
    customer: {
      customerRef: order.customer.customerRef,
      displayName: order.customer.displayName,
      contactLabel: null,
    },
    invoiceRefs: [],
    linePositionCount: null,
    unitCount: null,
    weightLabel: null,
    composition: null,
    totalMinor: order.totalMinor,
    currency: "RUB",
    aroma: { state: "UnknownOutcome", blockerCount: 0 },
    payment: { state: "unknown", paidAt: null },
    allowedActions: [],
  };
}

export function registryRowsFromOrderList(
  items: readonly OrderSummary[],
): readonly RegistryRow[] {
  return items.map(registryRowFromOrderSummary);
}

const aromaLabels: Readonly<Record<RegistryAromaState, string>> = {
  Blocked: "Заблокирован",
  Converging: "Добавляется",
  InSync: "В корзине",
  NotRequested: "Не отправлен",
  OutOfSync: "Есть расхождения",
  PendingObservation: "Ожидает проверки",
  UnknownOutcome: "Исход неизвестен",
};

const aromaReviewStates: ReadonlySet<RegistryAromaState> = new Set([
  "Blocked",
  "OutOfSync",
  "UnknownOutcome",
]);

export function aromaLabel(state: RegistryAromaState): string {
  return aromaLabels[state];
}

export function isAromaReview(state: RegistryAromaState): boolean {
  return aromaReviewStates.has(state);
}

export function aromaTone(
  state: RegistryAromaState,
): "neutral" | "success" | "warning" {
  if (state === "InSync") return "success";
  if (isAromaReview(state)) return "warning";
  return "neutral";
}

export function invoiceGroupSummary(
  group: Readonly<{
    aroma: Readonly<{ inCartCount: number; reviewCount: number }>;
    orderCount: number;
  }>,
): Readonly<{ label: string; tone: "neutral" | "success" | "warning" }> {
  const total = group.orderCount;
  const inCart = group.aroma.inCartCount;
  if (total > 0 && inCart === total)
    return { label: `В корзине · ${inCart}/${total}`, tone: "success" };
  if (inCart > 0)
    return {
      label: `${inCart}/${total} в корзине`,
      tone: group.aroma.reviewCount > 0 ? "warning" : "neutral",
    };
  return group.aroma.reviewCount > 0
    ? { label: "Требует проверки", tone: "warning" }
    : { label: "Не подтверждено", tone: "neutral" };
}

export function firstInvoiceLabel(invoiceRefs: readonly string[]): {
  label: string;
  extra: number;
} {
  const [first] = invoiceRefs;
  if (first === undefined) return { label: "Без счёта", extra: 0 };
  return { label: first, extra: invoiceRefs.length - 1 };
}
