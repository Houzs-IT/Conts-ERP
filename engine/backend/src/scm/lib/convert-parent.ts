/* eslint-disable @typescript-eslint/no-explicit-any -- PostgREST client; `sb` is
   `any` throughout the SCM routes, no exported client type. */
type Sb = any;

async function parentIds(
  sb: Sb,
  childTable: string, childFk: string, childId: string, linkCol: string,
  parentTable: string, parentCol: string,
): Promise<string[]> {
  const { data: lines, error } = await sb.from(childTable).select(linkCol).eq(childFk, childId);
  if (error || !lines) return [];
  const ids = [...new Set((lines as Array<Record<string, string | null>>)
    .map((l) => l[linkCol]).filter((v): v is string => !!v))];
  if (!ids.length) return [];
  const { data: rows, error: e2 } = await sb.from(parentTable).select(parentCol).in('id', ids);
  if (e2 || !rows) return [];
  return [...new Set((rows as Array<Record<string, string | null>>)
    .map((r) => r[parentCol]).filter((v): v is string => !!v))];
}

export const sourcePoIdsForGrn = (sb: Sb, grnId: string): Promise<string[]> =>
  parentIds(sb, 'grn_items', 'grn_id', grnId, 'purchase_order_item_id',
    'purchase_order_items', 'purchase_order_id');

export const sourceGrnIdsForPi = (sb: Sb, piId: string): Promise<string[]> =>
  parentIds(sb, 'purchase_invoice_items', 'purchase_invoice_id', piId, 'grn_item_id',
    'grn_items', 'grn_id');

const RERESOLVE: Record<string, { parents: (sb: Sb, id: string) => Promise<string[]>; table: 'purchase_orders' | 'grns' }> = {
  po_to_gr: { parents: sourcePoIdsForGrn, table: 'purchase_orders' },
  gr_to_pi: { parents: sourceGrnIdsForPi, table: 'grns' },
};

export type ReresolvedParent = { table: 'purchase_orders' | 'grns'; ids: string[] };

export async function reresolveConvertSource(
  sb: Sb,
  op: string,
  docId: string | null | undefined,
): Promise<ReresolvedParent | null> {
  const spec = RERESOLVE[op];
  if (!spec || !docId) return null;
  const ids = await spec.parents(sb, String(docId));
  return ids.length ? { table: spec.table, ids } : null;
}
