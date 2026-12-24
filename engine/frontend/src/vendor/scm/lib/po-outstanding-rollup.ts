export type PoOutstandingLineRow = Record<string, unknown> & {
  po_item_id?: string;
  po_id?: string;
  po_number?: string | null;
  ac_po_no?: string | null;
  so_doc_no?: string | null;
  creditor_code?: string | null;
  creditor_name?: string | null;
  item_code?: string | null;
  item_desc?: string | null;
  item_desc2?: string | null;
  item_group?: string | null;
  location_code?: string | null;
  location_name?: string | null;
  po_date?: string | null;
  qty?: number | null;
  received_qty?: number | null;
  remaining_qty?: number | null;
  delivery_date?: string | null;
  supplier_delivery_date_2?: string | null;
  supplier_delivery_date_3?: string | null;
  estimate_delivery_date_1?: string | null;
  estimate_delivery_date_2?: string | null;
  estimate_delivery_date_3?: string | null;
  company_id?: number | null;
  company_code?: string | null;
  is_outstanding?: boolean;
};

export type PoOutstandingSetRow = PoOutstandingLineRow & {
  set_code: string;
  component_count: number;
  component_codes: string;
};

const str = (v: unknown): string => (v == null ? '' : String(v));
const num = (v: unknown): number => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

export function longestCommonPrefix(items: string[]): string {
  if (items.length === 0) return '';
  let p = items[0];
  for (const s of items) {
    while (!s.startsWith(p)) p = p.slice(0, -1);
    if (p === '') break;
  }
  return p.replace(/[-(\s]+$/, '');
}

function groupKey(r: PoOutstandingLineRow): string {
  const desc2 = str(r.item_desc2).trim();
  const spec = desc2 || `CODE:${str(r.item_code)}`;
  return [
    str(r.company_id),
    str(r.po_number),
    str(r.creditor_code),
    str(r.item_group),
    spec,
  ].join('||');
}

export function rollUpToSets(rows: PoOutstandingLineRow[]): PoOutstandingSetRow[] {
  const groups = new Map<string, PoOutstandingLineRow[]>();
  const order: string[] = [];
  for (const r of rows) {
    const k = groupKey(r);
    const bucket = groups.get(k);
    if (bucket) bucket.push(r);
    else {
      groups.set(k, [r]);
      order.push(k);
    }
  }
  return order.map((k) => {
    const g = groups.get(k)!;
    const head = g[0];
    const codes = [...new Set(g.map((x) => str(x.item_code)).filter(Boolean))];
    const remaining = g.reduce((a, x) => a + num(x.remaining_qty), 0);
    return {
      ...head,
      remaining_qty: remaining,
      set_code: codes.length === 1 ? codes[0] : longestCommonPrefix(codes) || codes[0] || '',
      component_count: g.length,
      component_codes: codes.join(', '),
    };
  });
}

export function companyCodesPresent(rows: PoOutstandingLineRow[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const r of rows) {
    const code = str(r.company_code).trim();
    if (code && !seen.has(code)) {
      seen.add(code);
      out.push(code);
    }
  }
  return out;
}
