import { chunkIn } from './paginate-all';
import { pgrestInList } from './pgrest-in-list';

type ReadError = { message: string; code?: string } | null;

export type MfgProductBindingQuery = {
  codes: readonly string[];
  companyId: number | null | undefined;
  select: string;
  supplierId?: string | null;
};

export async function readMfgProductBindings<T = Record<string, unknown>>(
  sb: any, // eslint-disable-line @typescript-eslint/no-explicit-any
  { codes, companyId, select, supplierId }: MfgProductBindingQuery,
): Promise<{ data: T[]; error: ReadError }> {
  const wanted = [...new Set(codes.filter((c): c is string => Boolean(c)))];
  if (wanted.length === 0) return { data: [], error: null };

  return chunkIn<T>(wanted, (batch, from, to) => {
    let q = sb
      .from('supplier_material_bindings')
      .select(select)
      .eq('material_kind', 'mfg_product')
      .filter('item_code', 'in', pgrestInList(batch));
    if (companyId != null) q = q.eq('company_id', companyId);
    if (supplierId) q = q.eq('supplier_id', supplierId);
    return q
      .order('is_main_supplier', { ascending: false })
      .order('item_code')
      .order('id')
      .range(from, to);
  });
}
