import { soConvertedPoNumbers } from './so-converted-po';

export type PlanningPoRow = { doc_no: string | null; company_id: number | string | null };

export async function planningPoNosByDoc(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  sb: any,
  rows: PlanningPoRow[],
): Promise<Map<string, string[]>> {
  const byCompany = new Map<number, string[]>();
  for (const r of rows) {
    if (!r.doc_no || r.company_id == null) continue;
    const cid = Number(r.company_id);
    if (!Number.isFinite(cid)) continue;
    const list = byCompany.get(cid) ?? [];
    list.push(String(r.doc_no));
    byCompany.set(cid, list);
  }
  const out = new Map<string, string[]>();
  for (const [cid, docs] of byCompany) {
    for (const [doc, pos] of await soConvertedPoNumbers(sb, docs, cid)) out.set(doc, pos);
  }
  return out;
}
