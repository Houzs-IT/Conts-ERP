import { buildVariantSummary } from '../shared/variant-summary';

const canonical = (v: unknown): string => {
  if (v === null || v === undefined) return 'null';
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  if (typeof v === 'object') {
    const entries = Object.entries(v as Record<string, unknown>)
      .filter(([, x]) => x !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    if (entries.length === 0) return 'null';
    return `{${entries.map(([k, x]) => `${JSON.stringify(k)}:${canonical(x)}`).join(',')}}`;
  }
  return JSON.stringify(v);
};

export function description2InputsChanged(
  stored: { item_group?: unknown; variants?: unknown },
  patch: { itemGroup?: unknown; variants?: unknown },
): boolean {
  if (patch.itemGroup !== undefined && String(patch.itemGroup ?? '') !== String(stored.item_group ?? '')) return true;
  if (patch.variants !== undefined && canonical(patch.variants) !== canonical(stored.variants)) return true;
  return false;
}


export function poLineDescription2(
  itemGroup: string | null | undefined,
  variants: unknown,
  stored: string | null | undefined,
): string | null {
  const summary = variants && typeof variants === 'object' && !Array.isArray(variants)
    ? buildVariantSummary(itemGroup, variants as Record<string, unknown>).trim()
    : '';
  if (summary !== '') return summary;
  const s = (stored ?? '').trim();
  return s === '' ? null : s;
}
