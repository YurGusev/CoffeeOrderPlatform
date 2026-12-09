import type { OrderStore } from "../infrastructure/database/order-store.js";
import { parseInvoiceRegistryQuery } from "../domain/order-list.js";
import { observe } from "../telemetry/index.js";

export async function listInvoiceGroups(
  store: Pick<OrderStore, "listInvoiceGroups">,
  input: Readonly<{
    query: unknown;
    correlationId: string;
    signal: AbortSignal;
  }>,
): ReturnType<OrderStore["listInvoiceGroups"]> {
  const parsed = parseInvoiceRegistryQuery(input.query);
  return observe(
    "orders.use_case.invoice_groups",
    () =>
      store.listInvoiceGroups(parsed, {
        correlationId: input.correlationId,
        signal: input.signal,
      }),
    input.signal,
  );
}
