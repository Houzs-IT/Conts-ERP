import { houseSofaBrandName } from '../shared/so-branding-label';

export type BrandRow = Record<string, unknown>;

export interface NormalisedBrand {
  name: string;
  logoKey: string | null;
}

export function normaliseBrandRows(rows: readonly BrandRow[]): NormalisedBrand[] {
  return rows
    .map((r) => ({
      name: String(r.name ?? '').trim(),
      logoKey: (() => {
        const v = (r.logoR2Key ?? r.logo_r2_key) as string | null | undefined;
        const s = typeof v === 'string' ? v.trim() : '';
        return s || null;
      })(),
    }))
    .filter((b) => b.name);
}

export interface BrandLetterheadInput {
  /** The active company's brand pool. MUST be read with a company predicate;
   *  the sofa rule below refuses to leak even if it is not. */
  brands: readonly BrandRow[];
  itemGroups: ReadonlyArray<string | null | undefined>;
  firstDescription: string | null | undefined;
  companyCode: string | null | undefined;
}

export function resolveBrandLetterheadKey(input: BrandLetterheadInput): string | null {
  const brands = normaliseBrandRows(input.brands ?? []);

  const hasSofa = (input.itemGroups ?? []).some((g) =>
    String(g ?? '').toUpperCase().includes('SOFA'),
  );
  if (hasSofa) {
    /* THE COMPANY's house sofa brand, from the owner's own 2026-08-18 rule —
       never the literal 'ZANOTTI', which is one company's answer to it. An
       unidentifiable company yields null and falls through to the prefix match
       below, exactly as a sofa order with no house-brand logo already did. */
    const houseName = houseSofaBrandName(input.companyCode);
    if (houseName) {
      const wanted = houseName.toUpperCase();
      const house = brands.find((b) => b.name.toUpperCase() === wanted && b.logoKey);
      if (house) return house.logoKey;
    }
  }

  const firstDesc = String(input.firstDescription ?? '').trim().toUpperCase();
  if (firstDesc) {
    let best: NormalisedBrand | null = null;
    for (const b of brands) {
      if (!firstDesc.startsWith(b.name.toUpperCase())) continue;
      if (!best || b.name.length > best.name.length) best = b;
    }
    return best?.logoKey ?? null;
  }
  return null;
}
