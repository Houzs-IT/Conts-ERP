import { cleanSearch } from './outstanding-so-page';
import { escapeForOr } from './postgrest-search';

export const RETURN_PAGE_SIZE_MAX = 100;
const RETURN_PAGE_SIZE_DEFAULT = 30;

export interface ReturnListPage { page: number; pageSize: number; q: string }

export function parseReturnListPage(query: (k: string) => string | undefined): ReturnListPage | null {
  const raw = query('page');
  if (raw == null || raw === '') return null;
  const p = Number(raw);
  const s = Number(query('pageSize'));
  return {
    page: Number.isFinite(p) && p > 0 ? Math.floor(p) : 0,
    pageSize: Number.isFinite(s) && s > 0 ? Math.min(RETURN_PAGE_SIZE_MAX, Math.floor(s)) : RETURN_PAGE_SIZE_DEFAULT,
    q: cleanSearch(query('q')),
  };
}

export function pageRange(p: ReturnListPage): [number, number] {
  return [p.page * p.pageSize, p.page * p.pageSize + p.pageSize - 1];
}

export const DR_SEARCH_COLS = [
  'return_number', 'do_doc_no', 'debtor_name', 'debtor_code', 'ref', 'customer_so_no',
  'branding', 'sales_location', 'reason', 'venue',
] as const;

export const PR_SEARCH_COLS = ['return_number', 'credit_note_ref', 'reason'] as const;

export function returnSearchOr(cols: readonly string[], q: string, supplierIds: readonly string[] = []): string | null {
  const s = escapeForOr(q);
  if (!s) return null;
  const parts = cols.map((c) => `${c}.ilike.%${s}%`);
  if (supplierIds.length > 0) parts.push(`supplier_id.in.(${supplierIds.join(',')})`);
  return parts.join(',');
}
