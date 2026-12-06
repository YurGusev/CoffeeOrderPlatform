import type { OrderStore } from "../infrastructure/database/order-store.js";
import { observe } from "../telemetry/index.js";
import { failure } from "./create-draft.js";

/**
 * Refusal-only command: marking an order paid needs a Payments-owned evidence
 * contract (`paymentEvidenceRef` + `payments.*`). While Payments is absent, a
 * Confirmed order is refused fail-closed instead of a fake success.
 */
export async function markOrderPaid(
  store: Pick<OrderStore, "orderState">,
  input: Readonly<{
    orderRef: string;
    paymentEvidenceRef: string | undefined;
    correlationId: string;
    signal: AbortSignal;
  }>,
): Promise<never> {
  return observe(
    "orders.use_case.mark_paid",
    async () => {
      const order = await store.orderState(input.orderRef, {
        correlationId: input.correlationId,
        signal: input.signal,
      });
      if (order.status === "Draft") throw failure("MARK_PAID_NOT_APPLICABLE");
      if (input.paymentEvidenceRef === undefined)
        throw failure("PAYMENT_EVIDENCE_REQUIRED");
      throw failure("PAYMENTS_INTEGRATION_UNAVAILABLE");
    },
    input.signal,
  );
}
