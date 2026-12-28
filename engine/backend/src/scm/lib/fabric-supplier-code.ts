import type { SupabaseClient } from '@supabase/supabase-js';
import { scopeToCompany, type CompanyScopeCtx } from './companyScope';

const FABRIC_CODE_KEYS = ['fabricCode', 'colorCode', 'colourCode', 'fabricColor'] as const;

type LineWithVariants = Record<string, unknown>;

const trimStr = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

const fabricCodeOf = (v: Record<string, unknown>): string => {
  for (const k of FABRIC_CODE_KEYS) {
    const fc = trimStr(v[k]);
    if (fc) return fc;
  }
  return '';
};

export async function enrichLinesWithFabricSupplierCode(
  sb: SupabaseClient<any, any, any>,
  c: CompanyScopeCtx,
  items: LineWithVariants[],
): Promise<void> {
  const codes = new Set<string>();
  for (const it of items) {
    const v = it.variants;
    if (v && typeof v === 'object') {
      const fc = fabricCodeOf(v as Record<string, unknown>);
      if (fc) codes.add(fc);
    }
  }
  if (codes.size === 0) return;

  const map = new Map<string, string>();
  try {
    const { data } = await scopeToCompany(
      sb.from('fabric_trackings').select('fabric_code, supplier_code').in('fabric_code', [...codes]),
      c,
    );
    for (const r of (data ?? []) as Array<{ fabric_code?: string | null; supplier_code?: string | null }>) {
      const code = trimStr(r.fabric_code);
      const sup = trimStr(r.supplier_code);
      if (code && sup) map.set(code, sup);
    }
  } catch {
    return;
  }
  if (map.size === 0) return;

  for (const it of items) {
    const v = it.variants;
    if (!v || typeof v !== 'object') continue;
    const fc = fabricCodeOf(v as Record<string, unknown>);
    if (!fc) continue;
    const sup = map.get(fc);
    if (sup && sup !== fc) {
      it.variants = { ...(v as Record<string, unknown>), fabricSupplierCode: sup };
    }
  }
}

export async function enrichVariantKeyRowsWithFabricSupplierCode(
  sb: SupabaseClient<any, any, any>,
  c: CompanyScopeCtx,
  rows: Array<Record<string, unknown>>,
  keyField = 'variant_key',
): Promise<void> {
  const fabricOfKey = (key: unknown): string => {
    const k = trimStr(key);
    if (!k) return '';
    for (const part of k.split('|')) {
      if (part.startsWith('fabriccode=')) return part.slice('fabriccode='.length).trim();
    }
    return '';
  };

  const codes = new Set<string>();
  for (const r of rows) {
    const fc = fabricOfKey(r[keyField]);
    if (fc) { codes.add(fc); codes.add(fc.toUpperCase()); }
  }
  if (codes.size === 0) return;

  const map = new Map<string, string>();
  try {
    const { data } = await scopeToCompany(
      sb.from('fabric_trackings').select('fabric_code, supplier_code').in('fabric_code', [...codes]),
      c,
    );
    for (const r of (data ?? []) as Array<{ fabric_code?: string | null; supplier_code?: string | null }>) {
      const code = trimStr(r.fabric_code).toLowerCase();
      const sup = trimStr(r.supplier_code);
      if (code && sup && sup.toLowerCase() !== code) map.set(code, sup);
    }
  } catch {
    return;
  }
  if (map.size === 0) return;

  for (const r of rows) {
    const fc = fabricOfKey(r[keyField]).toLowerCase();
    if (!fc) continue;
    const sup = map.get(fc);
    if (sup) r.fabric_supplier_code = sup;
  }
}
