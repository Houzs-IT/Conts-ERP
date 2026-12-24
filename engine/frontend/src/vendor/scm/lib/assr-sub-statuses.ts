export interface AssrSubStatusDef {
  key: string;
  label: string;
}

export const ASSR_SUB_STATUSES: Record<string, AssrSubStatusDef[]> = {
  under_verification: [
    { key: "pending_inspection", label: "Pending Inspection" },
    { key: "qc_issue_result", label: "QC Issue Result" },
  ],
  pending_supplier_pickup: [
    { key: "pending_customer_pickup", label: "Pending Customer Pickup" },
    { key: "pending_supplier_pickup", label: "Pending Supplier Pickup" },
    { key: "pending_supplier_return", label: "Pending Supplier Return" },
  ],
};

export const ASSR_SUB_STATUS_KEYS: ReadonlySet<string> = new Set(
  Object.values(ASSR_SUB_STATUSES).flatMap((opts) => opts.map((o) => o.key)),
);

export function assrSubStatusSeed(stage: string | null | undefined): string | null {
  const opts = Object.entries(ASSR_SUB_STATUSES).find(([s]) => s === stage)?.[1];
  return opts && opts.length > 0 ? opts[0].key : null;
}

export function assrSubStatusLabelOf(key: string | null | undefined): string | null {
  for (const opts of Object.values(ASSR_SUB_STATUSES)) {
    const hit = opts.find((o) => o.key === key);
    if (hit) return hit.label;
  }
  return null;
}
