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
  customersSearch: (input: Readonly<{ cursor?: string; q: string }>) =>
    ["customers", "search", { ...input, limit: 20 }] as const,
  orderDetail: (orderRef: string) => ["orders", "detail", orderRef] as const,
  ordersRegistry: (
    mode: "invoices" | "list",
    input: Readonly<{
      status?: "Draft" | "Confirmed";
      segment?: "cart" | "review";
      createdFrom?: string;
      createdTo?: string;
      orderRef?: string;
      customerRef?: string;
      invoiceRef?: string;
      withoutInvoice?: boolean;
      cursor?: string;
      sort?: "createdAt:desc" | "createdAt:asc";
    }>,
  ) =>
    [
      "orders",
      "registry",
      mode,
      { ...input, limit: 20, sort: input.sort ?? "createdAt:desc" },
    ] as const,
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
