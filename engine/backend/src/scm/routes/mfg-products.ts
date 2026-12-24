import { Hono, type Context } from 'hono';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { supabaseAuth } from '../middleware/auth';
import { escapeForOr } from '../lib/postgrest-search';
import { paginateAll } from '../lib/paginate-all';
import { findSkuUsage, usageCheckFailedBody } from '../lib/sku-usage';
import { productToBindingPatch, type ProductSeatCost } from '../lib/cost-anchor-sync';
import { autoDeriveEnabled, mergeRetailOntoDerivedSeatGrid } from '../lib/auto-derive-cost';
import { resolveProductCostAnchor, comparableCostSen, type SupplierBindingCost } from '../lib/derive-product-cost-from-suppliers';
import { readMfgProductBindings } from '../lib/supplier-bindings';
import { moduleCodeFromSku, normalizeSofaTier, parseDefaultFreeGifts } from '../shared';
import { canEditSku, canWriteScmConfig, canViewScmProductCost, hasHouzsPerm, SKU_EDIT_KEY } from '../lib/houzs-perms';
import { hasPermission } from '../../services/permissions';
import type { AuthUser } from '../../services/auth';
import { PRODUCT_FINANCE_KEYS, stripProductPriceHistory } from '../lib/finance-keys';
import { scopeToCompany, activeCompanyId,
  requireActiveCompanyId, scopeToCompanyId, NOT_THIS_COMPANY,
  detailMissResponse } from '../lib/companyScope';
import { todayMyt } from '../lib/my-time';
import { resolveSellPriceSenAsOf, resolvePendingSellPriceAfter } from '../lib/product-pricing-history';
import type { Env, Variables } from '../env';
import { categorySwapAllowed } from '../shared/category-swap';
import { PRODUCT_CODE_CASCADE } from '../lib/product-code-rename';
import { moveModelCategory, planModelCategoryMoves, type ImportModelMove } from '../lib/model-category-move';
import { diffSkuImportRow, type SkuImportPlanRow } from '../lib/sku-import-diff';
import { ensureModelForSku, modelCodeForSku } from '../lib/ensure-model-for-sku';
import { MFG_PRODUCT_CATEGORIES, MFG_CATEGORY_LABELS, mfgCategoryLabel, parseMfgCategory } from '../shared/product-categories';
import { categoriesInGroup, isUom, parseSubCategory, parseUom, validateCategoryPair } from '../shared/renovation-catalog';
import {
  deleteMfgProductPhotoHandler, listMfgProductPhotosHandler, patchMfgProductPhotoHandler,
  photoKeysFor, primaryPhotosFor, uploadMfgProductPhotoHandler,
} from './mfg-product-photos';
import { loadCategoryGroups, loadSubCategories, loadUoms } from './renovation-catalog-settings';
import { resolveDefaultParty, type BindingForParty } from '../lib/default-supply-party';

export const mfgProducts = new Hono<{ Bindings: Env; Variables: Variables }>();

mfgProducts.use('*', supabaseAuth);

type AppContext = Context<{ Bindings: Env; Variables: Variables }>;

// mfg_products has NO RLS — this app-layer gate is the only thing stopping a
// junior salesperson from rewriting SKU prices/data via a direct API call (the
// POS productsMode client gate is bypassable). Houzs-flavoured: gate via
// canWriteScmConfig against the REAL caller — satisfied by EITHER the flat
// permission key `scm.config.write` (Owner + IT pass via `*`; any role granted
// the key) OR the caller's POSITION policy canWriteConfig flag (the
// operation/purchasing cohort — Procurement/Purchasing et al. — positionPolicy.ts
// CONFIG_WRITE_POSITIONS). The 2990 staff_role lookup is dead in Houzs (the SCM
// bridge pins every caller to one super_admin row).
// GET stays open — the POS salesperson must read the catalogue to price builds.

async function requireRole(c: AppContext): Promise<{ ok: true } | { ok: false; res: Response }> {
  if (!canWriteScmConfig(c)) {
    return { ok: false, res: c.json({ error: 'forbidden', reason: 'missing_scm_config_write' }, 403) };
  }
  return { ok: true };
}

const PRICE_FIELDS = new Set(['base_price_sen', 'price1_sen', 'cost_price_sen', 'sell_price_sen', 'pwp_price_sen']);

/* ── Cost anchor (migration 0177; sofa one-way 2026-07-20) ─────────────────
   The product→binding leg of R8-at-SKU-level. After a product's COST
   (base_price_sen / price1_sen, or a SOFA seat_height_prices cost slot) is
   written, if a supplier_material_bindings row for this code is the cost anchor
   (is_cost_anchor=true), mirror the product cost onto that binding so the two
   sides stay equal. BEST-EFFORT: the product write already committed, so any
   failure here is swallowed. The mirror targets the binding row directly — it
   does NOT re-enter mfg-products PATCH, so there's no sync loop.

   SOFA: the product record is authoritative (owner "我这用的是产品档"), so this
   ONE-WAY push carries the product's seat_height_prices cost grid onto the
   binding's price_matrix; the reverse leg (bindingToProductPatch) stays skipped
   for sofa so a supplier edit can't overwrite the product.

   MULTI-SUPPLIER: the push targets the single is_cost_anchor binding (the
   owner's designated primary — "我锚定一个 supplier"), same as every other
   category. A sofa bound to a NON-anchor supplier keeps its own binding matrix
   (the PO cost path reads each supplier's own binding). Broadening the push to
   all bindings is an owner decision — see the PR flag. */
async function syncAnchorBindingFromProduct(
  supabase: SupabaseClient,
  itemCode: string,
  product: {
    base_price_sen: number | null;
    price1_sen: number | null;
    seat_height_prices?: ProductSeatCost[] | null;
  },
  companyId: number | null,
): Promise<void> {
  try {
    let bindingQ = supabase
      .from('supplier_material_bindings')
      .select('id, price_matrix')
      .eq('material_kind', 'mfg_product')
      .eq('item_code', itemCode)
      .eq('is_cost_anchor', true);
    if (companyId != null) bindingQ = bindingQ.eq('company_id', companyId);
    const { data: binding } = await bindingQ.maybeSingle();
    if (!binding) return;

    let prodQ = supabase
      .from('mfg_products')
      .select('category')
      .eq('code', itemCode);
    if (companyId != null) prodQ = prodQ.eq('company_id', companyId);
    const { data: prod } = await prodQ.maybeSingle();

    const result = productToBindingPatch(
      {
        base_price_sen: product.base_price_sen,
        price1_sen: product.price1_sen,
        seat_height_prices: product.seat_height_prices ?? null,
      },
      {
        category: (prod as { category: string | null } | null)?.category ?? null,
        price_matrix: (binding as { price_matrix: unknown }).price_matrix,
      },
    );
    if (result.skipped) return;
    if (Object.keys(result.patch).length === 0) return;

    await supabase
      .from('supplier_material_bindings')
      .update({ ...result.patch, updated_at: new Date().toISOString() })
      .eq('id', (binding as { id: string }).id);
  } catch {
    // Best-effort mirror — never surface to the primary product write.
  }
}

