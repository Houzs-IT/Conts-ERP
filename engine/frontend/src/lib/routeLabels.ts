const ROUTE_LABELS: Array<[RegExp, string]> = [
  [/^\/$/, "Overview"],
  [/^\/orders\/.+$/, "Sales order"],
  [/^\/orders$/, "Sales orders"],
  [/^\/delivery-orders$/, "Delivery orders"],
  [/^\/delivery\/.+$/, "Delivery"],
  [/^\/logistics$/, "Logistics"],
  [/^\/trips\/.+$/, "Trip"],
  [/^\/lorries\/.+$/, "Lorry"],
  [/^\/staff\/.+$/, "Staff"],
  [/^\/po\/.+$/, "Purchase order"],
  [/^\/po$/, "Purchase orders"],
  [/^\/creditors\/.+$/, "Creditor"],
  [/^\/assr\/.+$/, "Service case"],
  [/^\/assr$/, "Service cases"],
  [/^\/my-cases\/.+$/, "My case"],
  [/^\/my-cases$/, "My cases"],
  [/^\/projects\/.+$/, "Project"],
  [/^\/projects$/, "Projects"],
  [/^\/sales$/, "Sales"],
  [/^\/team$/, "Team"],
  [/^\/gamification$/, "Engagement"],
  [/^\/settings$/, "Settings"],
  [/^\/profile$/, "Profile"],
  [/^\/mail-center\/.+$/, "Mail center"],
  [/^\/mail-center$/, "Mail center"],
  [/^\/agents$/, "Agent console"],
  [/^\/system-health$/, "System health"],
  [/^\/reports\/fair-report$/, "Sales report"],
  [/^\/scm$/, "Supply chain"],
];

const SCM_SEGMENT_LABELS: Record<string, [string, string]> = {
  "sales-orders": ["Sales orders", "Sales order"],
  "commission": ["Commission", "Commission"],
  "my-commission": ["My commission", "My commission"],
  "delivery-orders": ["Delivery orders", "Delivery order"],
  "sales-invoices": ["Sales invoices", "Sales invoice"],
  "delivery-returns": ["Delivery returns", "Delivery return"],
  "amendments": ["VO", "VO"],
  "purchase-orders": ["Purchase orders", "Purchase order"],
  "po-amendments": ["PO Amdt.", "PO Amdt."],
  "cancel-requests": ["Cancel requests", "Cancel request"],
  "purchase-invoices": ["Purchase invoices", "Purchase invoice"],
  "purchase-returns": ["Purchase returns", "Purchase return"],
  "grns": ["Goods received notes", "Goods received note"],
  "mrp": ["MRP", "MRP"],
  "suppliers": ["Suppliers", "Supplier"],
  "warehouses": ["Warehouses", "Warehouse"],
  "inventory": ["Inventory", "Inventory"],
  "stock-adjustments": ["Stock adjustments", "Stock adjustment"],
  "stock-transfers": ["Stock transfers", "Stock transfer"],
  "stock-takes": ["Stock takes", "Stock take"],
  "products": ["Products", "Product"],
  "categories": ["Categories", "Category"],
  "product-models": ["Product models", "Product model"],
  "fabric-tracking": ["Fabric tracking", "Fabric tracking"],
  "accounting": ["Accounting", "Accounting"],
  "outstanding": ["Outstanding", "Outstanding"],
  "unbilled-deliveries": ["Not billed", "Delivered, not yet billed"],
  "payment-vouchers": ["Payment vouchers", "Payment voucher"],
  "currencies": ["Currencies", "Currency"],
  "drivers": ["Drivers", "Driver"],
  "delivery-planning": ["Delivery planning", "Delivery planning"],
  "dp-orders": ["DP orders", "DP order"],
  "delivery-planning-regions": ["Delivery planning regions", "Delivery planning regions"],
  "fleet": ["Fleet", "Fleet"],
  "lorry-capacity": ["Lorry capacity", "Lorry capacity"],
  "consignment-orders": ["Consignment orders", "Consignment order"],
  "consignment-notes": ["Consignment notes", "Consignment note"],
  "consignment-returns": ["Consignment returns", "Consignment return"],
  "purchase-consignment-orders": ["Purchase consignment orders", "Purchase consignment order"],
  "purchase-consignment-receives": ["Purchase consignment receives", "Purchase consignment receive"],
  "purchase-consignment-returns": ["Purchase consignment returns", "Purchase consignment return"],
  "sales-order": ["Sales order", "Sales order"],
  "consignment": ["Consignment", "Consignment"],
  "procurement": ["Procurement", "Procurement"],
  "transportation": ["Transportation", "Transportation"],
  "warehouse": ["Warehouse", "Warehouse"],
  "finance": ["Finance", "Finance"],
  "maintenance": ["Maintenance", "Maintenance"],
};

const SCM_REPORT_LABELS: Record<string, string> = {
  "sales-order-detail-listing": "SO detail listing",
  "delivery-order-detail-listing": "DO detail listing",
  "sales-invoice-detail-listing": "SI detail listing",
  "delivery-return-detail-listing": "DR detail listing",
};

const SCM_HR_LABELS: Record<string, string> = {
  "commission": "Commission",
  "my-commission": "My commission",
  "settings": "HR settings",
};

const SCM_ACTION_SEGMENTS = new Set([
  "new",
  "guided",
  "maintenance",
  "generate",
  "stock-card",
]);

function isScmActionSegment(seg: string): boolean {
  if (SCM_ACTION_SEGMENTS.has(seg)) return true;
  if (seg.startsWith("from-")) return true;
  return false;
}

export function labelForPath(pathname: string): string {
  for (const [re, label] of ROUTE_LABELS) {
    if (re.test(pathname)) return label;
  }
  const segs = pathname.split("/").filter(Boolean);
  if (segs[0] === "scm" && segs.length >= 2) {
    if (segs[1] === "reports" && segs[2]) {
      return SCM_REPORT_LABELS[segs[2]] ?? "Report";
    }
    if (segs[1] === "hr" && segs[2]) {
      return SCM_HR_LABELS[segs[2]] ?? "HR";
    }
    const entry = SCM_SEGMENT_LABELS[segs[1]];
    if (entry) {
      const [plural, singular] = entry;
      const isDetail = !!segs[2] && !isScmActionSegment(segs[2]);
      return isDetail ? singular : plural;
    }
  }
  const seg = segs[0] || "";
  return seg ? seg[0].toUpperCase() + seg.slice(1) : "";
}
