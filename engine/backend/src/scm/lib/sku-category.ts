import { pgrestIn } from './pgrest-in-list';
import { REQUIRED_VARIANT_AXES_BY_CATEGORY } from '../shared/so-variant-rule';

export type CategoryResolvableLine = {
  materialKind?: unknown;
  itemCode?: unknown;
};

const codeOf = (it: CategoryResolvableLine): string =>
  String(it.itemCode ?? '').trim();

const PRODUCT_KIND = 'mfg_product';

/**
 * `item_code -> category` (lowercased) for every product line in `items`.
 *
 * COMPANY-SCOPED, for the reason grns.ts:287 gives: `code` is shared between the
 * two organisations, so an unscoped read can answer with the other company's
 * product. A null companyId reads unscoped — single-company / pre-migration.
 *
 * Fail-soft: a read error yields an empty map, and every caller then falls back
 * to the value it already had. This helper improves a line; it must never be
 * the reason one cannot be saved.
 */
export async function skuCategoryMap(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- Supabase client without generated types; project-wide pattern
  sb: any,
  items: readonly CategoryResolvableLine[],
  companyId: number | null,
): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const codes = [...new Set(
    items
      .filter((it) => String(it.materialKind ?? '') === PRODUCT_KIND)
      .map(codeOf)
      .filter((code) => code !== ''),
  )];
  if (codes.length === 0) return out;
  try {
    let q = pgrestIn(sb.from('mfg_products').select('code, category'), 'code', codes);
    if (companyId != null) q = q.eq('company_id', companyId);
    const { data, error } = await q;
    if (error) {
      /* eslint-disable-next-line no-console */
      console.error('[sku-category] product read failed — lines keep the caller\'s group:', error.message);
      return out;
    }
    for (const r of (data ?? []) as Array<{ code: string; category: string | null }>) {
      const cat = (r.category ?? '').trim().toLowerCase();
      if (cat) out.set(r.code, cat);
    }
  } catch {
    /* Fail-soft — see the contract above. */
  }
  return out;
}

export function lineItemGroup(
  bySkuCode: Map<string, string>,
  it: CategoryResolvableLine & { itemGroup?: unknown },
): string | null {
  return bySkuCode.get(codeOf(it))
    ?? (typeof it.itemGroup === 'string' && it.itemGroup.trim() !== ''
      ? it.itemGroup
      : null);
}

export async function skuCategoryResolver(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- see skuCategoryMap
  sb: any,
  items: readonly CategoryResolvableLine[],
  companyId: number | null,
): Promise<(it: CategoryResolvableLine & { itemGroup?: unknown }) => string | null> {
  const bySkuCode = await skuCategoryMap(sb, items, companyId);
  return (it) => lineItemGroup(bySkuCode, it);
}

export async function skuUomResolver(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- see skuCategoryMap
  sb: any,
  items: readonly CategoryResolvableLine[],
  companyId: number | null,
): Promise<(it: CategoryResolvableLine & { uom?: unknown }) => string | null> {
  const bySkuCode = new Map<string, string>();
  const codes = [...new Set(items.filter((it) => String(it.materialKind ?? '') === PRODUCT_KIND).map(codeOf).filter((code) => code !== ''))];
  if (codes.length > 0) {
    let q = pgrestIn(sb.from('mfg_products').select('code, uom'), 'code', codes);
    if (companyId != null) q = q.eq('company_id', companyId);
    const { data, error } = await q;
    /* eslint-disable-next-line no-console */
    if (error) console.error('[sku-uom] product read failed, lines keep the caller\'s unit:', error.message);
    for (const r of (data ?? []) as Array<{ code: string; uom: string | null }>) {
      const uom = (r.uom ?? '').trim();
      if (uom) bySkuCode.set(r.code, uom);
    }
  }
  return (it) => {
    const sent = typeof it.uom === 'string' ? it.uom.trim() : '';
    return sent || bySkuCode.get(codeOf(it)) || null;
  };
}

export async function resolveItemGroups<
  T extends { itemCode?: unknown; itemGroup?: unknown },
>(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- see skuCategoryMap
  sb: any,
  items: readonly T[],
  companyId: number | null,
): Promise<T[]> {
  const bySkuCode = await skuCategoryMap(
    sb,
    items.map((it) => ({ materialKind: PRODUCT_KIND, itemCode: it.itemCode })),
    companyId,
  );
  return items.map((it) => ({ ...it, itemGroup: lineItemGroup(bySkuCode, it) }));
}

export function lineIdentityFields(
  groupOf: (it: CategoryResolvableLine & { itemGroup?: unknown }) => string | null,
  it: CategoryResolvableLine & { itemGroup?: unknown; variants?: unknown },
  summarise: (group: string, variants: Record<string, unknown> | null) => string,
): { item_group: string | null; description2: string | null } {
  const item_group = groupOf(it);
  return {
    item_group,
    description2: summarise(
      String(item_group ?? ''),
      (it.variants as Record<string, unknown> | null) ?? null,
    ) || null,
  };
}

const COMPOSED_ONLY_FOR_SOFA_OR_BEDFRAME = [
  'fabricCode', 'colorCode', 'colourCode', 'fabricColor',
  'seatHeight', 'depth', 'gap', 'divanHeight', 'legHeight', 'sofaLegHeight',
] as const;

const COMPOSING_GROUPS = new Set(['sofa', 'bedframe']);
const FABRIC_ONLY_GROUPS = new Set(['fabric_accessory']);
const FABRIC_KEYS = new Set<string>(
  (REQUIRED_VARIANT_AXES_BY_CATEGORY.fabric_accessory ?? []).flatMap((a) => a.aliases),
);

export function attributesTheGroupWillIgnore(
  itemGroup: string | null | undefined,
  variants: Record<string, unknown> | null | undefined,
): string[] {
  const group = (itemGroup ?? '').trim().toLowerCase();
  if (COMPOSING_GROUPS.has(group)) return [];
  if (!variants) return [];
  const fabricOnly = FABRIC_ONLY_GROUPS.has(group);
  return COMPOSED_ONLY_FOR_SOFA_OR_BEDFRAME.filter((k) => {
    if (fabricOnly && FABRIC_KEYS.has(k)) return false;
    const v = (variants as Record<string, unknown>)[k];
    return typeof v === 'string' ? v.trim() !== '' : v != null;
  });
}

export function keyedVariantWithWarning(
  docNo: string,
  it: { item_code?: unknown; item_group?: unknown; variants?: unknown },
  compute: (group: string | null, variants: Record<string, unknown> | null) => string,
): string {
  const group = (it.item_group as string | null) ?? null;
  const variants = (it.variants as Record<string, unknown> | null) ?? null;
  const ignored = attributesTheGroupWillIgnore(group, variants);
  if (ignored.length) {
    /* eslint-disable-next-line no-console */
    console.error(
      `[variant-key] ${docNo} ${String(it.item_code ?? '')}: item_group=${JSON.stringify(group)} `
      + `ignores ${ignored.join(', ')} — stock keyed WITHOUT them (docs/bugs/0514)`,
    );
  }
  return compute(group, variants);
}