export const PICKER_LIMIT_MAX = 200;
export const listMfgProductsHandler = async (c: AppContext) => {
  const category = c.req.query('category');
  const search = c.req.query('search');
  const wantAnchorState = c.req.query('anchorState') === '1';
  const group = c.req.query('group')?.trim().toUpperCase() || null;
  const sub = c.req.query('sub')?.trim().toUpperCase() || null;
  const allStatuses = c.req.query('status') === 'all';
  const wantPhotos = c.req.query('withPhotos') === '1';
  const wantMain = c.req.query('withMain') === '1';
  const limitRaw = Number(c.req.query('limit'));
  const pickLimit = Number.isFinite(limitRaw) && limitRaw > 0 ? Math.min(PICKER_LIMIT_MAX, Math.floor(limitRaw)) : null;
  const offsetRaw = Math.floor(Number(c.req.query('offset')));
  const pickOffset = pickLimit != null && Number.isFinite(offsetRaw) && offsetRaw > 0 ? offsetRaw : 0;
  const wantTotal = pickLimit != null && c.req.query('withTotal') === '1';
  const supabase = c.get('supabase');

  const s = search ? escapeForOr(search) : '';
  /* 防呆 — cost_price_sen IS NOT IN THIS SELECT, AND ITS ABSENCE IS THE GATE.
     There is no canViewScmProductCost strip below because there is nothing to
     strip: unlike GET /:id (select('*'), so it needs one), this select is an
     explicit column allowlist and cost has never been on it (#673 verified the
     same thing: "The LIST endpoint never selected cost_price_sen").

     IF YOU ADD IT — and the obvious ask is "Purchasing wants cost on the SKU
     Master" — add the strip in the SAME edit, or you hand every products reader
     a number the owner ruled is for Purchasing + Finance + Sales Director only
     (2026-07-17). The gate already exists and is one line; copy GET /:id:
         if (!canViewScmProductCost(c)) for (const k of PRODUCT_FINANCE_KEYS) delete p[k];
     Both are already imported at the top of this file.

     NOT a claim that this route is cost-free. seat_height_prices (below) IS a
     per-height COST and does ride this select to every caller — finance-keys.ts
     records why it cannot be stripped blind (the sofa chain resolves a CHARGED
     price through the same field, so a blind strip reprices a build). That one
     needs the owner's ruling, not a strip. */
  const read = (from: number, to: number) => {
    let q = supabase
      .from('mfg_products')
      .select(
        'id, code, name, category, description, base_model, size_code, size_label, base_price_sen, price1_sen, sell_price_sen, pwp_price_sen, ' +
          'unit_m3_milli, status, pos_active, one_shot, source_doc_no, included_addons, sku_code, model_id, ' +
          'branding, barcode, sub_assemblies, pieces, seat_height_prices, default_variants, updated_at, ' +
          'category_group, sub_category, uom, ' +
          'model:product_models(allowed_options)',
        wantTotal ? { count: 'exact' } : undefined,
      )
      .order('code', { ascending: true });
    if (!allStatuses) q = q.eq('status', 'ACTIVE');
    if (category) q = q.in('category', categoriesInGroup(category));
    if (group) q = q.eq('category_group', group);
    if (sub) q = q.eq('sub_category', sub);
    if (s) q = q.or(`code.ilike.%${s}%,name.ilike.%${s}%,description.ilike.%${s}%,barcode.ilike.%${s}%`);
    q = scopeToCompany(q, c);
    return q.range(from, to);
  };
  const { data, error, count } = pickLimit != null
    ? await read(pickOffset, pickOffset + pickLimit)
    : { ...(await paginateAll(read)), count: null };
  if (error) return c.json({ error: 'load_failed', reason: error.message }, 500);
  const more = pickLimit != null && (data ?? []).length > pickLimit;
  const products: Array<Record<string, unknown>> = ((pickLimit != null ? (data ?? []).slice(0, pickLimit) : (data ?? [])) as unknown as Array<Record<string, unknown> & { model?: { allowed_options: unknown } | Array<{ allowed_options: unknown }> | null }>)
    .map(({ model, ...p }) => {
      const m = Array.isArray(model) ? model[0] : model;
      return { ...p, allowed_options: m?.allowed_options ?? null };
    });

  /* B1 — per-row cost-anchor STATE for the SKU Master cost column (teal ok /
     amber suppliers-differ / red gap / service). One BULK binding read over the
     page's codes (readMfgProductBindings chunks + pages the IN-list), grouped in
     memory, classified by the SAME audited rule the drawer uses. STATE only — no
     supplier name and no cost figure (base_price_sen already rides the row; the
     drawer shows the anchor detail on click) — so this is a cheap projection, and
     it runs ONLY when the SKU Master asks (wantAnchorState). A binding-read error
     degrades to no marker rather than failing the catalogue every picker needs. */
  if (wantAnchorState && products.length > 0) {
    const codes = products.map((p) => String(p.code));
    const { data: bindings, error: bErr } = await readMfgProductBindings<{
      item_code: string; supplier_id: string; is_main_supplier: boolean | null;
      unit_price_sen: number | null; price_matrix: unknown;
    }>(supabase, {
      codes,
      companyId: activeCompanyId(c),
      select: 'item_code, supplier_id, is_main_supplier, unit_price_sen, price_matrix',
    });
    if (!bErr) {
      const byCode = new Map<string, SupplierBindingCost[]>();
      for (const b of bindings) {
        const arr = byCode.get(b.item_code) ?? [];
        arr.push({ supplier_id: b.supplier_id, is_main_supplier: b.is_main_supplier, unit_price_sen: b.unit_price_sen, price_matrix: b.price_matrix });
        byCode.set(b.item_code, arr);
      }
      for (const p of products) {
        p.costAnchorState = resolveProductCostAnchor(
          (p.category as string | null) ?? null,
          byCode.get(String(p.code)) ?? [],
        ).state;
      }
    }
  }
  if (wantPhotos && products.length > 0) {
    const photos = await primaryPhotosFor(supabase, products.map((p) => String(p.id)), Number(activeCompanyId(c)));
    if (photos.ok) {
      for (const p of products) {
        const ph = photos.byProduct.get(String(p.id));
        p.primaryPhotoUrl = ph?.url ?? null;
        p.primaryThumbUrl = ph?.thumbUrl ?? null;
        p.photoCount = ph?.count ?? 0;
      }
    }
  }
  if (wantMain && products.length > 0) {
    const { data: bindings, error: bErr } = await readMfgProductBindings<BindingForParty & { item_code: string; supplier_sku: string | null }>(supabase, {
      codes: products.map((p) => String(p.code)),
      companyId: activeCompanyId(c),
      select: 'id, item_code, supplier_id, is_main_supplier, unit_price_sen, supplier_sku',
    });
    if (!bErr) {
      const byCode = new Map<string, Array<BindingForParty & { supplier_sku: string | null }>>();
      for (const b of bindings) byCode.set(b.item_code, [...(byCode.get(b.item_code) ?? []), b]);
      const supplierIds = [...new Set(bindings.map((b) => b.supplier_id))];
      const names = new Map<string, string>();
      if (supplierIds.length > 0) {
        const { data: sups } = await scopeToCompany(supabase.from('suppliers').select('id, name').in('id', supplierIds), c);
        for (const s2 of (sups ?? []) as Array<{ id: string; name: string }>) names.set(s2.id, s2.name);
      }
      const seeCost = canViewScmProductCost(c);
      for (const p of products) {
        const list = byCode.get(String(p.code)) ?? [];
        const party = resolveDefaultParty(list);
        p.supplierCount = list.length;
        p.supplierSkus = [...new Set(list.map((b) => b.supplier_sku).filter(Boolean))];
        p.mainSupplierId = party?.supplierId ?? null;
        p.mainSupplierName = party ? (names.get(party.supplierId) ?? null) : null;
        if (seeCost) p.mainCostSen = party?.unitPriceSen ?? null;
      }
    }
  }
  c.header('cache-control', allStatuses ? 'no-store' : 'private, max-age=60');
  /* Multi-company (fix/so-product-company-scope): the 60s PRIVATE cache is keyed
     by URL only, but the ACTIVE company travels in the X-Company-Id REQUEST header
     (authed-fetch.ts stamps it from the top-bar switcher). WITHOUT Vary, the
     browser reuses the PREVIOUS company's cached catalogue for up to a minute
     after a switch — TopNavbar does window.location.reload(), but a reload does
     NOT bypass a still-fresh fetch response. That is the owner-reported "the SO
     product picker shows the other company's products, both directions" leak: the
     query IS company-scoped (scopeToCompany above), the CACHED RESPONSE is the
     stale one. Vary partitions the private cache per active company so a switch
     misses and refetches the correct list. See BUG-HISTORY.md 2026-07-19. */
  c.header('vary', 'X-Company-Id');
  return c.json(pickLimit != null ? { products, more, ...(wantTotal ? { total: count ?? products.length } : {}) } : { products });
};
mfgProducts.get('/', listMfgProductsHandler);

mfgProducts.get('/bound-codes', async (c) => {
  const supabase = c.get('supabase');
  const { data, error } = await paginateAll((from, to) =>
    supabase
      .from('supplier_material_bindings')
      .select('item_code')
      .eq('material_kind', 'mfg_product')
      .eq('company_id', activeCompanyId(c))
      .order('item_code')
      .range(from, to),
  );
  if (error) return c.json({ error: 'load_failed', reason: error.message }, 500);
  const codes = [
    ...new Set(
      ((data ?? []) as Array<{ item_code: string | null }>)
        .map((r) => r.item_code)
        .filter((code): code is string => Boolean(code)),
    ),
  ];
  c.header('vary', 'X-Company-Id');
  return c.json({ codes });
});

export { MFG_PRODUCT_CATEGORIES };
const VALID_CATEGORIES = new Set<string>(MFG_PRODUCT_CATEGORIES);
const SKU_CREATE_KEY = 'scm.products.create_sku';
const SKU_CREATE_PATH = /\/mfg-products\/?$/;
const SKU_PRICE_FIELDS = ['basePriceSen', 'price1Sen', 'costPriceSen'] as const;

export const skuCreateBypass = (c: AppContext): boolean => {
  const caller = c.get('user') as unknown as Partial<AuthUser> | undefined;
  const granted = caller?.permissions_set ?? caller?.permissions ?? [];
  return c.req.method.toUpperCase() === 'POST' && SKU_CREATE_PATH.test(c.req.path) && hasPermission(granted, SKU_CREATE_KEY);
};

const SKU_EDIT_ROUTES: ReadonlyArray<readonly [string, RegExp]> = [
  ['PATCH', /\/mfg-products\/[^/]+\/?$/],
  ['POST', /\/mfg-products\/batch-import\/?$/],
  ['POST', /\/mfg-products\/[^/]+\/photos\/?$/],
  ['PATCH', /\/mfg-products\/[^/]+\/photos\/[^/]+\/?$/],
  ['DELETE', /\/mfg-products\/[^/]+\/photos\/[^/]+\/?$/],
];
const SKU_IMPORT_PRICE_FIELDS = ['base_price_sen', 'price1_sen', 'seat_height_prices', 'seatHeightPrices'] as const;
const SKU_PRICE_REFUSAL = { error: 'forbidden', reason: 'sku_price_needs_scm_config_write' } as const;

export const skuEditBypass = (c: AppContext): boolean => {
  const caller = c.get('user') as unknown as Partial<AuthUser> | undefined;
  const granted = caller?.permissions_set ?? caller?.permissions ?? [];
  const method = c.req.method.toUpperCase();
  return SKU_EDIT_ROUTES.some(([routeMethod, routePath]) => routeMethod === method && routePath.test(c.req.path)) && hasPermission(granted, SKU_EDIT_KEY);
};

export const skuWriteBypass = (c: AppContext): boolean => skuCreateBypass(c) || skuEditBypass(c);

