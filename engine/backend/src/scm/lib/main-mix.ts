import { normCategory, MAIN_CATEGORIES } from './so-readiness';
import { loadProductsByCodes } from './mfg-pricing-recompute';
import { SOFA_MIX_RULE_ON } from './renovation-flow-rules';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- see the comment above
type Sb = any;

export const SOFA_MIX_ERROR = 'so_sofa_no_other_main';

export const SOFA_MIX_REASON =
  'A sofa cannot share an order with a bedframe or mattress. Service and accessory items are fine.';

export type MixRefusal = { status: 400 | 409; body: { error: string; reason: string } };

export const sofaMixRefusal = (): MixRefusal =>
  ({ status: 400, body: { error: SOFA_MIX_ERROR, reason: SOFA_MIX_REASON } });

const mixCheckUnavailable = (where: string, detail?: string): MixRefusal => {
  /* eslint-disable-next-line no-console */
  console.error(`[main-mix] ${where} read failed — refusing rather than passing the gate:`, detail ?? '(no detail)');
  return {
    status: 409,
    body: {
      error: 'sofa_mix_check_unavailable',
      reason: "Could not check this order's item mix, so nothing was saved. Please try again.",
    },
  };
};

export function mixesSofaWithOtherMain(rawCategories: Array<string | null | undefined>): boolean {
  const cats = rawCategories.map(normCategory);
  return cats.includes('SOFA') && cats.some((cat) => cat !== 'SOFA' && MAIN_CATEGORIES.has(cat));
}

const clean = (v: unknown): string => String(v ?? '').trim();

export type CreateMixLine = { itemCode?: unknown; itemGroup?: unknown };

export async function createMixRefusal(
  sb: Sb, items: readonly CreateMixLine[], companyId: number | null | undefined,
): Promise<MixRefusal | null> {
  if (!SOFA_MIX_RULE_ON || items.length === 0) return null;
  const codes = items.map((it) => clean(it.itemCode));
  const byCode = await loadProductsByCodes(sb, codes, companyId);
  const unresolved = codes.filter((code) => code !== '' && !byCode.has(code));
  if (unresolved.length > 0) {
    return mixCheckUnavailable('mfg_products (create)', `${unresolved.length} validated code(s) did not come back`);
  }
  return mixesSofaWithOtherMain(items.map((it) =>
    byCode.get(clean(it.itemCode))?.category ?? (it.itemGroup as string | null | undefined) ?? ''))
    ? sofaMixRefusal()
    : null;
}

export type MixLineTable = 'mfg_sales_order_items' | 'consignment_sales_order_items';

async function liveLines(sb: Sb, table: MixLineTable, docNo: string): Promise<
  | { ok: true; rows: Array<{ id: string; item_code: string; item_group: string | null }> }
  | { ok: false; detail: string }
> {
  const { data, error } = await sb.from(table)
    .select('id, item_code, item_group')
    .eq('doc_no', docNo).eq('cancelled', false);
  if (error) return { ok: false, detail: String((error as { message?: unknown }).message ?? error) };
  return { ok: true, rows: (data ?? []) as Array<{ id: string; item_code: string; item_group: string | null }> };
}

const catOf = (
  byCode: Map<string, { category?: string | null }>, code: string, group: string | null,
): string => byCode.get(code)?.category ?? group ?? '';

export async function lineMixRefusal(
  sb: Sb,
  table: MixLineTable,
  docNo: string,
  excludeItemId: string | null,
  newItemCode: string,
  companyId: number | null | undefined,
): Promise<MixRefusal | null> {
  if (!SOFA_MIX_RULE_ON) return null;
  const newCode = clean(newItemCode);
  const live = await liveLines(sb, table, docNo);
  if (!live.ok) return mixCheckUnavailable(table, live.detail);
  const rows = live.rows;
  const byCode = await loadProductsByCodes(sb, rows.map((r) => r.item_code).concat(newCode), companyId);
  if (newCode !== '' && !byCode.has(newCode)) {
    return mixCheckUnavailable('mfg_products (line)', `the validated code ${newCode} did not come back`);
  }
  const before = rows.map((r) => catOf(byCode, r.item_code, r.item_group));
  const after = rows.filter((r) => r.id !== excludeItemId)
    .map((r) => catOf(byCode, r.item_code, r.item_group))
    .concat(byCode.get(newCode)?.category ?? '');
  return mixesSofaWithOtherMain(after) && !mixesSofaWithOtherMain(before) ? sofaMixRefusal() : null;
}

export type AmendmentMixLine = {
  salesOrderItemId?: string | null;
  changeType?: string | null;
  newItemCode?: string | null;
};

export async function amendmentMixRefusal(
  sb: Sb, docNo: string, lines: readonly AmendmentMixLine[], companyId: number | null | undefined,
): Promise<MixRefusal | null> {
  if (!SOFA_MIX_RULE_ON) return null;
  const code = (l: AmendmentMixLine) => clean(l.newItemCode);
  const kind = (l: AmendmentMixLine) => clean(l.changeType).toUpperCase();
  const requested = lines.map(code).filter(Boolean);
  if (requested.length === 0) return null;
  const live = await liveLines(sb, 'mfg_sales_order_items', docNo);
  if (!live.ok) return mixCheckUnavailable('mfg_sales_order_items (amendment)', live.detail);
  const rows = live.rows;
  const byCode = await loadProductsByCodes(sb, rows.map((r) => r.item_code).concat(requested), companyId);
  const unresolved = requested.filter((x) => !byCode.has(x));
  if (unresolved.length > 0) {
    return mixCheckUnavailable('mfg_products (amendment)', `${unresolved.length} validated code(s) did not come back`);
  }
  const before = rows.map((r) => catOf(byCode, r.item_code, r.item_group));

  const removed = new Set(lines.filter((l) => kind(l) === 'REMOVE' && l.salesOrderItemId)
    .map((l) => l.salesOrderItemId as string));
  const swappedTo = new Map<string, string>();
  for (const l of lines) {
    if (kind(l) !== 'REMOVE' && l.salesOrderItemId && code(l)) swappedTo.set(l.salesOrderItemId, code(l));
  }
  const after = rows.filter((r) => !removed.has(r.id)).map((r) => {
    const swap = swappedTo.get(r.id);
    return swap ? (byCode.get(swap)?.category ?? '') : catOf(byCode, r.item_code, r.item_group);
  });
  for (const l of lines) {
    if (kind(l) === 'ADD' && code(l)) after.push(byCode.get(code(l))?.category ?? '');
  }
  return mixesSofaWithOtherMain(after) && !mixesSofaWithOtherMain(before) ? sofaMixRefusal() : null;
}
