import { buildVariantSummary } from '../shared/variant-summary';

export function lineExportDescription2(
  itemGroup: string | null | undefined,
  variants: unknown,
  stored: string | null | undefined,
): string | null {
  const v = typeof variants === 'string' ? safeParse(variants) : variants;
  const composed = buildVariantSummary(itemGroup, v && typeof v === 'object' ? (v as Record<string, unknown>) : null).trim();
  if (composed) return composed;
  const s = (stored ?? '').trim();
  return s === '' ? null : s;
}

function safeParse(s: string): unknown {
  try {
    return JSON.parse(s);
  } catch {
    return null;
  }
}