export const createMfgProductHandler = async (c: AppContext) => {
  const isConfigWriter = canWriteScmConfig(c);
  if (!isConfigWriter && !hasHouzsPerm(c, SKU_CREATE_KEY)) {
    return c.json({ error: 'forbidden', reason: 'missing_scm_config_write' }, 403);
  }
  let body: Record<string, unknown>;
  try { body = (await c.req.json()) as Record<string, unknown>; } catch {
    return c.json({ error: 'invalid_json' }, 400);
  }
  if (!isConfigWriter && SKU_PRICE_FIELDS.some((field) => body[field] != null)) {
    return c.json({ error: 'forbidden', reason: 'sku_price_needs_scm_config_write' }, 403);
  }

  const code = String(body.code ?? '').trim();
  const name = String(body.name ?? '').trim();
  const category = String(body.category ?? '').trim();
  if (!code)  return c.json({ error: 'code_required' }, 400);
  if (!name)  return c.json({ error: 'name_required' }, 400);
  let liveGroups: string[] = [];
  if (!VALID_CATEGORIES.has(category)) {
    try { liveGroups = (await loadCategoryGroups(c.get('supabase'))).map((g) => g.code); } catch (e) { return c.json({ error: 'load_failed', reason: (e as Error).message }, 500); }
    if (!liveGroups.includes(category)) return c.json({ error: 'invalid_category', allowed: [...VALID_CATEGORIES, ...liveGroups] }, 400);
  }
  const subCategory = typeof body.subCategory === 'string' && body.subCategory.trim() ? body.subCategory.trim().toUpperCase() : null;
  const pair = subCategory ? validateCategoryPair(category, subCategory, (await loadSubCategories(c.get('supabase'))).filter((s) => s.active !== false), liveGroups) : validateCategoryPair(category, null, undefined, liveGroups);
  if (!pair.ok) return c.json({ error: pair.error }, 400);
  const uom = typeof body.uom === 'string' && body.uom.trim() ? body.uom.trim().toUpperCase() : null;
  if (uom) {
    let uoms: Awaited<ReturnType<typeof loadUoms>>;
    try { uoms = await loadUoms(c.get('supabase')); } catch (e) { return c.json({ error: 'load_failed', reason: (e as Error).message }, 500); }
    if (!isUom(uom, uoms.filter((u) => u.active !== false))) return c.json({ error: 'invalid_uom' }, 400);
  }

  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);

  const supabase = c.get('supabase');
  const rand = (typeof crypto !== 'undefined' && crypto.randomUUID)
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  const id = `mfg-${rand.replace(/-/g, '').slice(0, 12)}`;

  const row: Record<string, unknown> = {
    id,
    code,
    name,
    category,
    status: 'ACTIVE',
    description: (body.description as string) ?? null,
    base_model: (body.baseModel as string) ?? null,
    size_code: (body.sizeCode as string) ?? null,
    size_label: (body.sizeLabel as string) ?? null,
    base_price_sen: body.basePriceSen == null ? null : Number(body.basePriceSen),
    price1_sen: body.price1Sen == null ? null : Number(body.price1Sen),
    cost_price_sen: body.costPriceSen == null ? 0 : Number(body.costPriceSen),
    unit_m3_milli: body.unitM3Milli == null ? 0 : Number(body.unitM3Milli),
    branding: (body.branding as string) ?? null,
    barcode: typeof body.barcode === 'string' && body.barcode.trim() ? body.barcode.trim() : null,
  };
  if (subCategory) row.sub_category = subCategory;
  if (uom) row.uom = uom;

  const ensured = await ensureModelForSku(supabase, {
    companyId: co.companyId,
    code,
    name,
    category,
    baseModel: (body.baseModel as string) ?? null,
  });
  if (!ensured.ok) return c.json({ error: 'model_ensure_failed', reason: ensured.reason }, 500);
  row.model_id = ensured.modelId;

  const { data, error } = await supabase.from('mfg_products').insert({ ...row, company_id: co.companyId }).select('id, code').single();
  if (error) {
    if (error.code === '23505') return c.json({ error: 'duplicate_code', reason: error.message }, 409);
    /* DEAD BRANCH -- here and at EVERY other 42501 site in this file. 42501 is
       Postgres permission-denied, i.e. RLS, and RLS cannot fire on this path: mig
       0061 enabled RLS on every scm table with NO policies, and the SCM client is
       the SERVICE-ROLE client (scm/middleware/auth.ts:93 -> db/supabase.ts
       getSupabaseService), which bypasses RLS by design. No scm function RAISEs
       42501 either -- the live tree's only ERRCODE is 22023. Do NOT read this as a
       permission check and do NOT treat it as scoping: the only boundary is this
       route's own predicate. (docs/audit-2026-08-13-ledger.md K1) */
    if (error.code === '42501') return c.json({ error: 'forbidden', reason: error.message }, 403);
    return c.json({ error: 'insert_failed', reason: error.message }, 500);
  }
  return c.json({ ...(data as Record<string, unknown>), status: row.status }, 201);
};
mfgProducts.post('/', createMfgProductHandler);

