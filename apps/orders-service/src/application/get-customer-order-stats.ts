import type { CustomerOrderStatsResponse } from "@coffee-platform/contracts-orders-v1";
import {
  CustomerOrderInputClientError,
  type CustomerExistenceClient,
} from "../infrastructure/customer-client.js";
import type { OrderStore } from "../infrastructure/database/order-store.js";
import { observe } from "../telemetry/index.js";

type Sign = (
  request: Readonly<{
    operationId: "getCustomerExistence";
    correlationId: string;
    traceparent?: string;
    deadlineUtc: string | null;
  }>,
) => string;

export async function getCustomerOrderStats(
  deps: Readonly<{
    store: Pick<OrderStore, "customerStats">;
    customer: Pick<CustomerExistenceClient, "getExistence">;
    signInternalDelegation: Sign;
  }>,
  options: Readonly<{
    customerRefs: readonly string[];
    correlationId: string;
    traceparent?: string;
    deadlineUtc: string | null;
    signal: AbortSignal;
  }>,
): Promise<CustomerOrderStatsResponse> {
  return observe(
    "orders.use_case.customer_stats",
    async () => {
      const delegation = deps.signInternalDelegation({
        operationId: "getCustomerExistence",
        correlationId: options.correlationId,
        ...(options.traceparent === undefined
          ? {}
          : { traceparent: options.traceparent }),
        deadlineUtc: options.deadlineUtc,
      });
      const existing = await deps.customer.getExistence({
        customerRefs: options.customerRefs,
        delegation,
        correlationId: options.correlationId,
        ...(options.traceparent === undefined
          ? {}
          : { traceparent: options.traceparent }),
        signal: options.signal,
      });
      const missingRefs = options.customerRefs.filter(
        (customerRef) => !existing.has(customerRef),
      );
      if (missingRefs.length > 0 && options.customerRefs.length === 1)
        throw new CustomerOrderInputClientError("CUSTOMER_NOT_FOUND");
      const page = await deps.store.customerStats(
        options.customerRefs.filter((customerRef) => existing.has(customerRef)),
        {
          correlationId: options.correlationId,
          signal: options.signal,
        },
      );
      return { items: page.items, missingRefs };
    },
    options.signal,
  );
}
