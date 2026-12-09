import { createHash } from "node:crypto";
import { canonicalJson } from "@coffee-platform/idempotency";
import {
  isCustomerRef,
  isInvoiceRef,
  isOrderRef,
} from "@coffee-platform/contracts-orders-v1";

export const DEFAULT_ORDER_LIST_LIMIT = 20;
export const MAX_ORDER_LIST_LIMIT = 50;
const MAX_CURSOR_LENGTH = 512;
const FILTER_HASH_BYTES = 32;

export type OrderListFilter = Readonly<{
  status?: "Draft" | "Confirmed";
  createdFrom?: string;
  createdTo?: string;
  orderRef?: string;
  customerRef?: string;
  invoiceRef?: string;
  withoutInvoice?: boolean;
}>;

export type OrderRegistryFilter = Readonly<{
  status?: "Draft" | "Confirmed";
  createdFrom?: string;
  createdTo?: string;
  orderRef?: string;
  customerRef?: string;
}>;

export type OrderRegistrySortDirection = "asc" | "desc";

export type ParsedInvoiceRegistryQuery = Readonly<{
  filter: OrderRegistryFilter;
  filterHash: string;
  limit: number;
  cursor: OrderListCursor | null;
  direction: OrderRegistrySortDirection;
}>;

export type OrderListCursor = Readonly<{
  createdAt: string;
  orderRef: string;
}>;

export type ParsedOrderListQuery = Readonly<{
  filter: OrderListFilter;
  filterHash: string;
  limit: number;
  cursor: OrderListCursor | null;
}>;

export class OrderListError extends Error {
  public readonly code: "VALIDATION_FAILED" | "INVALID_CURSOR";
  public constructor(code: OrderListError["code"]) {
    super(code);
    this.name = "OrderListError";
    this.code = code;
  }
}

type TemporalInstantLike = Readonly<{
  epochMilliseconds: number;
  toString: (options?: Readonly<{ fractionalSecondDigits?: number }>) => string;
}>;
type TemporalApi = Readonly<{
  Instant: Readonly<{ from: (value: string) => TemporalInstantLike }>;
}>;

function temporal(): TemporalApi {
  const value = (globalThis as { Temporal?: TemporalApi }).Temporal;
  if (value === undefined) throw new Error("TEMPORAL_UNAVAILABLE");
  return value;
}

function invalidCursor(): never {
  throw new OrderListError("INVALID_CURSOR");
}
function invalidFilter(): never {
  throw new OrderListError("VALIDATION_FAILED");
}

/** Допустимые query-параметры каждого чтения; лишний параметр — 400, не тихий игнор. */
const ORDER_LIST_QUERY_PARAMETERS = new Set([
  "status",
  "createdFrom",
  "createdTo",
  "orderRef",
  "customerRef",
  "invoiceRef",
  "withoutInvoice",
  "limit",
  "cursor",
]);
const ORDER_REGISTRY_QUERY_PARAMETERS = new Set([
  "status",
  "createdFrom",
  "createdTo",
  "orderRef",
  "customerRef",
  "limit",
  "cursor",
  "sort",
]);

function queryParameters(
  query: unknown,
  allowed: ReadonlySet<string>,
): Readonly<Record<string, string>> {
  if (query === undefined || query === null)
    return Object.freeze({}) as Readonly<Record<string, string>>;
  if (typeof query !== "object" || Array.isArray(query)) invalidFilter();
  const source = query as Record<string, unknown>;
  const result: Record<string, string> = {};
  for (const [name, value] of Object.entries(source)) {
    if (!allowed.has(name)) invalidFilter();
    if (typeof value !== "string" || value.length === 0) invalidFilter();
    result[name] = value;
  }
  return result;
}

function canonicalInstant(value: string): string {
  if (!value.endsWith("Z")) invalidFilter();
  try {
    return temporal()
      .Instant.from(value)
      .toString({ fractionalSecondDigits: 6 });
  } catch {
    invalidFilter();
  }
}