export const batchImportMfgProductsHandler = async (c: AppContext) => {
  const isConfigWriter = canWriteScmConfig(c);
  if (!canEditSku(c)) return c.json({ error: 'forbidden', reason: 'missing_scm_config_write' }, 403);
  let body: { rows?: Array<Record<string, unknown>>; dryRun?: boolean };
  try { body = (await c.req.json()) as typeof body; } catch { return c.json({ error: 'invalid_json' }, 400); }
  const list = body.rows ?? [];
  const dryRun = body.dryRun === true;
  if (list.length === 0) return c.json({ error: 'rows_required' }, 400);
  if (list.length > 500) return c.json({ error: 'too_many', message: 'Max 500 rows per import' }, 400);
  const hasPriceCell = (row: Record<string, unknown>): boolean => SKU_IMPORT_PRICE_FIELDS.some((field) => row[field] != null && row[field] !== '');
  if (!isConfigWriter && list.some(hasPriceCell)) return c.json(SKU_PRICE_REFUSAL, 403);

  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  const supabase = c.get('supabase');
  let upserted = 0;
  let created = 0;
  let unchanged = 0;
  const planRows: SkuImportPlanRow[] = [];
  const plannedByCode = new Map<string, Record<string, unknown>>();
  const failures: Array<{ code: string; reason: string }> = [];

  let liveCategories: Awaited<ReturnType<typeof loadCategoryGroups>> = [];
  if (list.some((r) => String(r.category ?? '').trim() && !parseMfgCategory(String(r.category)))) {
    try { liveCategories = await loadCategoryGroups(supabase); } catch (e) { return c.json({ error: 'load_failed', reason: (e as Error).message }, 500); }
  }
  const plan = await planModelCategoryMoves(supabase, co.companyId, list, liveCategories);
  if (!plan.ok) return c.json({ error: 'load_failed', reason: plan.reason }, 500);
  let subList: Awaited<ReturnType<typeof loadSubCategories>>;
  try { subList = await loadSubCategories(supabase); } catch (e) { return c.json({ error: 'load_failed', reason: (e as Error).message }, 500); }
  let uomList: Awaited<ReturnType<typeof loadUoms>>;
  try { uomList = await loadUoms(supabase); } catch (e) { return c.json({ error: 'load_failed', reason: (e as Error).message }, 500); }
  const modelsMoved: ImportModelMove[] = [];
  const moveFailed = new Map<string, string>();
  const modelIdCache = new Map<string, string>();

  // Data-loss-safe upsert (Wei Siang). Only fields PRESENT and non-empty in
  // the body row are written. On an ON CONFLICT update that means a column the
  // operator left blank in the CSV is NOT touched — so re-importing an edited
  // export can never zero a price or wipe a description. On a fresh INSERT,
  // the omitted columns fall back to their DB defaults.
  const hasVal = (v: unknown): boolean => v != null && v !== '';
  for (const r of list) {
    const code = String(r.code ?? '').trim();
    const name = String(r.name ?? '').trim();
    const categoryCell = String(r.category ?? '').trim();
    const category = parseMfgCategory(categoryCell, liveCategories);
    if (!code) {
      failures.push({ code, reason: 'missing code' });
      continue;
    }
    const { data: stored } = await supabase.from('mfg_products')
      .select('id, name, description, base_model, size_label, branding, base_price_sen, price1_sen, unit_m3_milli, seat_height_prices, category, sub_category, uom, status').eq('code', code).eq('company_id', activeCompanyId(c)).maybeSingle();
    const existing = (dryRun ? plannedByCode.get(code) : undefined) ?? stored;

    if (categoryCell && !category) {
      failures.push({
        code,
        reason: `category "${categoryCell}" is not a category — use one of: ${[...MFG_PRODUCT_CATEGORIES.map((c) => MFG_CATEGORY_LABELS[c] as string), ...liveCategories.filter((g) => !VALID_CATEGORIES.has(g.code)).map((g) => g.label)].join(', ')}.`,
      });
      continue;
    }
    const conflict = category ? plan.conflicts.get(code) : undefined;
    if (conflict) {
      failures.push({ code, reason: conflict });
      continue;
    }
    if (!existing && (!name || !category)) {
      failures.push({
        code,
        reason: `${code} is not in the system, so this row would CREATE it — a new SKU needs a name and a valid category (${[...VALID_CATEGORIES].join(', ')}).`,
      });
      continue;
    }

    const subCell = String(r.sub_category ?? r.subCategory ?? '').trim();
    const uomCell = String(r.uom ?? '').trim();
    const prev = existing as { category?: string; sub_category?: string | null; uom?: string | null; status?: string } | null;
    const subHidden = parseSubCategory(subCell, subList);
    const sub = parseSubCategory(subCell, subList.filter((s) => s.active !== false))
      ?? (subHidden && subHidden === prev?.sub_category ? subHidden : null);
    if (subCell && !sub) {
      failures.push({ code, reason: `"${subCell}" is not a sub-category.` });
      continue;
    }
    const activeUoms = uomList.filter((u) => u.active !== false);
    const uomHidden = parseUom(uomCell, uomList);
    const uom = parseUom(uomCell, activeUoms) ?? (uomHidden && uomHidden === prev?.uom ? uomHidden : null);
    if (uomCell && !uom) {
      failures.push({ code, reason: `"${uomCell}" is not a unit — use ${activeUoms.map((u) => (u.printLabel === u.code ? u.code : `${u.code} (${u.printLabel})`)).join(', ')}.` });
      continue;
    }
    const statusCell = String(r.status ?? '').trim().toUpperCase();
    if (statusCell && statusCell !== 'ACTIVE' && statusCell !== 'INACTIVE') {
      failures.push({ code, reason: `status "${String(r.status).trim()}" is not a status — use Active or Inactive.` });
      continue;
    }
    const finalCategory = String(category ?? prev?.category ?? '');
    const categoryChanged = !!category && category !== prev?.category;
    const finalSub = sub ?? (categoryChanged ? null : (prev?.sub_category ?? null));
    if (sub || category) {
      const pair = validateCategoryPair(finalCategory, finalSub, subList, liveCategories.map((g) => g.code));
      if (!pair.ok) {
        failures.push({
          code,
          reason: pair.error === 'sub_category_required'
            ? `${mfgCategoryLabel(finalCategory)} SKUs need a sub-category (the "sub category" column).`
            : pair.error === 'sub_category_mismatch'
              ? `sub-category "${subCell || finalSub}" does not belong to ${mfgCategoryLabel(finalCategory)}.`
              : `category "${finalCategory}" is not a category.`,
        });
        continue;
      }
    }
    const row: Record<string, unknown> = { code };
    if (name) row.name = name;
    if (category) row.category = category;
    if (sub) row.sub_category = sub;
    else if (categoryChanged) row.sub_category = null;
    if (uom) row.uom = uom;

    if (statusCell)            row.status = statusCell;
    if (hasVal(r.description)) row.description = String(r.description);
    if (hasVal(r.base_model))  row.base_model = String(r.base_model);
    if (hasVal(r.size_label))  row.size_label = String(r.size_label);
    if (hasVal(r.branding))    row.branding = String(r.branding);

    if (hasVal(r.base_price_sen)) row.base_price_sen = Number(r.base_price_sen);
    if (hasVal(r.price1_sen))     row.price1_sen = Number(r.price1_sen);
    if (hasVal(r.unit_m3_milli))  row.unit_m3_milli = Number(r.unit_m3_milli);

    type SeatEntry = { height: string; priceSen: number; tier?: string };
    const seatRaw = (r.seatHeightPrices ?? r.seat_height_prices) as unknown;
    const rawSeat = (Array.isArray(seatRaw) ? seatRaw : []) as SeatEntry[];
    // Recognise + canonicalise each price's tier (P2 / "Price 2" / 2 → PRICE_2).
    // Missing tier = legacy → PRICE_2; an UNrecognisable one rejects the whole
    // row so a mislabelled price can never land in the wrong tier.
    let badTier: string | null = null;
    const incomingSeat: SeatEntry[] = [];
    for (const e of rawSeat) {
      const t = (e.tier == null || e.tier === '') ? 'PRICE_2' : normalizeSofaTier(e.tier);
      if (!t) { badTier = String(e.tier); break; }
      incomingSeat.push({ ...e, tier: t });
    }
    if (badTier !== null) {
      failures.push({ code, reason: `price tier "${badTier}" not recognized — use P1, P2, or P3` });
      continue;
    }
    const tierOf = (e: SeatEntry) => e.tier ?? 'PRICE_2';

    if (existing) {
      // Merge sofa prices BY TIER: the export ships one tier at a time, so an
      // import must only replace the tiers it carries and leave the other tiers
      // (P1/P2/P3) on the SKU untouched — never wipe them.
      if (incomingSeat.length > 0) {
        const incomingTiers = new Set(incomingSeat.map(tierOf));
        const existingSeat = (Array.isArray((existing as { seat_height_prices?: unknown }).seat_height_prices)
          ? (existing as { seat_height_prices: SeatEntry[] }).seat_height_prices
          : []);
        const kept = existingSeat.filter((e) => !incomingTiers.has(tierOf(e)));
        /* …and merge the RETAIL dimension back onto the tiers it DOES carry.
           SeatEntry has no `sellingPriceSen` and the import sheet has no column
           for one — retail is 2990's POS SKU Master's alone — so replacing a
           tier outright deletes every retail price in it. PRICE_1 is exactly
           where that money lives. Same rule as the PATCH merge below and as the
           company-2 trigger (migration 20260920T1300). */
        row.seat_height_prices = mergeRetailOntoDerivedSeatGrid(existingSeat, [...kept, ...incomingSeat]);
      }
    } else if (incomingSeat.length > 0) {
      row.seat_height_prices = incomingSeat;
    }
    const verdict = diffSkuImportRow(existing as Record<string, unknown> | null, row);
    if (dryRun) {
      plannedByCode.set(code, { ...((existing as Record<string, unknown> | null) ?? { id: '(planned)' }), ...row });
      planRows.push({
        code,
        name: name || ((existing as { name?: string } | null)?.name ?? null),
        status: verdict.status,
        changes: verdict.changes,
      });
      continue;
    }
    if (existing && verdict.status === 'unchanged' && !(category && plan.moves.has(code))) {
      unchanged += 1;
      continue;
    }

    const move = existing && category ? plan.moves.get(code) : undefined;
    if (move) {
      let moveError = moveFailed.get(move.modelId);
      if (moveError === undefined && !modelsMoved.some((m) => m.modelId === move.modelId)) {
        const moved = await moveModelCategory(supabase, co.companyId, move.modelId, move.to, sub);
        if (moved.ok) {
          modelsMoved.push({ ...move, skuCount: moved.skuCodes.length });
        } else {
          moveError = `model ${move.modelCode} could not be moved to ${mfgCategoryLabel(move.to)} (${moved.reason}), so this row was not saved.`;
          moveFailed.set(move.modelId, moveError);
        }
      }
      if (moveError !== undefined) {
        failures.push({ code, reason: moveError });
        continue;
      }
    }
    let error;
    if (existing) {
      ({ error } = await supabase.from('mfg_products').update(row).eq('code', code).eq('company_id', activeCompanyId(c)));
    } else {
      const skuCategory = String(row.category);
      const skuBaseModel = typeof row.base_model === 'string' ? row.base_model : null;
      const cacheKey = `${skuCategory}|${modelCodeForSku(skuBaseModel, code)}`;
      let modelId = modelIdCache.get(cacheKey);
      if (modelId === undefined) {
        const ensured = await ensureModelForSku(supabase, {
          companyId: co.companyId,
          code,
          name,
          category: skuCategory,
          baseModel: skuBaseModel,
        });
        if (!ensured.ok) {
          failures.push({ code, reason: ensured.reason });
          continue;
        }
        modelId = ensured.modelId;
        modelIdCache.set(cacheKey, modelId);
      }
      row.model_id = modelId;
      const rand = (typeof crypto !== 'undefined' && crypto.randomUUID)
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
      const id = `mfg-${rand.replace(/-/g, '').slice(0, 12)}`;
      ({ error } = await supabase.from('mfg_products').insert({ ...row, id, company_id: activeCompanyId(c) }));
    }
    if (error) {
      failures.push({ code, reason: error.message });
    } else {
      upserted += 1;
      if (!existing) created += 1;
    }
  }

  if (dryRun) {
    const counts = { new: 0, changed: 0, unchanged: 0 };
    for (const p of planRows) counts[p.status] += 1;
    const modelsToMove = [...new Map(planRows.flatMap((p) => {
      const m = plan.moves.get(p.code);
      return m ? [[m.modelId, m] as const] : [];
    })).values()];
    return c.json({ dryRun: true, counts, plan: planRows, failed: failures.length, failures: failures.slice(0, 50), modelsToMove });
  }
  return c.json({ upserted, created, unchanged, failed: failures.length, failures: failures.slice(0, 50), modelsMoved });
};
mfgProducts.post('/batch-import', batchImportMfgProductsHandler);

