export type DeliveryOrderNoRow = {
  id?: string | null;
  so_doc_no: string | null;
  do_number: string | null;
  do_date: string | null;
  created_at?: string | null;
};

export type DeliveryOrderRef = { id: string; docNo: string };

function groupedBySalesOrder(rows: DeliveryOrderNoRow[]): Map<string, Array<{ id: string | null; no: string }>> {
  const bySo = new Map<string, Array<{ id: string | null; no: string; sortKey: string }>>();
  for (const r of rows) {
    if (!r.so_doc_no || !r.do_number) continue;
    const list = bySo.get(r.so_doc_no) ?? [];
    list.push({ id: r.id ?? null, no: r.do_number, sortKey: r.do_date ?? r.created_at ?? '' });
    bySo.set(r.so_doc_no, list);
  }
  const out = new Map<string, Array<{ id: string | null; no: string }>>();
  for (const [so, list] of bySo) {
    list.sort((a, b) => b.sortKey.localeCompare(a.sortKey) || b.no.localeCompare(a.no));
    out.set(so, list.map((d) => ({ id: d.id, no: d.no })));
  }
  return out;
}

export function doNosBySalesOrder(rows: DeliveryOrderNoRow[]): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const [so, list] of groupedBySalesOrder(rows)) out.set(so, list.map((d) => d.no));
  return out;
}

export function doRefsBySalesOrder(rows: DeliveryOrderNoRow[]): Map<string, DeliveryOrderRef[]> {
  const out = new Map<string, DeliveryOrderRef[]>();
  for (const [so, list] of groupedBySalesOrder(rows)) {
    out.set(so, list.flatMap((d) => (d.id ? [{ id: d.id, docNo: d.no }] : [])));
  }
  return out;
}
