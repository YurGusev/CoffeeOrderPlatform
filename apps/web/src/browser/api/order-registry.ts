import { assertSchema } from "./schema.js";

/**
 * Временный контрактный шов P2 #420 (#423/#424 его заменяют).
 *
 * Серверные чтения реестра заказов — два отдельных ответа:
 * «По счетам» приносит готовые группы счетов со строками текущей страницы,
 * «Список» — плоские строки. Клиент не группирует и не суммирует.
 */
export type OrderRegistryMode = "invoices" | "list";
export type OrderRegistryStatus = "Draft" | "Confirmed";
export type OrderRegistrySegment = "cart" | "review";
export type OrderRegistrySort = "createdAt:desc" | "createdAt:asc";
export type OrderRegistryAromaState =
  | "NotRequested"
  | "PendingObservation"
  | "OutOfSync"
  | "Converging"
  | "InSync"
  | "Blocked"
  | "UnknownOutcome";

export type OrderRegistryQuery = Readonly<{
  cursor?: string;
  limit?: number;
  status?: OrderRegistryStatus;
  segment?: OrderRegistrySegment;
  createdFrom?: string;
  createdTo?: string;
  orderRef?: string;
  customerRef?: string;
  invoiceRef?: string;
  withoutInvoice?: boolean;
  sort?: OrderRegistrySort;
}>;

export type OrderRegistryRow = Readonly<{
  orderRef: string;
  createdAt: string;
  status: OrderRegistryStatus;
  customer: Readonly<{
    customerRef: string;
    displayName: string;
    contactLabel: string | null;
  }>;
  invoiceRefs: readonly string[];
  linePositionCount: number;
  unitCount: number;
  weightLabel: string | null;
  composition: Readonly<{
    firstItemName: string | null;
    firstItemSize: string | null;
    extraCount: number;
  }>;
  totalMinor: string | null;
  currency: string;
  aroma: Readonly<{ state: OrderRegistryAromaState; blockerCount: number }>;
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
  orders: readonly OrderRegistryRow[];
}>;

export type OrdersRegistrySummary = Readonly<{
  ordersTotal: number;
  draftCount: number;
  confirmedCount: number;
  aromaReviewCount: number;
  totalMinor: string;
  currency: string;
}>;

export type OrdersRegistryPage = Readonly<{
  positionCount: number;
  unitCount: number;
  totalMinor: string;
  currency: string;
}>;

export type OrdersRegistryProjection = Readonly<{
  state: "ready" | "lagging";
  watermark: string | null;
}>;

export type OrdersRegistryEnvelope = Readonly<{
  nextCursor: string | null;
  summary: OrdersRegistrySummary;
  page: OrdersRegistryPage;
  projection: OrdersRegistryProjection;
}>;

export type OrdersRegistryResponse =
  | (OrdersRegistryEnvelope &
      Readonly<{ mode: "invoices"; groups: readonly InvoiceGroup[] }>)
  | (OrdersRegistryEnvelope &
      Readonly<{ mode: "list"; items: readonly OrderRegistryRow[] }>);

const amountSchema = {
  pattern: "^-?[0-9]+$",
  type: "string",
} as const;

const countSchema = { minimum: 0, type: "integer" } as const;

const rowSchema = {
  additionalProperties: false,
  properties: {
    allowedActions: {
      items: { enum: ["open-card", "delete-order"], type: "string" },
      type: "array",
      uniqueItems: true,
    },
    aroma: {
      additionalProperties: false,
      properties: {
        blockerCount: countSchema,
        state: {
          enum: [
            "NotRequested",
            "PendingObservation",
            "OutOfSync",
            "Converging",
            "InSync",
            "Blocked",
            "UnknownOutcome",
          ],
          type: "string",
        },
      },
      required: ["state", "blockerCount"],
      type: "object",
    },
    composition: {
      additionalProperties: false,
      properties: {
        extraCount: countSchema,
        firstItemName: { type: ["string", "null"] },
        firstItemSize: { type: ["string", "null"] },
      },
      required: ["firstItemName", "firstItemSize", "extraCount"],
      type: "object",
    },
    createdAt: { format: "date-time", type: "string" },
    currency: { type: "string" },
    customer: {
      additionalProperties: false,
      properties: {
        contactLabel: { type: ["string", "null"] },
        customerRef: { type: "string" },
        displayName: { type: "string" },
      },
      required: ["customerRef", "displayName", "contactLabel"],
      type: "object",
    },
    invoiceRefs: { items: { type: "string" }, type: "array" },
    linePositionCount: countSchema,
    orderRef: { type: "string" },
    payment: {
      additionalProperties: false,
      properties: {
        paidAt: { type: ["string", "null"] },
        state: { enum: ["paid", "unpaid", "unknown"], type: "string" },
      },
      required: ["state", "paidAt"],
      type: "object",
    },
    status: { enum: ["Draft", "Confirmed"], type: "string" },
    totalMinor: { type: ["string", "null"] },
    unitCount: countSchema,
    weightLabel: { type: ["string", "null"] },
  },
  required: [
    "orderRef",
    "createdAt",
    "status",
    "customer",
    "invoiceRefs",
    "linePositionCount",
    "unitCount",
    "weightLabel",
    "composition",
    "totalMinor",
    "currency",
    "aroma",
    "payment",
    "allowedActions",
  ],
  type: "object",
} as const;