export const deleteMfgProductHandler = async (c: any) => {
  const gate = await requireRole(c);
  if (!gate.ok) return gate.res;
  const id    = c.req.param('id');
  const force = c.req.query('force') === 'true';
  const supabase = c.get('supabase');
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);

  const { data: row, error: loadErr } = await scopeToCompanyId(supabase
    .from('mfg_products')
    .select('code')
    .eq('id', id), co.companyId)
    .maybeSingle();
  if (loadErr) return c.json({ error: 'load_failed', reason: loadErr.message }, 500);
  if (!row)    return c.json(NOT_THIS_COMPANY, 404);
  const code = row.code;

  const used = await findSkuUsage(supabase, code);
  /* A probe that could not run is NOT "unused". Refusing here costs a retry;
     proceeding costs the stock-movement history this guard exists to protect
     (and on ?force=true, the movements and supplier bindings are deleted too). */
  if (!used.ok) return c.json(usageCheckFailedBody('SKU', used.reason), 409);
  if (used.usage) {
    return c.json({
      error: 'sku_in_use',
      reason: `“${code}” is used in ${used.usage.where}${used.usage.doc ? ` (${used.usage.doc})` : ''} and can’t be deleted.`,
    }, 409);
  }

  if (force) {
    // Multi-company: product code/item_code is shared across companies
    // (UNIQUE(company_id, code)), so cleaning side tables by code ALONE would
    // wipe the OTHER company's rows for the same code. Scope every code-keyed
    // delete to the active company (resolved strictly above).
    const cid = co.companyId;
    const cleanup: Array<{ table: string; column: string; value: string; scoped: boolean }> = [
      { table: 'inventory_stock_lots',         column: 'item_code',  value: code, scoped: false },
      { table: 'inventory_movements',          column: 'item_code',  value: code, scoped: true  },
      { table: 'supplier_material_bindings',   column: 'item_code', value: code, scoped: true  },
    ];
    for (const c2 of cleanup) {
      let delQ = supabase.from(c2.table).delete().eq(c2.column, c2.value);
      if (c2.scoped) delQ = delQ.eq('company_id', cid);
      const { error: delErr } = await delQ;
      if (delErr && delErr.code === '42501') {
        return c.json({ error: 'forbidden', reason: `${c2.table}: ${delErr.message}` }, 403);
      }
    }
  }

  const photoKeys = await photoKeysFor(supabase, id, co.companyId);
  const { error } = await scopeToCompanyId(supabase.from('mfg_products').delete().eq('id', id), co.companyId);
  if (!error && photoKeys.length > 0 && c.env?.SO_ITEM_PHOTOS) {
    for (const k of photoKeys) await c.env.SO_ITEM_PHOTOS.delete(k).catch(() => {});
  }
  if (error) {
    if (error.code === '42501') return c.json({ error: 'forbidden', reason: error.message }, 403);
    if (error.code === '23503') {
      return c.json({
        error:      'product_in_use',
        reason:     'Product is referenced by an order / PO / GRN line; remove those first or use force delete.',
        constraint: (error as { details?: string }).details ?? null,
        message:    error.message,
      }, 409);
    }
    return c.json({ error: 'delete_failed', reason: error.message }, 500);
  }
  return c.body(null, 204);
};
mfgProducts.delete('/:id', deleteMfgProductHandler);

mfgProducts.get('/:id/photos', listMfgProductPhotosHandler);
mfgProducts.post('/:id/photos', uploadMfgProductPhotoHandler);
mfgProducts.patch('/:id/photos/:photoId', patchMfgProductPhotoHandler);
mfgProducts.delete('/:id/photos/:photoId', deleteMfgProductPhotoHandler);

mfgProducts.get('/:id', async (c) => {
  const id = c.req.param('id');
  const supabase = c.get('supabase');

  const { data, error } = await scopeToCompany(
    supabase
      .from('mfg_products')
      .select('*')
      .eq('id', id),
    c,
  )
    .maybeSingle();

  if (error) return c.json({ error: 'load_failed', reason: error.message }, 500);
  if (!data) {
    return c.json(await detailMissResponse(c, supabase.from('mfg_products').select('company_id').eq('id', id), 'product'), 404);
  }

  /* select('*') hands back every column this table grows, so the cost strip
     is what stands between a new cost column and every products reader —
     PRODUCT_FINANCE_KEYS is the ONE place to name it. #669 closed the screen and
     said the wire was still open; this is the wire.

     canViewScmProductCost, NOT canViewScmFinance: this key is a SKU cost, and
     the owner's cost cohort includes Purchasing (2026-07-17). The director gate
     that stood here stripped it from Purchasing — the one function the ruling
     was about — while the FE (#699) told him he could see it. */
  const product = data as Record<string, unknown>;
  if (!canViewScmProductCost(c)) {
    for (const k of PRODUCT_FINANCE_KEYS) delete product[k];
  }

  const { data: cfg } = await supabase
    .from('product_dept_configs')
    .select('*')
    .eq('item_code', data.code)
    .eq('company_id', activeCompanyId(c))
    .maybeSingle();

  return c.json({ product, deptConfig: cfg ?? null });
});

