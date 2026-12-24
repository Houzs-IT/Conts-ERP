import { chunkIn } from './paginate-all';
import { pgrestInList } from './pgrest-in-list';

const UNIT_BOUND_CATEGORIES: ReadonlySet<string> = new Set(['WORKS', 'BUILTIN', 'SERVICE']);

export const isUnitBoundCategory = (category: string | null | undefined): boolean =>
  UNIT_BOUND_CATEGORIES.has(String(category ?? '').toUpperCase());

export const isOneSoPerPoCategory = (category: string | null | undefined): boolean =>
  isUnitBoundCategory(category) && String(category ?? '').toUpperCase() !== 'SERVICE';

export const isBuiltInCategory = (category: string | null | undefined): boolean => String(category ?? '').toUpperCase() === 'BUILTIN';

export const NO_UNIT_BOUND_CODES: ReadonlySet<string> = new Set();

export async function loadUnitBoundCodes(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the scm PostgREST client is untyped
  sb: any,
  companyId: number | null,
  codes: ReadonlyArray<string | null | undefined>,
): Promise<ReadonlySet<string>> {
  const wanted = [...new Set(codes.map((c) => (c ?? '').trim()).filter(Boolean))];
  if (companyId == null || wanted.length === 0) return NO_UNIT_BOUND_CODES;
  const { data, error } = await chunkIn<{ code: string; category: string | null }>(wanted, (batch, from, to) => sb
    .from('mfg_products')
    .select('code, category')
    .eq('company_id', companyId)
    .filter('code', 'in', pgrestInList(batch))
    .order('id')
    .range(from, to));
  if (error) throw new Error(`unit_bound_load_failed: ${error.message}`);
  return new Set((data ?? []).filter((p) => isUnitBoundCategory(p.category)).map((p) => p.code));
}
