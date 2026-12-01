import type { OrderStore } from "../infrastructure/database/order-store.js";
import { parseOrderListQuery } from "../domain/order-list.js";
import { observe } from "../telemetry/index.js";

export async function listOrders(
  store: Pick<OrderStore, "listOrders">,
  input: Readonly<{
    query: unknown;
    correlationId: string;
    signal: AbortSignal;
  }>,
): ReturnType<OrderStore["listOrders"]> {
  const parsed = parseOrderListQuery(input.query);
  return observe(
    "orders.use_case.list",
    () =>
      store.listOrders(
        parsed.filter,
        parsed.cursor,
        parsed.limit,
        parsed.filterHash,
        {
          correlationId: input.correlationId,
          signal: input.signal,
        },
      ),
    input.signal,
  );
}