export const patchMfgProductHandler = async (c: AppContext) => {
  const isConfigWriter = canWriteScmConfig(c);
  if (!canEditSku(c)) return c.json({ error: 'forbidden', reason: 'missing_scm_config_write' }, 403);
  const id = c.req.param('id');
  let body: {
    basePriceSen?: number | null;
    price1Sen?: number | null;
    costPriceSen?: number | null;
    sellPriceSen?: number | null;
    pwpPriceSen?: number | null;
    notes?: string;
    defaultVariants?: unknown;
    subAssemblies?: unknown;
    pieces?: unknown;
    seatHeightPrices?: Array<{ height: string; priceSen: number; tier?: 'PRICE_1' | 'PRICE_2' | 'PRICE_3'; sellingPriceSen?: number }>;
    branding?: string | null;
    status?: 'ACTIVE' | 'INACTIVE';
    posActive?: boolean;
    includedAddons?: Array<{ addonId: string; qty: number }>;
    defaultFreeGifts?: Array<{ giftProductId: string; qty: number; campaignName?: string | null }>;
    code?: string;
    name?: string;
    barcode?: string | null;
    category?: string;
    subCategory?: string | null;
    uom?: string;
  };
  try {
    body = (await c.req.json()) as typeof body;
  } catch {
    return c.json({ error: 'invalid_json' }, 400);
  }

  const supabase = c.get('supabase');
  const user = c.get('user');
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);

  const { data: current, error: loadErr } = await scopeToCompanyId(supabase
    .from('mfg_products')
    .select('code, category, sub_category, uom, status, model_id, base_price_sen, price1_sen, cost_price_sen, sell_price_sen, pwp_price_sen, default_variants, seat_height_prices')
    .eq('id', id), co.companyId)
    .maybeSingle();
  if (loadErr) return c.json({ error: 'load_failed', reason: loadErr.message }, 500);
  if (!current) return c.json(NOT_THIS_COMPANY, 404);

  const updates: Record<string, unknown> = { updated_at: new Date().toISOString() };
  const priceChanges: Array<{ field: string; oldValueSen: number | null; newValueSen: number | null }> = [];

  if (body.basePriceSen !== undefined && body.basePriceSen !== current.base_price_sen) {
    updates.base_price_sen = body.basePriceSen;
    priceChanges.push({ field: 'base_price_sen', oldValueSen: current.base_price_sen, newValueSen: body.basePriceSen });
  }
  if (body.price1Sen !== undefined && body.price1Sen !== current.price1_sen) {
    updates.price1_sen = body.price1Sen;
    priceChanges.push({ field: 'price1_sen', oldValueSen: current.price1_sen, newValueSen: body.price1Sen });
  }
  if (body.sellPriceSen !== undefined && body.sellPriceSen !== current.sell_price_sen) {
    updates.sell_price_sen = body.sellPriceSen;
    priceChanges.push({ field: 'sell_price_sen', oldValueSen: current.sell_price_sen, newValueSen: body.sellPriceSen });
  }
  if (body.pwpPriceSen !== undefined && body.pwpPriceSen !== current.pwp_price_sen) {
    updates.pwp_price_sen = body.pwpPriceSen;
    priceChanges.push({ field: 'pwp_price_sen', oldValueSen: current.pwp_price_sen, newValueSen: body.pwpPriceSen });
  }
  if (body.costPriceSen !== undefined && body.costPriceSen !== current.cost_price_sen) {
    updates.cost_price_sen = body.costPriceSen;
    priceChanges.push({ field: 'cost_price_sen', oldValueSen: current.cost_price_sen, newValueSen: body.costPriceSen });
  }
  if (body.defaultVariants !== undefined) {
    updates.default_variants = body.defaultVariants;
  }
  if (body.subAssemblies !== undefined) {
    updates.sub_assemblies = body.subAssemblies;
  }
  if (body.pieces !== undefined) {
    updates.pieces = body.pieces;
  }
  if (body.branding !== undefined) {
    const trimmed = typeof body.branding === 'string' ? body.branding.trim() : null;
    updates.branding = trimmed ? trimmed : null;
  }
  if (body.barcode !== undefined) {
    const trimmed = typeof body.barcode === 'string' ? body.barcode.trim() : null;
    updates.barcode = trimmed ? trimmed : null;
  }
  let liveGroups: string[] = [];
  if (body.category !== undefined && String(body.category).toUpperCase() !== String(current.category ?? '').toUpperCase()) {
    if (!VALID_CATEGORIES.has(String(body.category).toUpperCase())) {
      try { liveGroups = (await loadCategoryGroups(supabase)).map((g) => g.code); } catch (e) { return c.json({ error: 'load_failed', reason: (e as Error).message }, 500); }
    }
    if (current.model_id) {
      return c.json({ error: 'category_on_model', reason: 'This SKU belongs to a model — change the category on the model, and its SKUs move with it.' }, 409);
    }
    if (!categorySwapAllowed(current.category, body.category, liveGroups)) {
      return c.json({ error: 'category_change_not_allowed', reason: `"${String(body.category)}" is not a product category.` }, 409);
    }
    updates.category = String(body.category).toUpperCase();
  }
  if (body.status === 'ACTIVE' || body.status === 'INACTIVE') {
    updates.status = body.status;
  }
  {
    const categoryChanged = typeof updates.category === 'string';
    const finalCategory = String(updates.category ?? current.category ?? '');
    if (body.subCategory !== undefined) {
      const sub = typeof body.subCategory === 'string' && body.subCategory.trim() ? body.subCategory.trim().toUpperCase() : null;
      updates.sub_category = sub;
    } else if (categoryChanged) {
      updates.sub_category = null;
    }
    if (body.subCategory !== undefined || categoryChanged) {
      const finalSub = (updates.sub_category as string | null | undefined) ?? null;
      const pair = finalSub ? validateCategoryPair(finalCategory, finalSub, await loadSubCategories(supabase), liveGroups) : validateCategoryPair(finalCategory, null, undefined, liveGroups);
      if (!pair.ok) return c.json({ error: pair.error }, 400);
    }
    if (body.uom !== undefined) {
      const uom = typeof body.uom === 'string' ? body.uom.trim().toUpperCase() : '';
      const pickable = (await loadUoms(supabase)).filter((u) => u.active !== false || u.code === current.uom);
      if (!isUom(uom, pickable)) return c.json({ error: 'invalid_uom' }, 400);
      updates.uom = uom;
    }
  }
  if (typeof body.posActive === 'boolean') {
    updates.pos_active = body.posActive;
  }
  if (Array.isArray(body.includedAddons)) {
    updates.included_addons = body.includedAddons;
  }
  if (Array.isArray(body.defaultFreeGifts)) {
    updates.default_free_gifts = parseDefaultFreeGifts(body.defaultFreeGifts);
  }
  if (body.code !== undefined) {
    const trimmed = typeof body.code === 'string' ? body.code.trim() : '';
    if (!trimmed) return c.json({ error: 'code_required' }, 400);
    updates.code = trimmed;
  }
  if (body.name !== undefined) {
    const trimmed = typeof body.name === 'string' ? body.name.trim() : '';
    if (!trimmed) return c.json({ error: 'name_required' }, 400);
    updates.name = trimmed;
  }
  if (Array.isArray(body.seatHeightPrices)) {
    for (const s of body.seatHeightPrices) {
      if (s.sellingPriceSen != null &&
          (!Number.isInteger(s.sellingPriceSen) || s.sellingPriceSen < 0)) {
        return c.json({ error: 'invalid_selling_price' }, 400);
      }
    }
    type Slot = { height: string; priceSen: number; tier?: 'PRICE_1' | 'PRICE_2' | 'PRICE_3'; sellingPriceSen?: number };
    const oldArr = (Array.isArray(current.seat_height_prices)
      ? (current.seat_height_prices as Slot[])
      : []);
    const newArr = body.seatHeightPrices as Slot[];
    const keyOf = (s: Slot) => `${s.height}|${s.tier ?? 'PRICE_2'}`;

    /* Audit 2026-06-20 — seat_height_prices JSONB carries TWO independent
       dimensions per slot: priceSen (COST, Backend "Edit Prices" grid) and
       sellingPriceSen (SELLING, POS Sales-Director). A cost-only client omits
       sellingPriceSen, so the old verbatim store wiped the POS selling price on
       every edited slot — the combo COST-edit-wipes-SELLING bug twinned onto the
       SKU JSONB. MERGE each incoming slot over the matching current slot so an
       omitted dimension carries forward (an explicit incoming value still wins). */
    const oldByKey = new Map(oldArr.map((s) => [keyOf(s), s] as const));
    const mergedArr: Slot[] = newArr.map((s) => ({ ...oldByKey.get(keyOf(s)), ...s }));

    /* The merge above only reaches slots the incoming array MENTIONS. A slot the
       client leaves out is dropped whole — which for `priceSen` is correct (a
       cost grid that no longer lists a height is a statement about cost) but for
       `sellingPriceSen` is a silent deletion of a RETAIL price this route is not
       the owner of. Only 2990's POS SKU Master authors those, and it sends the
       full array, so an absent slot here is always some OTHER writer's partial
       payload — a bulk import, a cost-side grid, a script.
       Re-append those retail prices, selling-only. Same rule as the company-2
       trigger (migration 20260920T1300) and as mergeRetailOntoDerivedSeatGrid,
       so all three agree by construction. An explicit null is left dropped: null
       means the operator cleared it, and nothing is lost by not restating it. */
    const incomingKeys = new Set(newArr.map(keyOf));
    for (const s of oldArr) {
      if (incomingKeys.has(keyOf(s))) continue;
      if (s.sellingPriceSen == null) continue;
      mergedArr.push({ height: s.height, tier: s.tier ?? 'PRICE_2', sellingPriceSen: s.sellingPriceSen } as Slot);
    }
    updates.seat_height_prices = mergedArr;

    const oldMap = new Map(oldArr.map((s) => [keyOf(s), s.priceSen] as const));
    const newMap = new Map(mergedArr.map((s) => [keyOf(s), s.priceSen] as const));
    const keys = new Set([...oldMap.keys(), ...newMap.keys()]);
    for (const k of keys) {
      const oldVal = oldMap.get(k) ?? null;
      const newVal = newMap.get(k) ?? null;
      if (oldVal !== newVal) {
        priceChanges.push({ field: `seat_height:${k}`, oldValueSen: oldVal, newValueSen: newVal });
      }
    }
    const oldSellMap = new Map(oldArr.map((s) => [keyOf(s), s.sellingPriceSen ?? null] as const));
    const newSellMap = new Map(mergedArr.map((s) => [keyOf(s), s.sellingPriceSen ?? null] as const));
    for (const k of new Set([...oldSellMap.keys(), ...newSellMap.keys()])) {
      const oldVal = oldSellMap.get(k) ?? null;
      const newVal = newSellMap.get(k) ?? null;
      if (oldVal !== newVal) {
        priceChanges.push({ field: `seat_height_selling:${k}`, oldValueSen: oldVal, newValueSen: newVal });
      }
    }
  }

  const touchesSellingSetup = priceChanges.length > 0 || body.includedAddons !== undefined || body.defaultFreeGifts !== undefined;
  if (!isConfigWriter && touchesSellingSetup) return c.json(SKU_PRICE_REFUSAL, 403);

  if (Object.keys(updates).length === 1) {
    return c.json({ ok: true, changed: 0 });
  }

  /* SKU-code rename cascade (2990 PR #720, Owner 2026-07-13 MAKOTA→MAKOTO
     typo). The code is snapshotted as TEXT (no FK) across the whole ERP — doc
     lines, supplier bindings and, critically, FIFO stock (inventory_lots keys
     stock ON HAND by item_code). PR #89's plain-column rename silently
     stranded all of those under the old code: the renamed SKU showed zero
     stock, its supplier binding died, and PO/GRN conversion lookups missed.
     So a code change now renames every snapshot in the same request.

     Ordering: referencing tables FIRST, mfg_products LAST — if a cascade step
     fails midway the product still carries the OLD code, so re-submitting the
     same rename is a clean retry (already-renamed tables match 0 rows). The
     duplicate check runs before anything is touched. Not transactional
     (supabase-js), but idempotent + retryable is enough here.

     Houzs adaptation: every cascade table carries company_id (migrations
     0083/0089), so both the duplicate precheck and each UPDATE are scoped to
     the active company via scopeToCompanyId — company A's rename must never
     rewrite company B's snapshots. */
  const cascadeCounts: Record<string, number> = {};
  {
    const oldCode = current.code as string;
    const newCode = typeof updates.code === 'string' ? (updates.code as string) : null;
    if (newCode && newCode !== oldCode) {
      const { data: dup, error: dupErr } = await scopeToCompanyId(
        supabase.from('mfg_products').select('id').eq('code', newCode).neq('id', id),
        co.companyId,
      ).limit(1);
      /* The duplicate probe is the ONLY thing standing between this request and
         a cascade that rewrites the code on stock lots, movements, supplier
         bindings and every document-line snapshot below. It used to drop the
         error, so an unreadable probe read as "no duplicate" and the cascade
         ran: the referencing tables are renamed FIRST (see the ordering note
         above), so the UNIQUE(company_id, code) constraint on mfg_products —
         the only backstop — fires LAST, after two SKUs' stock and bindings have
         already been merged under one code, and the retry the comment promises
         cannot separate them again. A failed read must never read as an absence
         when the absence is what authorises the write. */
      if (dupErr) {
        return c.json({
          error: 'duplicate_check_failed',
          reason:
            'Could not check whether another SKU already uses that code, so the rename is refused '
            + `rather than cascaded onto stock and documents unchecked — try again (${dupErr.message}).`,
        }, 409);
      }
      if (dup.length > 0) {
        return c.json({ error: 'duplicate_code', reason: 'Another SKU already uses that code.' }, 409);
      }
      for (const t of PRODUCT_CODE_CASCADE) {
        let q = scopeToCompanyId(
          supabase.from(t.table)
            .update({ [t.col]: newCode }, { count: 'exact' })
            .eq(t.col, oldCode),
          co.companyId,
        );
        if (t.kind) q = q.eq('material_kind', 'mfg_product');
        const { error: cErr, count } = await q;
        if (cErr) {
          if (/does not exist/i.test(cErr.message)) continue;
          return c.json({
            error: 'rename_cascade_failed',
            reason: `${t.table}.${t.col}: ${cErr.message}. Nothing is lost — the SKU still has its old code; retry the rename.`,
          }, 500);
        }
        if (count) cascadeCounts[`${t.table}.${t.col}`] = count;
      }
    }
  }

  const { error: updErr } = await scopeToCompanyId(supabase.from('mfg_products').update(updates).eq('id', id), co.companyId);
  if (updErr) {
    if (updErr.code === '42501' || /permission denied/i.test(updErr.message)) {
      return c.json({ error: 'forbidden', reason: updErr.message }, 403);
    }
    if (updErr.code === '23505') {
      return c.json({ error: 'duplicate_code', reason: 'Another SKU already uses that code.' }, 409);
    }
    return c.json({ error: 'update_failed', reason: updErr.message }, 500);
  }

  const costFieldChanged = priceChanges.some(
    (ch) =>
      ch.field === 'base_price_sen' ||
      ch.field === 'price1_sen' ||
      ch.field.startsWith('seat_height:'),
  );
  const finalCode = typeof updates.code === 'string' ? (updates.code as string) : (current.code as string);
  // Auto-derive stage 2b: when the flag is ON the SUPPLIER side is authoritative
  // and the product cost is derived from it, so a product edit must NOT push back
  // onto the binding (that would overwrite the supplier's real price with a
  // derived value). Fall through to the is_cost_anchor mirror only while OFF.
  if (costFieldChanged && !(await autoDeriveEnabled(supabase, activeCompanyId(c)))) {
    await syncAnchorBindingFromProduct(supabase, finalCode, {
      base_price_sen: 'base_price_sen' in updates
        ? (updates.base_price_sen as number | null)
        : current.base_price_sen,
      price1_sen: 'price1_sen' in updates
        ? (updates.price1_sen as number | null)
        : current.price1_sen,
      seat_height_prices: 'seat_height_prices' in updates
        ? (updates.seat_height_prices as ProductSeatCost[])
        : ((current.seat_height_prices as ProductSeatCost[] | null) ?? null),
    }, activeCompanyId(c) ?? null);
  }

  for (const ch of priceChanges) {
    if (!PRICE_FIELDS.has(ch.field) && !ch.field.startsWith('seat_height')) continue;
    await supabase.from('master_price_history').insert({
      company_id: activeCompanyId(c),
      item_code: finalCode,
      field: ch.field,
      old_value_sen: ch.oldValueSen,
      new_value_sen: ch.newValueSen,
      reason: body.notes ?? null,
      changed_by: user.id,
    });
  }

  return c.json({
    ok: true,
    changed: priceChanges.length,
    ...(Object.keys(cascadeCounts).length > 0 ? { renamed: cascadeCounts } : {}),
  });
};
mfgProducts.patch('/:id', patchMfgProductHandler);

