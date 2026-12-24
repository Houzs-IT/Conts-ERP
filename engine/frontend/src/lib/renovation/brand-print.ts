import type { BrandingLogo } from '../branding';
import { ensureBrandLogoLoaded, getBrandingCache, getBrandLogoCache } from '../branding';
import { renoGet, type BrandProfile } from './api';

export interface BrandPrint { name: string; logo: BrandingLogo | null; lines: string[]; bankLine?: string }

export function customerPaymentText(_brand?: BrandPrint | null): string {
  return getBrandingCache().customerPaymentDetails;
}

let brandsOnce: Promise<BrandProfile[]> | null = null;

export async function brandPrintFor(branding: string | null | undefined): Promise<BrandPrint | null> {
  const want = String(branding ?? '').trim().toLowerCase();
  if (!want) return null;
  try {
    brandsOnce ??= renoGet<{ brands: BrandProfile[] }>('/brands').then((r) => r.brands).catch(() => { brandsOnce = null; return []; });
    const brand = (await brandsOnce).find((b) => b.name.trim().toLowerCase() === want);
    if (!brand) return null;
    if (brand.logoR2Key) await ensureBrandLogoLoaded(brand.logoR2Key);
    return { name: brand.name, logo: getBrandLogoCache(brand.logoR2Key), lines: brand.companyLines.filter(Boolean), bankLine: brand.bankLine };
  } catch {
    return null;
  }
}
