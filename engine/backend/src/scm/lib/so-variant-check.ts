import {
  REQUIRED_VARIANT_AXES_BY_CATEGORY,
  isColourKiv,
  missingVariantAxes,
} from '../shared';

export const REQUIRED_VARIANTS_BY_CATEGORY: Record<string, string[]> =
  Object.fromEntries(
    Object.entries(REQUIRED_VARIANT_AXES_BY_CATEGORY).map(([g, axes]) => [
      g,
      axes.map((a) => a.key),
    ]),
  );

export type SoLineForVariantCheck = {
  id?: string;
  itemCode: string;
  group: string | null | undefined;
  variants: Record<string, unknown> | null | undefined;
};

export type VariantOffender = { id?: string; itemCode: string; group: string; missing: string[] };

export function findIncompleteVariantLines(
  lines: readonly SoLineForVariantCheck[],
): VariantOffender[] {
  const out: VariantOffender[] = [];
  for (const l of lines) {
    const group = (l.group ?? '').toLowerCase();
    const missing = missingVariantAxes(group, l.variants, l.itemCode).map((a) => a.key);
    if (missing.length > 0) {
      out.push({ ...(l.id ? { id: l.id } : {}), itemCode: l.itemCode, group, missing });
    }
  }
  return out;
}

export type ColourKivOffender = { id?: string; itemCode: string; fabricLabel: string };

export function findColourKivLines(
  lines: readonly SoLineForVariantCheck[],
): ColourKivOffender[] {
  const out: ColourKivOffender[] = [];
  for (const l of lines) {
    if (!isColourKiv(l.variants)) continue;
    const label = String((l.variants as Record<string, unknown> | null)?.fabricLabel ?? '').trim();
    out.push({ ...(l.id ? { id: l.id } : {}), itemCode: l.itemCode, fabricLabel: label });
  }
  return out;
}