mfgProducts.post('/:id/activate-one-shot', async (c) => {
  const gate = await requireRole(c);
  if (!gate.ok) return gate.res;
  const id = c.req.param('id');
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  const admin = createClient(c.env.SUPABASE_URL, c.env.SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: sku, error: skuErr } = await admin
    .from('mfg_products')
    .select('id, code, category, base_model, model_id, one_shot')
    .eq('id', id).eq('company_id', co.companyId).maybeSingle();
  if (skuErr) return c.json({ error: 'lookup_failed', reason: skuErr.message }, 500);
  if (!sku) return c.json(NOT_THIS_COMPANY, 404);
  if (!(sku as { one_shot?: boolean }).one_shot) return c.json({ error: 'not_one_shot' }, 400);

  const { error: upErr } = await admin.from('mfg_products').update({ pos_active: true }).eq('id', id).eq('company_id', co.companyId);
  if (upErr) return c.json({ error: 'activate_failed', reason: upErr.message }, 500);

  const s = sku as { category: string; code: string; base_model: string | null; model_id: string | null };
  if (s.category === 'SOFA' && s.model_id) {
    const moduleCode = moduleCodeFromSku(s.code, s.base_model);
    const { data: model } = await admin.from('product_models')
      .select('allowed_options').eq('id', s.model_id).eq('company_id', co.companyId).maybeSingle();
    const opts = ((model as { allowed_options?: Record<string, unknown> } | null)?.allowed_options) ?? {};
    const comps = Array.isArray((opts as { compartments?: unknown }).compartments)
      ? ((opts as { compartments: unknown[] }).compartments).map(String) : [];
    if (!comps.includes(moduleCode)) {
      const next = { ...opts, compartments: [...comps, moduleCode] };
      const { error: moErr } = await admin.from('product_models')
        .update({ allowed_options: next }).eq('id', s.model_id).eq('company_id', co.companyId);
      if (moErr) return c.json({ error: 'allowed_options_update_failed', reason: moErr.message }, 500);
    }
  }
  return c.json({ ok: true });
});

mfgProducts.get('/:id/price-history', async (c) => {
  const id = c.req.param('id');
  const supabase = c.get('supabase');

  const { data: product, error: pErr } = await scopeToCompany(
    supabase
      .from('mfg_products')
      .select('code')
      .eq('id', id),
    c,
  )
    .maybeSingle();
  if (pErr) return c.json({ error: 'load_failed', reason: pErr.message }, 500);
  if (!product) return c.json({ error: 'not_found' }, 404);

  const { data, error } = await supabase
    .from('master_price_history')
    .select('id, item_code, field, old_value_sen, new_value_sen, reason, changed_at, changed_by')
    .eq('item_code', product.code)
    .eq('company_id', activeCompanyId(c))
    .order('changed_at', { ascending: false });

  if (error) return c.json({ error: 'load_failed', reason: error.message }, 500);
  /* The history carries the old AND new cost of every cost edit in plain sight,
     keyed by the column name — gating GET /:id and not this would move the leak
     one endpoint over, which is the exact shape AUDIT_FINANCE_FIELDS exists to
     name on the SO side. */
  const history = (data ?? []) as Array<{ field?: string }>;
  return c.json({ history: canViewScmProductCost(c) ? history : stripProductPriceHistory(history) });
});

mfgProducts.get('/:id/suppliers', async (c) => {
  const id = c.req.param('id');
  const supabase = c.get('supabase');

  const { data: product, error: pErr } = await scopeToCompany(
    supabase
      .from('mfg_products')
      .select('code, name, category')
      .eq('id', id),
    c,
  )
    .maybeSingle();
  if (pErr) return c.json({ error: 'load_failed', reason: pErr.message }, 500);
  if (!product) return c.json({ error: 'not_found' }, 404);

  const { data, error } = await supabase
    .from('supplier_material_bindings')
    .select(`
      id, supplier_id, supplier_sku, unit_price_sen, price_matrix, currency,
      lead_time_days, moq, is_main_supplier, notes,
      suppliers(code, name, phone)
    `)
    .eq('item_code', (product as { code: string }).code)
    .eq('company_id', activeCompanyId(c))
    .order('is_main_supplier', { ascending: false })
    .order('unit_price_sen', { ascending: true });

  if (error) return c.json({ error: 'load_failed', reason: error.message }, 500);

  const rows = (data ?? []) as Array<{
    supplier_id: string;
    is_main_supplier: boolean | null;
    unit_price_sen: number | null;
    price_matrix: unknown;
    suppliers?: { name?: string | null } | null;
  }>;
  const resolved = resolveProductCostAnchor(
    (product as { category: string | null }).category,
    rows.map((r) => ({
      supplier_id: r.supplier_id,
      is_main_supplier: r.is_main_supplier,
      unit_price_sen: r.unit_price_sen,
      price_matrix: r.price_matrix,
    })),
  );
  const anchorSupplierName =
    resolved.anchorSupplierId != null
      ? rows.find((r) => r.supplier_id === resolved.anchorSupplierId)?.suppliers?.name ?? null
      : null;
  const anchor = {
    state: resolved.state,
    reason: resolved.reason,
    anchorSupplierId: resolved.anchorSupplierId,
    anchorSupplierName,
    costSen: canViewScmProductCost(c) ? resolved.costSen : null,
    costedCount: resolved.costedCount,
    totalCount: resolved.totalCount,
  };
  return c.json({ product, suppliers: data ?? [], anchor });
});

mfgProducts.get('/:id/cost-history', async (c) => {
  const id = c.req.param('id');
  const supabase = c.get('supabase');

  const { data: product, error: pErr } = await scopeToCompany(
    supabase.from('mfg_products').select('code').eq('id', id),
    c,
  ).maybeSingle();
  if (pErr) return c.json({ error: 'load_failed', reason: pErr.message }, 500);
  if (!product) return c.json({ error: 'not_found' }, 404);

  const { data, error } = await supabase
    .from('mfg_product_cost_history')
    .select('id, base_price_sen, price1_sen, seat_height_prices, source_supplier_id, effective_from, notes, created_by, created_at')
    .eq('item_code', (product as { code: string }).code)
    .eq('company_id', activeCompanyId(c))
    .order('effective_from', { ascending: false })
    .order('created_at', { ascending: false });
  if (error) return c.json({ error: 'load_failed', reason: error.message }, 500);

  const rows = (data ?? []) as Array<{
    source_supplier_id: string | null;
    base_price_sen: number | null;
    price1_sen: number | null;
    seat_height_prices: unknown;
  } & Record<string, unknown>>;

  const supplierIds = [...new Set(rows.map((r) => r.source_supplier_id).filter((v): v is string => !!v))];
  const nameById = new Map<string, string>();
  if (supplierIds.length > 0) {
    const { data: sup, error: sErr } = await supabase
      .from('suppliers')
      .select('id, name')
      .in('id', supplierIds)
      .eq('company_id', activeCompanyId(c));
    if (sErr) return c.json({ error: 'load_failed', reason: sErr.message }, 500);
    for (const s of (sup ?? []) as Array<{ id: string; name: string | null }>) {
      if (s.name != null) nameById.set(s.id, s.name);
    }
  }

  const canCost = canViewScmProductCost(c);
  const history = rows.map((r) => ({
    id: r.id,
    effectiveFrom: r.effective_from,
    basePriceSen: canCost ? r.base_price_sen : null,
    price1Sen: canCost ? r.price1_sen : null,
    seatHeightPrices: canCost ? r.seat_height_prices : null,
    sourceSupplierId: r.source_supplier_id,
    sourceSupplierName: r.source_supplier_id ? nameById.get(r.source_supplier_id) ?? null : null,
    notes: r.notes ?? null,
    createdBy: r.created_by ?? null,
    createdAt: r.created_at,
  }));
  return c.json({ history });
});

