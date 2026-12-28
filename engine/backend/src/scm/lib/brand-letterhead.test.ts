import { describe, it, expect } from 'vitest';
import { resolveBrandLetterheadKey, normaliseBrandRows } from './brand-letterhead';

const HOUZS_BRANDS = [
  { name: 'AKEMI', logo_r2_key: 'brands/logo-1-1783145526979.jpg' },
  { name: 'AKEMI C&C', logo_r2_key: null },
  { name: 'BEDFRAME', logo_r2_key: null },
  { name: 'Carres', logo_r2_key: null },
  { name: 'DUNLOPILLO', logo_r2_key: 'brands/logo-3-1783145521973.png' },
  { name: 'ERGOTEX', logo_r2_key: 'brands/logo-4-1783145530353.png' },
  { name: 'MY SOFA FACTORY', logo_r2_key: null },
  { name: 'MYLATEX', logo_r2_key: 'brands/logo-32-1783145538674.png' },
  { name: 'NONE', logo_r2_key: null },
  { name: 'OTHERS', logo_r2_key: null },
  { name: 'SERVICE', logo_r2_key: null },
  { name: 'ZANOTTI', logo_r2_key: 'brands/logo-2-1783145516704.png' },
];

const B2990_BRANDS = [
  { name: '2990s Mattress', logo_r2_key: null },
  { name: '2990s Sofa', logo_r2_key: null },
  { name: 'Accessories', logo_r2_key: null },
  { name: 'Bedframe', logo_r2_key: null },
  { name: 'Carres Mattress', logo_r2_key: null },
  { name: 'Happi.S Mattress', logo_r2_key: null },
  { name: 'Service', logo_r2_key: null },
];

describe('brand letterhead — the company half of the owner 2026-08-18 sofa rule', () => {
  it('a 2990 SOFA order does NOT print Houzs’s Zanotti logo (the reported defect)', () => {
    expect(
      resolveBrandLetterheadKey({
        brands: B2990_BRANDS,
        itemGroups: ['SOFA', 'SOFA', 'SERVICE'],
        firstDescription: 'HAVANA 3 SEATER',
        companyCode: '2990',
      }),
    ).toBeNull();
  });

  it('a 2990 SOFA order still refuses Zanotti even if the pool leaks Houzs rows', () => {
    expect(
      resolveBrandLetterheadKey({
        brands: [...B2990_BRANDS, ...HOUZS_BRANDS],
        itemGroups: ['SOFA'],
        firstDescription: 'HAVANA 3 SEATER',
        companyCode: '2990',
      }),
    ).toBeNull();
  });

  it('a HOUZS sofa order keeps Zanotti — the rule’s other half must not regress', () => {
    expect(
      resolveBrandLetterheadKey({
        brands: HOUZS_BRANDS,
        itemGroups: ['SOFA'],
        firstDescription: 'ZANOTTI 5526 3 SEATER',
        companyCode: 'HOUZS',
      }),
    ).toBe('brands/logo-2-1783145516704.png');
  });

  it('2990 WOULD print its own sofa brand the day that row gets a logo', () => {
    expect(
      resolveBrandLetterheadKey({
        brands: B2990_BRANDS.map((b) =>
          b.name === '2990s Sofa' ? { ...b, logo_r2_key: 'brands/logo-33-x.png' } : b,
        ),
        itemGroups: ['SOFA'],
        firstDescription: 'HAVANA 3 SEATER',
        companyCode: '2990',
      }),
    ).toBe('brands/logo-33-x.png');
  });

  it('an unresolved company code does not fall through to Zanotti', () => {
    expect(
      resolveBrandLetterheadKey({
        brands: [...B2990_BRANDS, ...HOUZS_BRANDS],
        itemGroups: ['SOFA'],
        firstDescription: 'HAVANA 3 SEATER',
        companyCode: null,
      }),
    ).toBeNull();
  });
});

describe('brand letterhead — behaviour carried over unchanged', () => {
  it('a non-sofa order matches the LONGEST brand-name prefix of the first line', () => {
    expect(
      resolveBrandLetterheadKey({
        brands: HOUZS_BRANDS,
        itemGroups: ['MATTRESS'],
        firstDescription: 'AKEMI C&C SUPERIOR 6FT',
        companyCode: 'HOUZS',
      }),
    ).toBeNull();
  });

  it('falls back to the shorter prefix only when it is the longest MATCH', () => {
    expect(
      resolveBrandLetterheadKey({
        brands: HOUZS_BRANDS,
        itemGroups: ['MATTRESS'],
        firstDescription: 'AKEMI SUPERIOR 6FT',
        companyCode: 'HOUZS',
      }),
    ).toBe('brands/logo-1-1783145526979.jpg');
  });

  it('no match, no description and an empty pool all keep the company letterhead', () => {
    const common = { itemGroups: ['MATTRESS'], companyCode: 'HOUZS' } as const;
    expect(resolveBrandLetterheadKey({ ...common, brands: HOUZS_BRANDS, firstDescription: 'NO SUCH BRAND 6FT' })).toBeNull();
    expect(resolveBrandLetterheadKey({ ...common, brands: HOUZS_BRANDS, firstDescription: '' })).toBeNull();
    expect(resolveBrandLetterheadKey({ ...common, brands: [], firstDescription: 'AKEMI SUPERIOR' })).toBeNull();
  });

  it('reads the pg driver’s camelCased column as well as the snake_case one', () => {
    expect(normaliseBrandRows([{ name: ' ZANOTTI ', logoR2Key: ' k.png ' }])).toEqual([
      { name: 'ZANOTTI', logoKey: 'k.png' },
    ]);
    expect(normaliseBrandRows([{ name: 'X', logo_r2_key: '   ' }])).toEqual([{ name: 'X', logoKey: null }]);
    expect(normaliseBrandRows([{ name: '   ', logo_r2_key: 'k' }])).toEqual([]);
  });
});
