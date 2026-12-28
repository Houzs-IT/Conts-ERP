import { buildVariantSummary } from '@2990s/shared';
import { routeField, type AmendmentFieldKind, type FieldRouting } from './amendment-routing';

export type AmendmentOldSnapshot = {
  itemCode?: string;
  qty?: number;
  unitPriceSen?: number;
  description2?: string | null;
  variants?: unknown;
  itemGroup?: string | null;
  item_group?: string | null;
  remark?: string | null;
  discountSen?: number | null;
};

export type DiffableAmendmentLine = {
  change_type: string;
  new_item_code?: string | null;
  new_variants?: unknown;
  new_qty?: number | null;
  new_unit_price_sen?: number | null;
  new_remark?: string | null;
  new_discount_sen?: number | null;
  old_snapshot?: unknown;
};

export const amendmentOldSnapshot = (l: DiffableAmendmentLine): AmendmentOldSnapshot =>
  (l.old_snapshot as AmendmentOldSnapshot | null) ?? {};

export type AmendmentLineChangedFields = {
  itemCode: boolean;
  qty: boolean;
  unitPrice: boolean;
  variants: boolean;
  remark: boolean;
  discount: boolean;
};

const EVERYTHING: AmendmentLineChangedFields = {
  itemCode: true, qty: true, unitPrice: true, variants: true, remark: true, discount: true,
};

const BEDFRAME_ONLY_AXES = ['divanHeight', 'gap', 'totalHeight', 'colourLabel'] as const;

const SOFA_ONLY_AXES = ['seatHeight', 'depth'] as const;

const asBag = (v: unknown): Record<string, unknown> | null =>
  v && typeof v === 'object' ? (v as Record<string, unknown>) : null;

const hasAxis = (v: unknown, keys: readonly string[]): boolean => {
  const bag = asBag(v);
  if (!bag) return false;
  return keys.some((k) => bag[k] != null && String(bag[k]).trim() !== '');
};

export const resolveVariantGroup = (l: DiffableAmendmentLine): string => {
  const old = amendmentOldSnapshot(l);
  const stamped = (old.itemGroup ?? old.item_group ?? '').trim();
  if (stamped) return stamped;
  if (hasAxis(l.new_variants, BEDFRAME_ONLY_AXES)) return 'bedframe';
  if (hasAxis(old.variants, BEDFRAME_ONLY_AXES)) return 'bedframe';
  return '';
};

export const unrenderedVariantAxes = (group: string, variants: unknown): string[] => {
  const dropped = group.toLowerCase().includes('bedframe') ? SOFA_ONLY_AXES : BEDFRAME_ONLY_AXES;
  const bag = asBag(variants);
  if (!bag) return [];
  return dropped.filter((k) => bag[k] != null && String(bag[k]).trim() !== '');
};

const summaryOf = (group: string, v: unknown): string =>
  buildVariantSummary(group, asBag(v)).trim();

export const amendmentVariantSummaries = (
  l: DiffableAmendmentLine,
): { from: string; to: string } => {
  const group = resolveVariantGroup(l);
  const old = amendmentOldSnapshot(l);
  const from = old.variants != null
    ? summaryOf(group, old.variants)
    : (old.description2 ?? '').trim();
  return { from, to: summaryOf(group, l.new_variants) };
};

export const amendmentUnrenderedAxes = (
  l: DiffableAmendmentLine,
): { from: string[]; to: string[] } => {
  const group = resolveVariantGroup(l);
  return {
    from: unrenderedVariantAxes(group, amendmentOldSnapshot(l).variants),
    to: unrenderedVariantAxes(group, l.new_variants),
  };
};

const variantsChanged = (l: DiffableAmendmentLine): boolean => {
  const old = amendmentOldSnapshot(l);
  const group = resolveVariantGroup(l);
  const to = summaryOf(group, l.new_variants);
  if (old.variants == null) return (old.description2 ?? '').trim() !== to;
  return summaryOf(group, old.variants) !== to;
};

