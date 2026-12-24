import { doRefsBySalesOrder, type DeliveryOrderNoRow, type DeliveryOrderRef } from './so-delivery-order-nos';

export type DocRef = DeliveryOrderRef;

export function refsByParent<R extends Record<string, unknown>>(
  rows: readonly R[] | null | undefined,
  parentKey: keyof R & string,
  docNoKey: keyof R & string,
): Map<string, DocRef[]> {
  const out = new Map<string, DocRef[]>();
  for (const r of rows ?? []) {
    const parent = r[parentKey];
    const id = r['id'];
    const docNo = r[docNoKey];
    if (typeof parent !== 'string' || !parent) continue;
    if (typeof id !== 'string' || !id) continue;
    if (typeof docNo !== 'string' || !docNo) continue;
    const list = out.get(parent) ?? [];
    if (list.some((x) => x.id === id)) continue;
    list.push({ id, docNo });
    out.set(parent, list);
  }
  for (const list of out.values()) {
    list.sort((a, b) => b.docNo.localeCompare(a.docNo, undefined, { numeric: true }));
  }
  return out;
}

export type SoDownstreamRefs = { do_refs: DocRef[]; si_refs: DocRef[] };

const NONE: DocRef[] = Object.freeze([]) as unknown as DocRef[];
export const NO_SO_DOWNSTREAM_REFS: SoDownstreamRefs = Object.freeze({ do_refs: NONE, si_refs: NONE });

export function soDownstreamRefs(
  doRows: readonly DeliveryOrderNoRow[] | null | undefined,
  siRows: readonly Record<string, unknown>[] | null | undefined,
): Map<string, SoDownstreamRefs> {
  const byDo = doRefsBySalesOrder([...(doRows ?? [])]);
  const bySi = refsByParent(siRows, 'so_doc_no', 'invoice_number');
  const out = new Map<string, SoDownstreamRefs>();
  for (const so of new Set([...byDo.keys(), ...bySi.keys()])) {
    out.set(so, { do_refs: byDo.get(so) ?? [], si_refs: bySi.get(so) ?? [] });
  }
  return out;
}
