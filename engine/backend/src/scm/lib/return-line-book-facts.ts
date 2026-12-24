import { buildVariantSummary } from '../shared';
import { bookLineItem } from '../../services/autocount-book-item';
import { bindingsFor } from './autocount-outbox';
import { activeCompanyId, BASE_COMPANY_CODE, type CompanyScopeCtx } from './companyScope';
import type { ReturnLineBookFacts } from './return-line-export-columns';

export function composedDescription2(
  itemGroup: string | null | undefined,
  variants: unknown,
  stored: string | null | undefined,
): string | null {
  const composed = variants && typeof variants === 'object'
    ? buildVariantSummary(itemGroup ?? null, variants as Record<string, unknown>)
    : '';
  const text = (composed || stored || '').trim();
  return text === '' ? null : text;
}

export function companyHasAutoCountBook(c: CompanyScopeCtx): boolean {
  const code = c.get('companyCode');
  return typeof code === 'string' && code.trim().toUpperCase() === BASE_COMPANY_CODE;
}

const tidy = (v: string | null | undefined): string | null => String(v ?? '').trim() || null;

export type ReturnBookContext = {
  inBook: boolean;
  bindings: Map<string, Map<string, string>>;
};

export async function readReturnBookContext(
  sb: unknown,
  c: CompanyScopeCtx,
  lines: Array<{ code: string | null | undefined; supplierId: string | null }>,
): Promise<{ error: string | null; ctx: ReturnBookContext }> {
  const companyId = activeCompanyId(c);
  const inBook = companyHasAutoCountBook(c) && companyId != null;
  const ctx: ReturnBookContext = { inBook, bindings: new Map() };
  if (!inBook) return { error: null, ctx };
  const bySupplier = new Map<string, string[]>();
  for (const l of lines) {
    const code = (l.code ?? '').trim();
    if (!code) continue;
    const key = l.supplierId ?? '';
    bySupplier.set(key, [...(bySupplier.get(key) ?? []), code]);
  }
  try {
    for (const [supplierId, codes] of bySupplier) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any -- bindingsFor takes the untyped supabase-js client the SCM routes carry
      ctx.bindings.set(supplierId, await bindingsFor(sb as any, companyId, codes, supplierId || null));
    }
  } catch (e) {
    return { error: `item bindings: ${e instanceof Error ? e.message : String(e)}`, ctx };
  }
  return { error: null, ctx };
}

export function returnLineBookFacts(
  book: ReturnBookContext,
  line: {
    item_code?: string | null;
    description?: string | null;
    item_group?: string | null;
    uom?: string | null;
    variants?: unknown;
    description2?: string | null;
  },
  supplier: { id: string | null; code: string | null },
): ReturnLineBookFacts {
  const description2 = composedDescription2(line.item_group, line.variants, line.description2);
  if (!book.inBook) {
    return {
      itemCode: tidy(line.item_code),
      description: tidy(line.description),
      itemGroup: tidy(line.item_group),
      uom: tidy(line.uom),
      description2,
    };
  }
  const item = bookLineItem(
    { itemCode: line.item_code, description: line.description, category: line.item_group, uom: line.uom },
    supplier.code,
    { bindings: book.bindings.get(supplier.id ?? '') ?? null },
  );
  return { itemCode: item.itemCode, description: item.description, itemGroup: item.itemGroup, uom: item.uom, description2 };
}
