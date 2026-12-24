import { chunkIn } from './paginate-all';
import { pgrestInList } from './pgrest-in-list';
import { isOneSoPerPoCategory } from './unit-bound-sku';

export type PoMode = 'combined' | 'per-so';

export interface GroupKeyInput {
  warehouseId: string | null;
  supplierId: string;
  soDocNo: string;
  categoryGroup?: string | null;
  unitBound?: boolean;
}

export function groupKeyFor(input: GroupKeyInput, toggle: PoMode): string {
  const supplier = `${input.warehouseId ?? 'null'}::${input.supplierId}`;
  /* A service gets a PO of its own (28 Nov 2026): it only tells the contractor to do the work, and on a receipt beside
     goods a line grouped 'service' would be pooled into their stock cost as freight. */
  const base = String(input.categoryGroup ?? '').toUpperCase() === 'SERVICE' ? `${supplier}::service` : supplier;
  return toggle === 'per-so' || input.unitBound ? `${base}::so:${input.soDocNo}` : base;
}

export function takesOnSiteDefault(b: { warehouseId: string | null; supplierId: string; itemCodes: readonly string[] }, inHouseId: string | null, unitBound: (code: string) => boolean): boolean {
  return b.warehouseId === null && b.supplierId === inHouseId && b.itemCodes.length > 0 && b.itemCodes.every(unitBound);
}

export interface PoGroupFacts {
  categoryGroupOf: (itemCode: string, soDocNo: string) => string | null;
  unitBound: (itemCode: string) => boolean;
}

export async function loadPoGroupFacts(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the scm PostgREST client is untyped
  sb: any,
  companyId: number | null,
  codes: readonly string[],
  docNos: readonly string[],
): Promise<PoGroupFacts> {
  const wanted = [...new Set(codes.filter(Boolean))];
  const productQ = (batch: string[], from: number, to: number) => {
    const q = sb.from('mfg_products').select('code, category, category_group').filter('code', 'in', pgrestInList(batch));
    return (companyId == null ? q : q.eq('company_id', companyId)).order('id').range(from, to);
  };
  const { data: products, error } = await chunkIn<{ code: string; category: string | null; category_group: string | null }>(wanted, productQ);
  if (error) throw new Error(`po_group_facts_failed: ${error.message}`);
  const { data: orders, error: soErr } = await chunkIn<{ doc_no: string; project_id: number | null }>([...new Set(docNos.filter(Boolean))], (batch, from, to) =>
    sb.from('mfg_sales_orders').select('doc_no, project_id').in('doc_no', batch).order('doc_no').range(from, to));
  if (soErr) throw new Error(`po_group_facts_failed: ${soErr.message}`);
  const group = new Map((products ?? []).map((p) => [p.code, p.category_group]));
  const bound = new Set((products ?? []).filter((p) => isOneSoPerPoCategory(p.category) || isOneSoPerPoCategory(p.category_group)).map((p) => p.code));
  const projectDocs = new Set((orders ?? []).filter((o) => o.project_id != null).map((o) => o.doc_no));
  return {
    categoryGroupOf: (itemCode, soDocNo) => (projectDocs.has(soDocNo) ? group.get(itemCode) ?? null : null),
    unitBound: (itemCode) => bound.has(itemCode),
  };
}