mfgProducts.get('/:id/supplier-price-history', async (c) => {
  const id = c.req.param('id');
  const supabase = c.get('supabase');

  const { data: product, error: pErr } = await scopeToCompany(
    supabase.from('mfg_products').select('code, category').eq('id', id),
    c,
  ).maybeSingle();
  if (pErr) return c.json({ error: 'load_failed', reason: pErr.message }, 500);
  if (!product) return c.json({ error: 'not_found' }, 404);
  const category = (product as { category: string | null }).category;

  const { data, error } = await supabase
    .from('supplier_binding_price_history')
    .select('id, supplier_id, unit_price_sen, price_matrix, is_main_supplier, effective_from, notes, created_by, created_at, suppliers(code, name)')
    .eq('material_kind', 'mfg_product')
    .eq('item_code', (product as { code: string }).code)
    .eq('company_id', activeCompanyId(c))
    .order('effective_from', { ascending: false })
    .order('created_at', { ascending: false });
  if (error) return c.json({ error: 'load_failed', reason: error.message }, 500);

  const rows = (data ?? []) as Array<{
    id: string;
    supplier_id: string;
    unit_price_sen: number | null;
    price_matrix: unknown;
    is_main_supplier: boolean | null;
    effective_from: string;
    notes: string | null;
    created_by: string | null;
    created_at: string;
    suppliers?: { code?: string | null; name?: string | null } | null;
  }>;

  const priorBySupplier = new Map<string, number>();
  const withDir = rows.map((r) => {
    const cur = comparableCostSen(category, { unit_price_sen: r.unit_price_sen, price_matrix: r.price_matrix });
    return { r, cur };
  });
  for (let i = withDir.length - 1; i >= 0; i--) {
    const { r, cur } = withDir[i];
    const prior = priorBySupplier.get(r.supplier_id);
    (withDir[i] as { dir?: 'up' | 'down' | null }).dir =
      prior === undefined ? null : cur > prior ? 'up' : cur < prior ? 'down' : null;
    priorBySupplier.set(r.supplier_id, cur);
  }

  const canCost = canViewScmProductCost(c);
  const history = withDir.map(({ r, cur }, i) => ({
    id: r.id,
    supplierId: r.supplier_id,
    supplierCode: r.suppliers?.code ?? null,
    supplierName: r.suppliers?.name ?? null,
    isMainSupplier: Boolean(r.is_main_supplier),
    unitPriceSen: canCost ? r.unit_price_sen : null,
    priceMatrix: canCost ? r.price_matrix : null,
    comparableSen: canCost ? cur : null,
    direction: canCost ? (withDir[i] as { dir?: 'up' | 'down' | null }).dir ?? null : null,
    effectiveFrom: r.effective_from,
    notes: r.notes ?? null,
    createdBy: r.created_by ?? null,
    createdAt: r.created_at,
  }));
  return c.json({ history });
});

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export const createPriceChangeHandler = async (c: any) => {
  const gate = await requireRole(c);
  if (!gate.ok) return gate.res;
  const id = c.req.param('id');

  let body: { effectiveFrom?: string; sellPriceSen?: number | null; notes?: string };
  try {
    body = (await c.req.json()) as typeof body;
  } catch {
    return c.json({ error: 'invalid_json' }, 400);
  }

  const effectiveFrom = (body.effectiveFrom ?? '').trim();
  if (!ISO_DATE.test(effectiveFrom)) {
    return c.json({ error: 'effective_from_required', message: 'YYYY-MM-DD' }, 400);
  }
  const sellPriceSen = body.sellPriceSen;
  if (typeof sellPriceSen !== 'number' || !Number.isInteger(sellPriceSen) || sellPriceSen < 0) {
    return c.json({ error: 'sell_price_required', message: 'integer sen >= 0' }, 400);
  }

  const supabase = c.get('supabase');
  const houzsUser = c.get('houzsUser');
  const systemUser = c.get('user');
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);

  const { data: product, error: loadErr } = await scopeToCompanyId(
    supabase.from('mfg_products').select('code, sell_price_sen').eq('id', id),
    co.companyId,
  ).maybeSingle();
  if (loadErr) return c.json({ error: 'load_failed', reason: loadErr.message }, 500);
  if (!product) {
    return c.json(await detailMissResponse(c, supabase.from('mfg_products').select('company_id').eq('id', id), 'product'), 404);
  }
  const code = (product as { code: string }).code;
  const currentSellPriceSen = (product as { sell_price_sen: number | null }).sell_price_sen ?? null;

  /* created_by is ATTRIBUTION, and inside /api/scm/* c.get('user') is the pinned
     system row (the same uuid for every caller — see scm/middleware/auth.ts). So
     record the REAL caller stashed on houzsUser. The column is free text (no FK),
     so we store the readable name the owner wants to see in the timeline, falling
     back to email / id, and finally the system id if houzsUser is absent. */
  const createdBy =
    (houzsUser?.name?.trim() || houzsUser?.email?.trim() ||
      (houzsUser?.id != null ? String(houzsUser.id) : '')) || systemUser.id;

  const today = todayMyt();

  let baselined = false;
  const toInsert: Array<Record<string, unknown>> = [];
  if (effectiveFrom > today && currentSellPriceSen != null) {
    const { data: existing, error: existErr } = await supabase
      .from('mfg_product_price_history')
      .select('id')
      .eq('company_id', co.companyId)
      .eq('item_code', code)
      .limit(1)
      .maybeSingle();
    if (existErr) return c.json({ error: 'load_failed', reason: existErr.message }, 500);
    if (!existing) {
      baselined = true;
      toInsert.push({
        company_id: co.companyId,
        item_code: code,
        sell_price_sen: currentSellPriceSen,
        effective_from: today,
        notes: 'Auto-baseline: current price before the first scheduled change.',
        created_by: createdBy,
      });
    }
  }
  toInsert.push({
    company_id: co.companyId,
    item_code: code,
    sell_price_sen: sellPriceSen,
    effective_from: effectiveFrom,
    notes: body.notes?.trim() ? body.notes.trim() : null,
    created_by: createdBy,
  });

  const { data, error } = await supabase
    .from('mfg_product_price_history')
    .insert(toInsert)
    .select('id, effective_from, sell_price_sen, notes, created_by, created_at');
  if (error) {
    if (error.code === '42501' || /permission denied/i.test(error.message)) {
      return c.json({ error: 'forbidden', reason: error.message }, 403);
    }
    return c.json({ error: 'insert_failed', reason: error.message }, 500);
  }
  const inserted = (data ?? []) as Array<{
    id: string; effective_from: string; sell_price_sen: number | null;
    notes: string | null; created_by: string | null; created_at: string;
  }>;
  const created = inserted.find((r) => r.effective_from === effectiveFrom) ?? inserted.at(-1) ?? null;

  return c.json({
    ok: true,
    baselined,
    row: created ? {
      id: created.id,
      effectiveFrom: created.effective_from,
      sellPriceSen: created.sell_price_sen,
      notes: created.notes ?? null,
      createdBy: created.created_by ?? null,
      createdAt: created.created_at,
    } : null,
  }, 201);
};
mfgProducts.post('/:id/price-changes', createPriceChangeHandler);

// ── GET /:id/price-changes ─────────────────────────────────────────────────────
// The product's selling-price timeline (newest first) + the current as-of price
// and the pending-next price (for a "Next: RM X from <date>" badge). Open read,
// mirroring GET /:id/price-history: the SCM area guard's openRead lets a
// salesperson read the catalogue, and a SELLING price is not cost, so it is NOT
// finance-gated (see lib/finance-keys.ts — only cost_price_sen is confidential).
export const listPriceChangesHandler = async (c: any) => {
  const id = c.req.param('id');
  const supabase = c.get('supabase');
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);

  const { data: product, error: pErr } = await scopeToCompanyId(
    supabase.from('mfg_products').select('code, sell_price_sen').eq('id', id),
    co.companyId,
  ).maybeSingle();
  if (pErr) return c.json({ error: 'load_failed', reason: pErr.message }, 500);
  if (!product) {
    return c.json(await detailMissResponse(c, supabase.from('mfg_products').select('company_id').eq('id', id), 'product'), 404);
  }
  const code = (product as { code: string }).code;
  const flatSellPriceSen = (product as { sell_price_sen: number | null }).sell_price_sen ?? null;

  const { data, error } = await supabase
    .from('mfg_product_price_history')
    .select('id, effective_from, sell_price_sen, notes, created_by, created_at')
    .eq('company_id', co.companyId)
    .eq('item_code', code)
    .order('effective_from', { ascending: false })
    .order('created_at', { ascending: false });
  if (error) return c.json({ error: 'load_failed', reason: error.message }, 500);

  const today = todayMyt();
  const asOf = await resolveSellPriceSenAsOf(supabase, co.companyId, code, today);
  const pending = await resolvePendingSellPriceAfter(supabase, co.companyId, code, today);

  return c.json({
    history: data ?? [],
    currentSellPriceSen: asOf ?? flatSellPriceSen,
    pending: pending ? { sellPriceSen: pending.sellPriceSen, effectiveFrom: pending.effectiveFrom } : null,
  });
};
mfgProducts.get('/:id/price-changes', listPriceChangesHandler);
