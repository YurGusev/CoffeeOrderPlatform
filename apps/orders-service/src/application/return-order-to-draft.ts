import type { OrderStore } from "../infrastructure/database/order-store.js";
import { observe } from "../telemetry/index.js";
import { failure } from "./create-draft.js";

/**
 * Refusal-only command: a Confirmed order cannot return to Draft in this slice.
 * A Draft is already there, so the operation is not applicable either. No mutation,
 * no idempotency record, and no 2xx ever leaves this function.
 */
export async function returnOrderToDraft(
  store: Pick<OrderStore, "orderState">,
  input: Readonly<{
    orderRef: string;
    correlationId: string;
    signal: AbortSignal;
  }>,
): Promise<never> {
  return observe(
    "orders.use_case.return_to_draft",
    async () => {
      const order = await store.orderState(input.orderRef, {
        correlationId: input.correlationId,
        signal: input.signal,
      });
      if (order.status === "Confirmed")
        throw failure("ORDER_TRANSITION_FORBIDDEN");
      throw failure("RETURN_TO_DRAFT_NOT_APPLICABLE");
    },
    input.signal,
  );
}
