/* SKUs by company (owner, 24 Dec 2026, staff list item 2: "separate The Conts and Dream Crafter, by the company the
   staff is under"). A SKU may belong to The Conts or Dream Crafter (scm.mfg_products.company_side, migration 0534), or
   to both (null, every SKU before this). A person sees their own company's SKUs and the shared ones; people on both
   companies and management see all, the same people who see every project (services/projectBrandScope.ts).
   `branding` is the furniture brand (AKEMI, NESTHOUZ...), not the company, so it is not used for this.
   Read through to_jsonb so a database without migration 0534 reads every SKU as shared: the limit starts once it is
   applied, and nothing fails before. */
import { loadBrandSide, type BrandSide } from '../../services/projectBrandScope';
import type { Db } from '../../services/renovation/load';

export type CompanySide = BrandSide;
export const COMPANY_SIDES: readonly CompanySide[] = ['conts', 'dream_crafter'];

export const parseCompanySide = (v: unknown): CompanySide | null | 'invalid' =>
  v === null || v === '' ? null : v === 'conts' || v === 'dream_crafter' ? v : 'invalid';

type Ctx = { env?: { DB?: unknown }; get: (k: 'houzsUser') => unknown };

/** The company whose SKUs limit this caller, or null when they see every SKU. No database binding: no limit. */
export async function callerCompanySide(c: Ctx): Promise<CompanySide | null> {
  const db = c.env?.DB as Db | undefined;
  if (!db) return null;
  return loadBrandSide(db, c.get('houzsUser') as Parameters<typeof loadBrandSide>[1]);
}

/** Each listed code's company (absent = shared). */
export async function companySidesOf(c: Ctx, companyId: number | null, codes: readonly string[]): Promise<Map<string, CompanySide>> {
  const out = new Map<string, CompanySide>();
  const db = c.env?.DB as Db | undefined;
  if (!db || codes.length === 0) return out;
  const rows = await db.prepare(
    `SELECT p.code, to_jsonb(p)->>'company_side' AS side FROM scm.mfg_products p
      WHERE p.code IN (SELECT jsonb_array_elements_text(?::text::jsonb))${companyId != null ? ' AND p.company_id = ?' : ''}`,
  ).bind(JSON.stringify(codes), ...(companyId != null ? [companyId] : [])).all<{ code: string; side: string | null }>();
  for (const r of rows.results ?? []) if (r.side === 'conts' || r.side === 'dream_crafter') out.set(r.code, r.side);
  return out;
}

/** Marks each product with its company and, for a caller on one company, drops the other company's. */
export async function applyCompanySides<T extends { code?: unknown; companySide?: CompanySide | null }>(c: Ctx, companyId: number | null, products: T[]): Promise<T[]> {
  const sides = await companySidesOf(c, companyId, products.map((p) => String(p.code ?? '')).filter(Boolean));
  const mine = await callerCompanySide(c);
  for (const p of products) p.companySide = sides.get(String(p.code ?? '')) ?? null;
  return mine ? products.filter((p) => !p.companySide || p.companySide === mine) : products;
}

/** Sets one SKU's company. False when the column is not there yet (migration 0534 not applied). */
export async function writeCompanySide(c: Ctx, companyId: number, id: string, side: CompanySide | null): Promise<boolean> {
  const db = c.env?.DB as Db | undefined;
  if (!db) return false;
  try {
    await db.prepare(`UPDATE scm.mfg_products SET company_side = ? WHERE id::text = ? AND company_id = ?`).bind(side, id, companyId).run();
    return true;
  } catch (e) {
    if (/column .*company_side.* does not exist/i.test(String((e as { message?: string } | null)?.message ?? ''))) return false;
    throw e;
  }
}

/** The SKU Master's ?branding= filter: one brand, 'none' for the unbranded, or no filter. */
export const parseBrandingFilter = (v: string | undefined): CompanySide | 'none' | null =>
  v === 'conts' || v === 'dream_crafter' || v === 'none' ? v : null;

/** Sets many SKUs' branding at once; the count changed, or null when the column is not there yet. */
export async function writeCompanySides(c: Ctx, companyId: number, ids: readonly string[], side: CompanySide | null): Promise<number | null> {
  const db = c.env?.DB as Db | undefined;
  if (!db || ids.length === 0) return 0;
  try {
    const r = await db.prepare(
      `UPDATE scm.mfg_products SET company_side = ? WHERE company_id = ? AND id::text IN (SELECT jsonb_array_elements_text(?::text::jsonb))`,
    ).bind(side, companyId, JSON.stringify(ids)).run();
    return Number((r as { meta?: { changes?: number } } | null)?.meta?.changes ?? ids.length);
  } catch (e) {
    if (/column .*company_side.* does not exist/i.test(String((e as { message?: string } | null)?.message ?? ''))) return null;
    throw e;
  }
}
