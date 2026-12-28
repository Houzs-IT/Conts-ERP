import { normaliseTypographicQuotes } from './mfg-pricing';

export type InventoryItemGroup =
  | 'sofa'
  | 'bedframe'
  | 'mattress'
  | 'accessory'
  | 'others'
  | 'service';

export type VariantAttrs = {
  fabricCode?: string | null;
  colorCode?: string | null;
  colourCode?: string | null;
  fabricColor?: string | null;
  seatHeight?: string | null;
  depth?: string | null;
  gap?: string | null;
  divanHeight?: string | null;
  legHeight?: string | null;
  sofaLegHeight?: string | null;
  totalHeight?: string | null;
  specials?: Array<string | { code?: string | null; label?: string | null }> | null;
};

const ATTRS_BY_GROUP: Record<string, Array<keyof VariantAttrs>> = {
  sofa: ['fabricCode', 'seatHeight', 'legHeight'],
  bedframe: ['fabricCode', 'gap', 'divanHeight', 'legHeight', 'totalHeight'],
  mattress: [],
  fabric_accessory: ['fabricCode'],
  accessory: [],
  others: [],
  service: [],
};

const norm = (v: unknown): string =>
  v == null ? '' : normaliseTypographicQuotes(String(v).trim().toLowerCase());

const normSpecials = (specials: VariantAttrs['specials']): string => {
  if (!Array.isArray(specials) || specials.length === 0) return '';
  return specials
    .map((s) => (typeof s === 'string' ? s : (s?.code ?? s?.label ?? '')))
    .map(norm)
    .filter(Boolean)
    .sort()
    .join(',');
};

export function computeVariantKey(
  itemGroup: string | null | undefined,
  attrs: VariantAttrs | null | undefined,
): string {
  const group = norm(itemGroup);
  const a = attrs ?? {};
  const parts: string[] = [];

  for (const k of ATTRS_BY_GROUP[group] ?? []) {
    const raw = k === 'fabricCode'
      ? (a.fabricCode ?? a.colorCode ?? a.colourCode ?? a.fabricColor)
      : k === 'seatHeight'
        ? (a.seatHeight ?? a.depth)
        : k === 'legHeight'
          ? (a.legHeight ?? a.sofaLegHeight)
          : (a[k] as unknown);
    const val = norm(raw);
    if (val) parts.push(`${k.toLowerCase()}=${val}`);
  }

  const sp = normSpecials(a.specials);
  if (sp) parts.push(`special=${sp}`);

  return parts.join('|');
}

const VARIANT_LABELS: Record<string, string> = {
  fabriccode: 'Fabric',
  seatheight: 'Seat',
  gap: 'Gap',
  divanheight: 'Divan',
  legheight: 'Leg',
  totalheight: 'Total H',
  special: 'Special',
};

export function formatVariantKey(
  key: string | null | undefined,
  fabricSupplierCode?: string | null,
): string {
  if (!key) return '';
  const sup = (fabricSupplierCode ?? '').trim();
  return key
    .split('|')
    .map((part) => {
      const eq = part.indexOf('=');
      if (eq < 0) return part;
      const slug = part.slice(0, eq);
      const value = part.slice(eq + 1);
      if (slug === 'fabriccode') {
        const code = value.toUpperCase();
        return sup && sup.toUpperCase() !== code ? `${code} (${sup})` : code;
      }
      const label = (VARIANT_LABELS[slug] ?? slug).toUpperCase();
      return `${label} ${value}`;
    })
    .join(' / ');
}
