import type { SupabaseClient } from '@supabase/supabase-js';
import { pgrestIn } from './pgrest-in-list';
import { normCategory } from './so-readiness';
import { brandForHeader, deriveListFirstItemBranding } from './so-list-first-item-branding';
import { brandingLabel } from '../shared/so-branding-label';

export type LineBrandingRow = {
  item_code?: string | null;
  branding?: string | null;
  company_id?: number | null;
};

const isBlank = (v: string | null | undefined) =>
  v == null || String(v).trim() === '';

export async function deriveLineBrandingFromProduct(
  sb: SupabaseClient,
  rows: LineBrandingRow[],
  fallbackCompanyId: number | null,
): Promise<void> {
  const need = new Map<number | null, Set<string>>();
  for (const r of rows) {
    if (!isBlank(r.branding) || !r.item_code) continue;
    const cid = r.company_id ?? fallbackCompanyId;
    if (!need.has(cid)) need.set(cid, new Set());
    need.get(cid)!.add(r.item_code);
  }
  if (need.size === 0) return;

  const brandByKey = new Map<string, string>();
  for (const [cid, codeSet] of need) {
    const codes = [...codeSet];
    for (let i = 0; i < codes.length; i += 300) {
      const chunk = codes.slice(i, i + 300);
      let q = pgrestIn(sb.from('mfg_products').select('code, branding'), 'code', chunk);
      if (cid != null) q = q.eq('company_id', cid);
      const { data, error } = await q;
      if (error) {
        // eslint-disable-next-line no-console
        console.error('[derive-line-branding] mfg_products branding read failed:', (error as { message?: unknown }).message ?? error);
      }
      for (const p of (data ?? []) as Array<{ code: string; branding: string | null }>) {
        if (!isBlank(p.branding)) {
          brandByKey.set(`${cid ?? 0}:${p.code}`, p.branding!.trim());
        }
      }
    }
  }

  for (const r of rows) {
    if (!isBlank(r.branding) || !r.item_code) continue;
    const cid = r.company_id ?? fallbackCompanyId;
    const brand = brandByKey.get(`${cid ?? 0}:${r.item_code}`);
    if (brand) r.branding = brand;
  }
}

export async function deriveHeaderBrandingFromLines(
  sb: SupabaseClient,
  rows: Array<LineBrandingRow & { item_group?: string | null }>,
  fallbackCompanyId: number | null,
  listFallback: { companyCode: string | null; brands: readonly string[] } | null,
): Promise<string | null> {
  const codes = Array.from(new Set(
    rows.map((r) => r.item_code).filter((v): v is string => !!v && v.trim() !== ''),
  ));
  if (codes.length === 0) return null;
  const cid = rows.find((r) => r.company_id != null)?.company_id ?? fallbackCompanyId;

  const brandByCode = new Map<string, string>();
  const catByCode = new Map<string, string>();
  for (let i = 0; i < codes.length; i += 300) {
    let q = pgrestIn(sb.from('mfg_products').select('code, branding, category'), 'code', codes.slice(i, i + 300));
    if (cid != null) q = q.eq('company_id', cid);
    const { data, error } = await q;
    if (error) return null;
    for (const p of (data ?? []) as Array<{ code: string; branding: string | null; category: string | null }>) {
      if (!isBlank(p.branding)) brandByCode.set(p.code, p.branding!.trim());
      if (p.category) catByCode.set(p.code, p.category.trim().toUpperCase());
    }
  }

  const isMain = (code: string | null | undefined): boolean => {
    const cat = code ? catByCode.get(code) : undefined;
    return !!cat && (cat.includes('SOFA') || cat.includes('BEDFRAME') || cat.includes('MATTRESS'));
  };
  const rep = rows.find((r) => isMain(r.item_code)) ?? rows[0];
  const brand = rep?.item_code ? brandByCode.get(rep.item_code) : undefined;
  if (brand) return brand;
  if (!listFallback || listFallback.brands.length === 0) return null;

  const productCategory = new Map<string, string>();
  for (const [code, cat] of catByCode) productCategory.set(code, normCategory(cat));
  const first = deriveListFirstItemBranding(
    rows.map((r) => ({ doc_no: '', item_group: r.item_group ?? null, branding: r.branding ?? null, item_code: r.item_code ?? null })),
    productCategory,
    brandByCode,
  ).get('');
  const label = brandingLabel(first?.category ?? null, first?.branding ?? null, listFallback.companyCode);
  return brandForHeader(label, listFallback.brands);
}
