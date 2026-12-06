import { isCustomerRef } from "@coffee-platform/contracts-orders-v1";

export const MAX_CUSTOMER_STATS_REFS = 50;

export class OrderCustomerStatsError extends Error {
  public readonly code = "VALIDATION_FAILED" as const;

  public constructor() {
    super("VALIDATION_FAILED");
    this.name = "OrderCustomerStatsError";
  }
}

function invalid(): never {
  throw new OrderCustomerStatsError();
}

function customerRefValues(query: unknown): readonly unknown[] {
  if (query === null || typeof query !== "object" || Array.isArray(query))
    invalid();
  const source = query as Readonly<Record<string, unknown>>;
  const keys = Object.keys(source);
  if (keys.length !== 1 || keys[0] !== "customerRef") invalid();
  const raw = source["customerRef"];
  return Array.isArray(raw) ? raw : [raw];
}

/** Repeated `customerRef` query values, bounded by the page size of a single response. */
export function parseCustomerStatsQuery(query: unknown): readonly string[] {
  const values = customerRefValues(query);
  if (values.length < 1 || values.length > MAX_CUSTOMER_STATS_REFS) invalid();
  if (!values.every((value) => isCustomerRef(value))) invalid();
  const refs = values as readonly string[];
  if (new Set(refs).size !== refs.length) invalid();
  return refs;
}