function filterHash(filter: OrderListFilter): string {
  return createHash("sha256")
    .update(
      canonicalJson([
        filter.status ?? null,
        filter.createdFrom ?? null,
        filter.createdTo ?? null,
        filter.orderRef ?? null,
        filter.customerRef ?? null,
        filter.invoiceRef ?? null,
        filter.withoutInvoice ?? null,
      ]),
      "utf8",
    )
    .digest("base64url");
}

function registryFilterHash(
  filter: OrderRegistryFilter,
  direction: OrderRegistrySortDirection,
): string {
  return createHash("sha256")
    .update(
      canonicalJson([
        "createdAt",
        direction,
        filter.status ?? null,
        filter.createdFrom ?? null,
        filter.createdTo ?? null,
        filter.orderRef ?? null,
        filter.customerRef ?? null,
      ]),
      "utf8",
    )
    .digest("base64url");
}

export function parseOrderListQuery(query: unknown): ParsedOrderListQuery {
  const parameters = queryParameters(query, ORDER_LIST_QUERY_PARAMETERS);
  const status = parameters["status"];
  if (status !== undefined && status !== "Draft" && status !== "Confirmed")
    invalidFilter();
  const createdFrom =
    parameters["createdFrom"] === undefined
      ? undefined
      : canonicalInstant(parameters["createdFrom"]);
  const createdTo =
    parameters["createdTo"] === undefined
      ? undefined
      : canonicalInstant(parameters["createdTo"]);
  if (
    createdFrom !== undefined &&
    createdTo !== undefined &&
    createdFrom >= createdTo
  )
    invalidFilter();
  const orderRef = parameters["orderRef"];
  if (orderRef !== undefined && !isOrderRef(orderRef)) invalidFilter();
  const customerRef = parameters["customerRef"];
  if (customerRef !== undefined && !isCustomerRef(customerRef)) invalidFilter();
  const invoiceRef = parameters["invoiceRef"];
  if (invoiceRef !== undefined && !isInvoiceRef(invoiceRef)) invalidFilter();
  const withoutInvoice = parameters["withoutInvoice"];
  if (withoutInvoice !== undefined && withoutInvoice !== "true")
    invalidFilter();
  if (invoiceRef !== undefined && withoutInvoice !== undefined) invalidFilter();
  const rawLimit = parameters["limit"];
  if (rawLimit !== undefined && !/^[1-9][0-9]*$/u.test(rawLimit))
    invalidFilter();
  const limit =
    rawLimit === undefined ? DEFAULT_ORDER_LIST_LIMIT : Number(rawLimit);
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > MAX_ORDER_LIST_LIMIT)
    invalidFilter();
  const filter: OrderListFilter = {
    ...(status === undefined ? {} : { status }),
    ...(createdFrom === undefined ? {} : { createdFrom }),
    ...(createdTo === undefined ? {} : { createdTo }),
    ...(orderRef === undefined ? {} : { orderRef }),
    ...(customerRef === undefined ? {} : { customerRef }),
    ...(invoiceRef === undefined ? {} : { invoiceRef }),
    ...(withoutInvoice === undefined ? {} : { withoutInvoice: true }),
  };
  const filterKey = filterHash(filter);
  return {
    filter,
    filterHash: filterKey,
    limit,
    cursor:
      parameters["cursor"] === undefined
        ? null
        : decodeOrderListCursor(parameters["cursor"], filterKey),
  };
}

export function encodeOrderListCursor(
  cursor: OrderListCursor,
  filterHash: string,
): string {
  const value = Buffer.from(
    canonicalJson({
      createdAt: cursor.createdAt,
      filterHash,
      orderRef: cursor.orderRef,
      v: 1,
    }),
    "utf8",
  ).toString("base64url");
  if (value.length > MAX_CURSOR_LENGTH) invalidCursor();
  return value;
}

