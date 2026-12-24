const HOUZS = 'HOUZS';

export const CATEGORY_SOURCES = {
  productEnum: ['SOFA', 'BEDFRAME', 'ACCESSORY', 'MATTRESS', 'SERVICE',
                'DINING', 'BEDLINES', 'DIFFUSER', 'CARPET', 'FABRIC_ACCESSORY'] as const,
  normBuckets: ['SOFA', 'BEDFRAME', 'MATTRESS', 'ACCESSORY', 'SERVICE', 'OTHERS'] as const,
} as const;

const CATEGORY_NOUNS: ReadonlyArray<readonly [needle: string, noun: string]> = [
  ['BEDFRAME', 'Bedframe'],
  ['SOFA', 'Sofa'],
  ['MATTRESS', 'Mattress'],
  ['ACCESSOR', 'Accessory'],
  ['SERVICE', 'Service'],
  ['BEDLINE', 'Bedlines'],
  ['DIFFUSER', 'Diffuser'],
  ['DINING', 'Dining'],
  ['CARPET', 'Carpet'],
];

type Bucket = 'SOFA' | 'BEDFRAME' | 'MATTRESS' | 'OTHER';

function titleCase(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .split(' ')
    .map((w) => (w ? w.charAt(0).toUpperCase() + w.slice(1) : w))
    .join(' ');
}

export function brandingCategoryNoun(category: string | null | undefined): { bucket: Bucket; noun: string } {
  const raw = (category ?? '').trim();
  if (!raw) return { bucket: 'OTHER', noun: '' };
  const upper = raw.toUpperCase();
  for (const [needle, noun] of CATEGORY_NOUNS) {
    if (upper.includes(needle)) {
      const bucket: Bucket =
        noun === 'Sofa' ? 'SOFA' : noun === 'Bedframe' ? 'BEDFRAME' : noun === 'Mattress' ? 'MATTRESS' : 'OTHER';
      return { bucket, noun };
    }
  }
  return { bucket: 'OTHER', noun: upper === 'OTHERS' ? 'Other' : titleCase(raw) };
}

const SOFA_BRAND_HOUZS = 'ZANOTTI';
const SOFA_BRAND_2990 = '2990s Sofa';

export function houseSofaBrandName(companyCode?: string | null): string | null {
  const code = (companyCode ?? '').trim().toUpperCase();
  if (!code) return null;
  if (code === HOUZS) return SOFA_BRAND_HOUZS;
  if (code === '2990') return SOFA_BRAND_2990;
  return null;
}

export const NO_ITEMS_LABEL = 'No Items';

const PLACEHOLDER_BRAND_TEXTS = new Set(['NONE', 'N/A', 'NA', 'N.A.', 'NIL', 'TBC', 'KIV', '-', '--', '—']);

export function isPlaceholderBrandText(text: string | null | undefined): boolean {
  const t = (text ?? '').trim();
  if (t === '') return true;
  return PLACEHOLDER_BRAND_TEXTS.has(t.toUpperCase().replace(/\s+/g, ''));
}

export function brandingLabel(
  category: string | null | undefined,
  branding: string | null | undefined,
  companyCode?: string | null,
): string {
  const { bucket, noun } = brandingCategoryNoun(category);
  if (!noun) return NO_ITEMS_LABEL;

  const brand = (branding ?? '').trim();

  if (bucket === 'SOFA') {
    return houseSofaBrandName(companyCode) ?? SOFA_BRAND_2990;
  }

  if (bucket === 'BEDFRAME') {
    return noun;
  }

  if (bucket === 'MATTRESS') {
    return brand || noun;
  }

  return noun;
}