const groupSchema = {
  additionalProperties: false,
  properties: {
    aroma: {
      additionalProperties: false,
      properties: { inCartCount: countSchema, reviewCount: countSchema },
      required: ["inCartCount", "reviewCount"],
      type: "object",
    },
    clientCount: countSchema,
    draftCount: countSchema,
    groupRef: { type: "string" },
    invoiceRef: { type: ["string", "null"] },
    orderCount: countSchema,
    orders: { items: rowSchema, type: "array" },
    partial: { type: "boolean" },
    totals: {
      additionalProperties: false,
      properties: {
        currency: { type: "string" },
        positionCount: countSchema,
        totalMinor: amountSchema,
        unitCount: countSchema,
      },
      required: ["positionCount", "unitCount", "totalMinor", "currency"],
      type: "object",
    },
  },
  required: [
    "groupRef",
    "invoiceRef",
    "orderCount",
    "draftCount",
    "clientCount",
    "totals",
    "aroma",
    "partial",
    "orders",
  ],
  type: "object",
} as const;

const envelopeProperties = {
  nextCursor: { type: ["string", "null"] },
  page: {
    additionalProperties: false,
    properties: {
      currency: { type: "string" },
      positionCount: countSchema,
      totalMinor: amountSchema,
      unitCount: countSchema,
    },
    required: ["positionCount", "unitCount", "totalMinor", "currency"],
    type: "object",
  },
  projection: {
    additionalProperties: false,
    properties: {
      state: { enum: ["ready", "lagging"], type: "string" },
      watermark: { type: ["string", "null"] },
    },
    required: ["state", "watermark"],
    type: "object",
  },
  summary: {
    additionalProperties: false,
    properties: {
      aromaReviewCount: countSchema,
      confirmedCount: countSchema,
      currency: { type: "string" },
      draftCount: countSchema,
      ordersTotal: countSchema,
      totalMinor: amountSchema,
    },
    required: [
      "ordersTotal",
      "draftCount",
      "confirmedCount",
      "aromaReviewCount",
      "totalMinor",
      "currency",
    ],
    type: "object",
  },
} as const;

const envelopeRequired = ["nextCursor", "summary", "page", "projection"];

const invoicesSchema = {
  additionalProperties: false,
  properties: {
    ...envelopeProperties,
    groups: { items: groupSchema, type: "array" },
  },
  required: [...envelopeRequired, "groups"],
  type: "object",
} as const;

const listSchema = {
  additionalProperties: false,
  properties: {
    ...envelopeProperties,
    items: { items: rowSchema, type: "array" },
  },
  required: [...envelopeRequired, "items"],
  type: "object",
} as const;

export const defaultOrderRegistryLimit = 20;

export function orderRegistryPath(mode: OrderRegistryMode): string {
  return mode === "invoices"
    ? "/api/client-v1/order-registry/invoices"
    : "/api/client-v1/order-registry";
}

export function orderRegistryParams(
  query: OrderRegistryQuery,
): Record<string, string | undefined> {
  const limit = query.limit ?? defaultOrderRegistryLimit;
  if (!Number.isInteger(limit) || limit < 1 || limit > 50)
    throw new RangeError("limit реестра заказов должен быть целым 1..50");
  return {
    limit: String(limit),
    sort: query.sort ?? "createdAt:desc",
    cursor: query.cursor,
    status: query.status,
    segment: query.segment,
    createdFrom: query.createdFrom,
    createdTo: query.createdTo,
    orderRef: query.orderRef,
    customerRef: query.customerRef,
    invoiceRef: query.invoiceRef,
    withoutInvoice: query.withoutInvoice ? "true" : undefined,
  };
}

export function ordersRegistryPayloadSchema(mode: OrderRegistryMode): unknown {
  return mode === "invoices" ? invoicesSchema : listSchema;
}

export function withRegistryMode(
  mode: OrderRegistryMode,
  payload: OrdersRegistryEnvelope,
): OrdersRegistryResponse {
  return mode === "invoices"
    ? {
        mode,
        ...payload,
        groups: (payload as unknown as { groups: readonly InvoiceGroup[] })
          .groups,
      }
    : {
        mode,
        ...payload,
        items: (payload as unknown as { items: readonly OrderRegistryRow[] })
          .items,
      };
}

export function parseOrdersRegistryResponse(
  mode: OrderRegistryMode,
  value: unknown,
  label: string,
): OrdersRegistryResponse {
  return withRegistryMode(
    mode,
    assertSchema(ordersRegistryPayloadSchema(mode), value, label),
  );
}

const aromaLabels: Readonly<Record<OrderRegistryAromaState, string>> = {
  Blocked: "Заблокирован",
  Converging: "Добавляется",
  InSync: "В корзине",
  NotRequested: "Не отправлен",
  OutOfSync: "Есть расхождения",
  PendingObservation: "Ожидает проверки",
  UnknownOutcome: "Исход неизвестен",
};

const aromaReviewStates: ReadonlySet<OrderRegistryAromaState> = new Set([
  "Blocked",
  "OutOfSync",
  "UnknownOutcome",
]);

export function aromaLabel(state: OrderRegistryAromaState): string {
  return aromaLabels[state];
}

export function isAromaReview(state: OrderRegistryAromaState): boolean {
  return aromaReviewStates.has(state);
}

export function aromaTone(
  state: OrderRegistryAromaState,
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