export function decodeOrderListCursor(
  value: string,
  expectedFilterHash: string,
): OrderListCursor {
  if (
    value.length === 0 ||
    value.length > MAX_CURSOR_LENGTH ||
    !/^[A-Za-z0-9_-]+$/u.test(value)
  )
    invalidCursor();
  const bytes = Buffer.from(value, "base64url");
  if (bytes.toString("base64url") !== value) invalidCursor();
  const decoded = bytes.toString("utf8");
  let parsed: unknown;
  try {
    parsed = JSON.parse(decoded) as unknown;
  } catch {
    invalidCursor();
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed))
    invalidCursor();
  const cursor = parsed as Record<string, unknown>;
  if (
    Object.keys(cursor).sort().join(",") !== "createdAt,filterHash,orderRef,v"
  )
    invalidCursor();
  if (cursor["v"] !== 1 || cursor["filterHash"] !== expectedFilterHash)
    invalidCursor();
  if (
    typeof cursor["filterHash"] !== "string" ||
    cursor["filterHash"].length !== 43 ||
    !/^[A-Za-z0-9_-]{43}$/u.test(cursor["filterHash"]) ||
    Buffer.from(cursor["filterHash"], "base64url").length !== FILTER_HASH_BYTES
  )
    invalidCursor();
  if (typeof cursor["createdAt"] !== "string") invalidCursor();
  const createdAt = cursor["createdAt"];
  const orderRef = cursor["orderRef"];
  try {
    if (
      temporal().Instant.from(createdAt).toString({
        fractionalSecondDigits: 6,
      }) !== createdAt
    )
      invalidCursor();
  } catch {
    invalidCursor();
  }
  if (!isOrderRef(orderRef)) invalidCursor();
  if (
    canonicalJson({
      createdAt,
      filterHash: expectedFilterHash,
      orderRef,
      v: 1,
    }) !== decoded
  )
    invalidCursor();
  return { createdAt, orderRef };
}

export function parseInvoiceRegistryQuery(
  query: unknown,
): ParsedInvoiceRegistryQuery {
  const parameters = queryParameters(query, ORDER_REGISTRY_QUERY_PARAMETERS);
  const status = parameters["status"];
  if (status !== undefined && status !== "Draft" && status !== "Confirmed")
    invalidFilter();
  const createdFrom =
    parameters["createdFrom"] === undefined
      ? undefined
      : canonicalInstant(parameters["createdFrom"]);
  const createdTo =
    parameters["createdTo"] === undefined
      ? undefined
      : canonicalInstant(parameters["createdTo"]);
  if (
    createdFrom !== undefined &&
    createdTo !== undefined &&
    createdFrom >= createdTo
  )
    invalidFilter();
  const orderRef = parameters["orderRef"];
  if (orderRef !== undefined && !isOrderRef(orderRef)) invalidFilter();
  const customerRef = parameters["customerRef"];
  if (customerRef !== undefined && !isCustomerRef(customerRef)) invalidFilter();
  if (
    parameters["invoiceRef"] !== undefined ||
    parameters["withoutInvoice"] !== undefined
  )
    invalidFilter();
  const rawSort = parameters["sort"];
  if (
    rawSort !== undefined &&
    rawSort !== "createdAt:desc" &&
    rawSort !== "createdAt:asc"
  )
    invalidFilter();
  const direction = rawSort === "createdAt:asc" ? "asc" : "desc";
  const rawLimit = parameters["limit"];
  if (rawLimit !== undefined && !/^[1-9][0-9]*$/u.test(rawLimit))
    invalidFilter();
  const limit =
    rawLimit === undefined ? DEFAULT_ORDER_LIST_LIMIT : Number(rawLimit);
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > MAX_ORDER_LIST_LIMIT)
    invalidFilter();
  const filter: OrderRegistryFilter = {
    ...(status === undefined ? {} : { status }),
    ...(createdFrom === undefined ? {} : { createdFrom }),
    ...(createdTo === undefined ? {} : { createdTo }),
    ...(orderRef === undefined ? {} : { orderRef }),
    ...(customerRef === undefined ? {} : { customerRef }),
  };
  const filterKey = registryFilterHash(filter, direction);
  return {
    filter,
    filterHash: filterKey,
    limit,
    direction,
    cursor:
      parameters["cursor"] === undefined
        ? null
        : decodeOrderListCursor(parameters["cursor"], filterKey),
  };
}
