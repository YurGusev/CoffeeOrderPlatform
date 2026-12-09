import type { CustomerExistenceResponse } from "@coffee-platform/contracts-customer-v1";
import { assertCustomerRef, CustomerDomainError } from "../domain/customer.js";
import type { CustomerStore } from "../infrastructure/postgres/customer-store.js";

export async function getCustomerExistence(
  store: CustomerStore,
  customerRefs: readonly string[],
  signal?: AbortSignal,
): Promise<CustomerExistenceResponse> {
  try {
    for (const customerRef of customerRefs) assertCustomerRef(customerRef);
  } catch {
    throw new CustomerDomainError(
      "VALIDATION_FAILED",
      "customerRef is invalid",
    );
  }
  const existing = new Set(await store.listExisting(customerRefs, signal));
  return {
    items: customerRefs.map((customerRef) => ({
      customerRef,
      exists: existing.has(customerRef),
    })),
  };
}
