export const ASSR_NOTE_AUDIENCES = [
  { value: "service", label: "Service (internal)" },
  { value: "customer", label: "Customer-visible" },
  { value: "supplier", label: "Supplier (internal)" },
  { value: "sales", label: "Sales (internal)" },
] as const;

export type AssrNoteAudience = (typeof ASSR_NOTE_AUDIENCES)[number]["value"];

export function assrNoteIsCustomerVisible(audience: string): boolean {
  return audience === "customer";
}

export const ASSR_ISSUE_CATEGORIES = [
  "Product defect",
  "Incorrect item delivered",
  "Missing / short item",
  "Warranty / service request",
  "Installation / assembly issue",
] as const;

export type AssrOrderPo = { id: string; po_number: string };

export function assrOrderPos(row: unknown): AssrOrderPo[] {
  const r = (row ?? {}) as Record<string, unknown>;
  const raw = r.order_pos ?? r.orderPos;
  if (!Array.isArray(raw)) return [];
  const out: AssrOrderPo[] = [];
  for (const p of raw as Array<Record<string, unknown> | null>) {
    const id = p?.id;
    const num = p?.po_number ?? p?.poNumber;
    if (typeof id === "string" && id && typeof num === "string" && num) out.push({ id, po_number: num });
  }
  return out;
}

export function assrOrderPoText(row: unknown): string {
  return assrOrderPos(row).map((p) => p.po_number).join(" · ");
}

export function assrMergedPos(row: unknown): AssrOrderPo[] {
  const out: AssrOrderPo[] = [];
  const seen = new Set<string>();
  const add = (id: string, po_number: string): void => {
    const key = canonicalPoNumber(po_number);
    if (!key || seen.has(key)) return;
    seen.add(key);
    out.push({ id, po_number });
  };
  for (const p of assrOrderPos(row)) add(p.id, p.po_number);
  const r = (row ?? {}) as Record<string, unknown>;
  const poNo = r.po_no ?? r.poNo;
  if (typeof poNo === "string" && poNo.trim()) add("", poNo.trim());
  return out;
}

export function assrMergedPoText(row: unknown): string {
  return assrMergedPos(row).map((p) => p.po_number).join(" · ");
}

function canonicalPoNumber(s: string): string {
  const t = s.trim().toUpperCase().replace(/\s+/g, "");
  const m = t.match(/^[A-Z0-9]+-(PO[-/].*)$/);
  return m ? m[1] : t;
}

export function assrOrderPoHref(po: AssrOrderPo, companyId: number | null): string {
  const base = `/scm/purchase-orders/${encodeURIComponent(po.id)}`;
  return companyId != null && Number.isInteger(companyId) && companyId > 0 ? `${base}?company=${companyId}` : base;
}
