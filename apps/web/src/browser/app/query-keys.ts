export const queryKeys = {
  catalogSearch: (
    input: Readonly<{
      availability: string;
      categoryCode?: string;
      family?: "coffee" | "tea";
      cursor?: string;
      mappedOnly?: true;
      orderRef: string;
      q: string;
      supplierDiscountBasisPoints?: "1000" | "3500";
    }>,
  ) => ["catalog", "search", { ...input, limit: 20 }] as const,
  catalogRegistry: (
    input: Readonly<{ family?: "coffee" | "tea"; q: string }>,
  ) =>
    [
      "catalog",
      "registry",
      { ...input, includeCounts: true, limit: 50 },
    ] as const,
  customersSearch: (input: Readonly<{ cursor?: string; q: string }>) =>
    ["customers", "search", { ...input, limit: 20 }] as const,
  customerStats: (customerRefs: readonly string[]) =>
    ["orders", "customer-stats", [...customerRefs].sort()] as const,
  customerHistory: (customerRef: string) =>
    ["orders", "history", customerRef] as const,
  orderDetail: (orderRef: string) => ["orders", "detail", orderRef] as const,
  ordersList: (
    input: Readonly<{
      status?: string;
      createdFrom?: string;
      createdTo?: string;
      orderRef?: string;
      customerRef?: string;
      cursor?: string;
    }>,
  ) => ["orders", "list", { ...input, limit: 20 }] as const,
};
