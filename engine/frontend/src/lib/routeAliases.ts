export interface RouteAlias {
  from: string;
  to: string;
}

export const ROUTE_ALIASES: readonly RouteAlias[] = [
  { from: "/scm/reports/fair-report", to: "/reports/fair-report" },
  { from: "/reports/sales-order-detail-listing", to: "/scm/reports/sales-order-detail-listing" },
  { from: "/reports/delivery-order-detail-listing", to: "/scm/reports/delivery-order-detail-listing" },
  { from: "/reports/sales-invoice-detail-listing", to: "/scm/reports/sales-invoice-detail-listing" },
  { from: "/reports/delivery-return-detail-listing", to: "/scm/reports/delivery-return-detail-listing" },

  { from: "/sales-orders", to: "/scm/sales-orders" },
  { from: "/sales-orders/maintenance", to: "/scm/sales-orders/maintenance" },
  { from: "/delivery-orders", to: "/scm/delivery-orders" },
  { from: "/sales-invoices", to: "/scm/sales-invoices" },
  { from: "/delivery-returns", to: "/scm/delivery-returns" },
  { from: "/amendments", to: "/scm/amendments" },

  { from: "/purchase-orders", to: "/scm/purchase-orders" },
  { from: "/purchase-invoices", to: "/scm/purchase-invoices" },
  { from: "/purchase-returns", to: "/scm/purchase-returns" },
  { from: "/grns", to: "/scm/grns" },
  { from: "/suppliers", to: "/scm/suppliers" },
  { from: "/products", to: "/scm/products" },
  { from: "/mrp", to: "/scm/mrp" },

  { from: "/warehouses", to: "/scm/warehouses" },
  { from: "/inventory", to: "/scm/inventory" },
  { from: "/stock-transfers", to: "/scm/stock-transfers" },
  { from: "/stock-takes", to: "/scm/stock-takes" },
  { from: "/stock-adjustments", to: "/scm/stock-adjustments" },

  { from: "/accounting", to: "/scm/accounting" },
  { from: "/outstanding", to: "/scm/outstanding" },
  { from: "/payment-vouchers", to: "/scm/payment-vouchers" },

  { from: "/delivery-planning", to: "/scm/delivery-planning" },
  { from: "/trips", to: "/scm/trips" },
  { from: "/fleet", to: "/scm/fleet" },

  { from: "/assr/my-cases", to: "/my-cases" },
  { from: "/scm/my-cases", to: "/my-cases" },
];

export function resolveAlias(path: string): string | null {
  const hit = ROUTE_ALIASES.find((a) => a.from === path);
  return hit ? hit.to : null;
}
