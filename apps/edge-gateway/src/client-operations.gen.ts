// This file is auto-generated from contracts/openapi/client-v1.yaml.

export const clientV1BrowserOperations = [
  {
    "method": "POST",
    "path": "/api/client-v1/orders/{orderRef}/commands/confirm",
    "operationId": "confirmOrder",
    "audience": "api-public",
    "permission": "orders:confirm:any"
  },
  {
    "method": "POST",
    "path": "/api/client-v1/customers",
    "operationId": "createCustomer",
    "audience": "api-public",
    "permission": "customer:create"
  },
  {
    "method": "POST",
    "path": "/api/client-v1/orders/drafts",
    "operationId": "createOrderDraft",
    "audience": "api-public",
    "permission": "orders:create"
  },
  {
    "method": "POST",
    "path": "/api/client-v1/pricing/quotes",
    "operationId": "createPricingQuote",
    "audience": "api-public",
    "permission": "pricing:create"
  },
  {
    "method": "POST",
    "path": "/api/client-v1/orders/{orderRef}/commands/delete",
    "operationId": "deleteOrder",
    "audience": "api-public",
    "permission": "orders:delete:any"
  },
  {
    "method": "GET",
    "path": "/api/client-v1/catalog/products/{productRef}/variants/{variantRef}",
    "operationId": "getCatalogProductVariant",
    "audience": "api-public",
    "permission": "catalog:read"
  },
  {
    "method": "GET",
    "path": "/api/client-v1/orders/customer-stats",
    "operationId": "getCustomerOrderStats",
    "audience": "api-public",
    "permission": "orders:read:any"
  },
  {
    "method": "GET",
    "path": "/api/client-v1/orders/{orderRef}",
    "operationId": "getOrderCard",
    "audience": "api-public",
    "permission": "orders:read:any"
  },
  {
    "method": "GET",
    "path": "/api/client-v1/order-registry/invoices",
    "operationId": "listInvoiceGroups",
    "audience": "api-public",
    "permission": "orders:read:any"
  },
  {
    "method": "GET",
    "path": "/api/client-v1/orders",
    "operationId": "listOrders",
    "audience": "api-public",
    "permission": "orders:read:any"
  },
  {
    "method": "POST",
    "path": "/api/client-v1/orders/{orderRef}/commands/mark-paid",
    "operationId": "markOrderPaid",
    "audience": "api-public",
    "permission": "payments:markpaid:any"
  },
  {
    "method": "POST",
    "path": "/api/client-v1/pricing/catalog-preview",
    "operationId": "previewCatalogPrices",
    "audience": "api-public",
    "permission": "catalog:read"
  },
  {
    "method": "DELETE",
    "path": "/api/client-v1/orders/{orderRef}/items/{itemRef}",
    "operationId": "removeOrderItem",
    "audience": "api-public",
    "permission": "orders:edit:any"
  },
  {
    "method": "POST",
    "path": "/api/client-v1/orders/{orderRef}/commands/request-aroma-reconciliation",
    "operationId": "requestAromaReconciliation",
    "audience": "api-public",
    "permission": "orders:reconcile:any"
  },
  {
    "method": "POST",
    "path": "/api/client-v1/orders/{orderRef}/commands/return-to-draft",
    "operationId": "returnOrderToDraft",
    "audience": "api-public",
    "permission": "orders:returntodraft:any"
  },
  {
    "method": "GET",
    "path": "/api/client-v1/catalog/products",
    "operationId": "searchCatalogProducts",
    "audience": "api-public",
    "permission": "catalog:read"
  },
  {
    "method": "GET",
    "path": "/api/client-v1/customers",
    "operationId": "searchCustomers",
    "audience": "api-public",
    "permission": "customer:read"
  },
  {
    "method": "GET",
    "path": "/events",
    "operationId": "streamOrderInvalidations",
    "audience": "realtime-gateway",
    "permission": "orders:read:any"
  },
  {
    "method": "PUT",
    "path": "/api/client-v1/orders/{orderRef}/items/{itemRef}",
    "operationId": "upsertOrderItem",
    "audience": "api-public",
    "permission": "orders:edit:any"
  }
] as const;
