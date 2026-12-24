export const MFG_PRODUCT_CATEGORIES = [
  'SOFA', 'BEDFRAME', 'ACCESSORY', 'FABRIC_ACCESSORY', 'MATTRESS', 'BEDLINES', 'DINING', 'DIFFUSER', 'CARPET', 'SERVICE',
  'WORKS', 'BUILTIN', 'FURNITURE', 'LIGHTING', 'APPLIANCE', 'SOFT',
  'AIRBNB',
  'RAW',
] as const;

export type MfgProductCategory = (typeof MFG_PRODUCT_CATEGORIES)[number];

export const MFG_CATEGORY_LABELS: Readonly<Record<MfgProductCategory, string>> = {
  SOFA: 'Sofa',
  BEDFRAME: 'Bedframe',
  ACCESSORY: 'Accessory',
  FABRIC_ACCESSORY: 'Sofa Accessory',
  MATTRESS: 'Mattress',
  BEDLINES: 'Bedlines',
  DINING: 'Dining',
  DIFFUSER: 'Diffuser',
  CARPET: 'Carpet',
  SERVICE: 'Service',
  WORKS: 'Works',
  BUILTIN: 'Built-in',
  FURNITURE: 'Furniture',
  LIGHTING: 'Lighting',
  APPLIANCE: 'Appliances',
  SOFT: 'Soft furnishing',
  AIRBNB: 'Airbnb supplies',
  RAW: 'Raw material',
};

export function isMfgProductCategory(c: string | null | undefined): c is MfgProductCategory {
  return (MFG_PRODUCT_CATEGORIES as readonly string[]).includes(String(c ?? ''));
}

const liveCategories = new Map<string, string>();

export function rememberCategories(rows: ReadonlyArray<{ code: string; label: string }>): void {
  liveCategories.clear();
  for (const r of rows) liveCategories.set(r.code.toUpperCase(), r.label);
}

export function liveCategoryRows(): Array<{ code: string; label: string }> {
  return [...liveCategories].map(([code, label]) => ({ code, label }));
}

export function isLiveCategory(c: string | null | undefined): boolean {
  return liveCategories.has(String(c ?? '').toUpperCase());
}

export function allMfgCategories(): string[] {
  return [...MFG_PRODUCT_CATEGORIES, ...[...liveCategories.keys()].filter((c) => !isMfgProductCategory(c))];
}

export function mfgCategoryLabel(c: string | null | undefined): string {
  const up = String(c ?? '').toUpperCase();
  if (isMfgProductCategory(up)) return MFG_CATEGORY_LABELS[up];
  const live = liveCategories.get(up);
  if (live) return live;
  const words = up.replace(/_+/g, ' ').trim().toLowerCase();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : '';
}

export function parseMfgCategory(input: string | null | undefined, live: ReadonlyArray<{ code: string; label: string }> = []): MfgProductCategory | null {
  const raw = String(input ?? '').trim();
  if (!raw) return null;
  const code = raw.toUpperCase().replace(/[\s-]+/g, '_');
  if (isMfgProductCategory(code)) return code;
  const asLabel = raw.toUpperCase().replace(/[\s_]+/g, ' ');
  const found = MFG_PRODUCT_CATEGORIES.find((c) => MFG_CATEGORY_LABELS[c].toUpperCase() === asLabel);
  if (found) return found;
  return (live.find((g) => g.code.toUpperCase() === code || g.label.toUpperCase().replace(/[\s_]+/g, ' ') === asLabel)?.code.toUpperCase() as MfgProductCategory | undefined) ?? null;
}