export function amendmentLineChangedFields(
  l: DiffableAmendmentLine,
): AmendmentLineChangedFields {
  if (l.change_type === 'ADD') {
    return {
      ...EVERYTHING,
      remark: (l.new_remark ?? '').trim() !== '',
      discount: Math.round(l.new_discount_sen ?? 0) > 0,
    };
  }
  const old = amendmentOldSnapshot(l);
  if (l.change_type === 'REMOVE') {
    return {
      ...EVERYTHING,
      remark: (old.remark ?? '').trim() !== '',
      discount: Math.round(old.discountSen ?? 0) > 0,
    };
  }
  return {
    itemCode: (l.new_item_code ?? old.itemCode ?? null) !== (old.itemCode ?? null),
    qty:      (l.new_qty ?? old.qty ?? null) !== (old.qty ?? null),
    unitPrice: l.new_unit_price_sen != null
      && l.new_unit_price_sen !== (old.unitPriceSen ?? null),
    variants: variantsChanged(l),
    remark: l.new_remark != null
      && l.new_remark.trim() !== (old.remark ?? '').trim(),
    discount: l.new_discount_sen != null
      && Math.round(l.new_discount_sen) !== Math.round(old.discountSen ?? 0),
  };
}

export type AmendmentSigDraft = {
  itemCode: string;
  qty: number;
  unitPriceSen: number;
  variants?: unknown;
  remark?: string | null;
  discountSen?: number | null;
};

export const amendmentVariants = (v: unknown): Record<string, unknown> | null => {
  if (v == null || typeof v !== 'object' || Array.isArray(v)) return null;
  const rest = { ...(v as Record<string, unknown>) };
  delete rest.remark;
  return Object.keys(rest).length === 0 ? null : rest;
};

export const amendmentLineSig = (d: AmendmentSigDraft): string => JSON.stringify({
  itemCode:     d.itemCode,
  qty:          d.qty,
  unitPriceSen: d.unitPriceSen,
  variants:     d.variants ?? null,
  remark:       d.remark ?? '',
  discountSen:  Math.round(d.discountSen ?? 0),
});

export const amendmentRequestedUnitPriceSen = (
  d: { unitPriceSen: number; priceAuthored?: boolean },
): number | null => (d.unitPriceSen === 0 && d.priceAuthored !== true ? null : d.unitPriceSen);

/* HC-0095 — the price half of an amendment line's payload. A requested 0 can
   only be an authored one (see above), so it carries `zeroPriceIntended`; the
   apply refuses a 0 without it and keeps the stored price, which also covers a
   0 queued by an older bundle. */
export const amendmentPriceFields = (
  d: { unitPriceSen: number; priceAuthored?: boolean },
): { newUnitPriceSen?: number; zeroPriceIntended?: true } => {
  const sen = amendmentRequestedUnitPriceSen(d);
  if (sen == null) return {};
  return sen === 0 ? { newUnitPriceSen: 0, zeroPriceIntended: true } : { newUnitPriceSen: sen };
};

export const amendmentLineIsChange = (l: DiffableAmendmentLine): boolean => {
  const f = amendmentLineChangedFields(l);
  return f.itemCode || f.qty || f.unitPrice || f.variants || f.remark || f.discount;
};

export const amendmentLineFieldKinds = (l: DiffableAmendmentLine): AmendmentFieldKind[] => {
  if (l.change_type === 'ADD' || l.change_type === 'REMOVE') return ['LINE'];
  const f = amendmentLineChangedFields(l);
  const kinds: AmendmentFieldKind[] = [];
  if (f.itemCode) kinds.push('SPEC');
  if (f.variants) kinds.push('VARIANT');
  if (f.qty) kinds.push('QTY');
  if (f.unitPrice) kinds.push('PRICE');
  if (f.remark) kinds.push('LINE');
  if (f.discount) kinds.push('PRICE');
  return kinds;
};

export const amendmentLineRouting = (l: DiffableAmendmentLine): FieldRouting[] =>
  amendmentLineFieldKinds(l).map(routeField);

export const visibleAmendmentLines = <T extends DiffableAmendmentLine>(
  lines: T[],
): T[] => lines.filter(amendmentLineIsChange);
