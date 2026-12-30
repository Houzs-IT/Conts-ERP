// ----------------------------------------------------------------------------
// /suppliers — full master + supplier_material_bindings management.
//
// Ports HOOKKA's suppliers + supplier_material_bindings tables. The bindings
// table maps OUR internal material codes (mfg_products.code or fabrics.code)
// to the SUPPLIER's own SKU + price + currency + lead time + MOQ.
//
// Endpoints:
//   GET   /suppliers
//   GET   /suppliers/:id                       — supplier + all bindings
//   POST  /suppliers                           — create
//   PATCH /suppliers/:id                       — update
//
//   GET   /suppliers/:id/bindings              — list bindings for a supplier
//   POST  /suppliers/:id/bindings              — add binding
//   PATCH /suppliers/:id/bindings/:bindingId   — update binding
//   DELETE /suppliers/:id/bindings/:bindingId  — remove binding
//
//   GET   /suppliers/material/:kind/:code      — find suppliers for a material
//                                                 (?mainOnly=true for primary)
// ----------------------------------------------------------------------------

import { Hono } from 'hono';
import type { SupabaseClient } from '@supabase/supabase-js';
import { normalizePhone } from '../shared/phone';
import { effectiveDelivery } from '../shared/effective-delivery';
import { supabaseAuth } from '../middleware/auth';
import { escapeForOr } from '../lib/postgrest-search';
import { bindingToProductPatch } from '../lib/cost-anchor-sync';
import { autoDeriveEnabled, recomputeDerivedProductCostSafe, recordSupplierPriceHistorySafe } from '../lib/auto-derive-cost';
import { todayMyt } from '../lib/my-time';
import { paginateAll } from '../lib/paginate-all';
import { scopeToCompany, activeCompanyId, stampCompany,
  requireActiveCompanyId, scopeToCompanyId, NOT_THIS_COMPANY,
  detailMissResponse } from '../lib/companyScope';
import type { Env, Variables } from '../env';
import { pgrestIn } from '../lib/pgrest-in-list';
import { netUnitSen, planPriceRefresh, type BindingForRefresh, type PaidLine } from '../lib/supplier-price-refresh';
import { apControlOf, resolveRoles } from '../../acc/rules';
import { hasHouzsPerm } from '../lib/houzs-perms';
import { holdsLedger } from '../../conts/ledger-access';
import { nextSupplierCode, partyBalanceOn } from '../../conts/parties';

/* Task #91 — small helper: normalize a body field to E.164 phone storage,
   passing through nullish + non-string values untouched. */
const normPhone = (v: unknown): string | null => {
  if (typeof v !== 'string') return null;
  return normalizePhone(v) ?? v;
};

export const suppliers = new Hono<{ Bindings: Env; Variables: Variables }>();

suppliers.use('*', supabaseAuth);

const SUPPLIER_STATUSES = new Set(['ACTIVE', 'INACTIVE', 'BLOCKED']);
/* CNY added 2026-09-07 (mig 20260907T2330) — the same set as
   lib/purchase-doc-vocab.ts VALID_CURRENCIES and the frontend's `Currency`
   union. Kept local rather than imported because a supplier is not a purchase
   DOCUMENT, but the three are one decision and check-duplicated-decisions.mjs
   fails when they drift apart. */
const CURRENCIES = new Set(['MYR', 'RMB', 'CNY', 'USD', 'SGD']);
const MATERIAL_KINDS = new Set(['mfg_product', 'fabric', 'raw']);

/* PR #40 — full master record (Commander 2026-05-26 AutoCount parity) */
/* Mig 0028 — registration_no / nature_of_business / exemption_no / phone2
   (AutoCount creditor-export parity). */
/* The supplier columns that predate migration 0084 — i.e. the ones the
   `suppliers_with_derived_category` view actually exposes (see SUPPLIER_LIST_COLS
   below for why that matters). */
const SUPPLIER_BASE_COLS =
  'id, code, name, whatsapp_number, email, contact_person, phone, address, state, ' +
  'payment_terms, status, rating, notes, supplier_type, category, tin_number, ' +
  'business_reg_no, postcode, area, mobile, fax, website, attention, business_nature, ' +
  'currency, statement_type, aging_basis, credit_limit_sen, country, ' +
  'registration_no, nature_of_business, exemption_no, phone2, control_account'; // control_account: Conts 0156 (the list view has it since 0158)
/* Conts 0336 (chew, 18 Nov 2026): where a supplier is paid. On the record only, not the list view. */
const SUPPLIER_BANK_COLS = 'bank_name, bank_account_no, bank_account_name';
/* Mig 0131 — SO-style structured pickup address (the DP supplier-pickup auto-fill
   prefers these over the legacy single `address` line). Added to the base table
   AFTER the list view froze its `s.*` expansion (0084), so they exist on the base
   table but NOT on the view — see SUPPLIER_LIST_COLS. */
const SUPPLIER_STRUCTURED_ADDRESS_COLS = 'address1, address2, address3, address4, city';

/* Base-table column set — used by the DETAIL / create / patch reads, which hit
   `scm.suppliers` directly (not the view) and so can see the structured address. */
const SUPPLIER_COLS =
  `${SUPPLIER_BASE_COLS}, ${SUPPLIER_STRUCTURED_ADDRESS_COLS}, ${SUPPLIER_BANK_COLS}, created_at, updated_at`;

/* PR — Commander 2026-05-27 ("当 Assign SKU 之后，你就会知道它是什么 Category 了呀"):
   List endpoint queries the `suppliers_with_derived_category` view (migration
   0088) which adds a `derived_category` column auto-computed from the
   distinct mfg_products.category of each supplier's assigned SKUs. Used by
   the Suppliers list page's visible Category column. Detail/create/patch
   keep reading from the base `suppliers` table because they don't need
   the derived field (and to avoid touching the rest of the file). */
/* List-view column set. The list reads the `suppliers_with_derived_category`
   VIEW (defined `SELECT s.*, … FROM suppliers` in migration 0084). Postgres FREEZES
   a `s.*` view's column list at CREATE time, so the structured-address columns
   added by migration 0131 (address1-4, city) are NOT exposed by the view — selecting
   them through it fails with "column does not exist" and 500s the whole Suppliers
   list. So the list select must stay to the pre-0131 columns the view actually has.
   This costs nothing: the list page shows code / name / category / contact / phone /
   state / status and links to the DETAIL page for the address (which reads the base
   table via SUPPLIER_COLS and still shows every address field).

   PROPER long-term fix (STAGING-FIRST, owner-run): recreate the view so `SELECT s.*`
   re-expands to include the new columns —
     DROP VIEW scm.suppliers_with_derived_category;
     CREATE VIEW scm.suppliers_with_derived_category AS SELECT s.*, (…) derived_category FROM suppliers s;
   After that lands the structured address could be added back here. It is deliberately
   NOT in this PR: it auto-applies to prod on deploy and touches a view, and there is no
   staging path right now. */
const SUPPLIER_LIST_COLS = `${SUPPLIER_BASE_COLS}, created_at, updated_at, derived_category`;

const STATEMENT_TYPES = new Set(['OPEN_ITEM', 'BALANCE_FORWARD', 'NO_STATEMENT']);
const AGING_BASES = new Set(['INVOICE_DATE', 'DUE_DATE']);

const BINDING_COLS =
  'id, supplier_id, material_kind, item_code, ac_item_code, material_name, supplier_sku, ' +
  'unit_price_sen, currency, lead_time_days, payment_terms_override, moq, ' +
  'price_valid_from, price_valid_to, is_main_supplier, notes, price_matrix, ' +
  'is_cost_anchor, created_at, updated_at';

/* PR — Commander 2026-05-27 ("跟着 Product Maintenance 的排版"): per-category
   supplier cost matrix. Validates the JSONB shape against the SKU's
   mfg_products.category. Returns the cleaned matrix (numeric cells), or
   undefined to drop the field, or throws a string error code for the route
   to translate to a 400.

   Shapes (centi int, ≥0):
     SOFA      → { "<height>": { "P1"?: n, "P2"?: n, "P3"?: n }, ... }
     BEDFRAME  → { "P1"?: n, "P2"?: n }
     MATTRESS / ACCESSORY / SERVICE → must be null/undefined (single price
                                       flows via unit_price_sen).
   Unknown / null / empty → undefined (caller should write NULL). */
const TIER_KEYS = new Set(['P1', 'P2', 'P3']);
function validatePriceMatrix(
  raw: unknown,
  category: string | null,
): Record<string, unknown> | null | undefined {
  if (raw === undefined) return undefined;
  if (raw === null) return null;
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('invalid_price_matrix:not_object');
  }
  const cat = (category ?? '').toUpperCase();

  // Categories with no matrix — accept empty object as "clear" (→ null),
  // reject any populated shape so callers don't accidentally hide prices in
  // an unread column.
  if (cat === 'MATTRESS' || cat === 'ACCESSORY' || cat === 'SERVICE') {
    if (Object.keys(raw as Record<string, unknown>).length === 0) return null;
    throw new Error(`invalid_price_matrix:not_supported_for_${cat || 'UNKNOWN'}`);
  }

  if (cat === 'BEDFRAME') {
    const out: Record<string, number> = {};
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
      if (!TIER_KEYS.has(k)) throw new Error(`invalid_price_matrix:bedframe_key:${k}`);
      if (v === null || v === undefined || v === '') continue;
      const n = typeof v === 'number' ? v : Number(v);
      if (!Number.isFinite(n) || n < 0) {
        throw new Error(`invalid_price_matrix:bedframe_value:${k}`);
      }
      out[k] = Math.round(n);
    }
    return Object.keys(out).length === 0 ? null : out;
  }

  if (cat === 'SOFA') {
    const out: Record<string, Record<string, number>> = {};
    for (const [height, inner] of Object.entries(raw as Record<string, unknown>)) {
      // Heights are free-form numeric strings (24/26/28/30/32/35 by default
      // but commander can edit the maintenance config). Allow anything that
      // parses to a number.
      if (!Number.isFinite(Number(height))) {
        throw new Error(`invalid_price_matrix:sofa_height:${height}`);
      }
      if (inner === null || inner === undefined) continue;
      if (typeof inner !== 'object' || Array.isArray(inner)) {
        throw new Error(`invalid_price_matrix:sofa_inner_not_object:${height}`);
      }
      const tiers: Record<string, number> = {};
      for (const [tier, val] of Object.entries(inner as Record<string, unknown>)) {
        if (!TIER_KEYS.has(tier)) {
          throw new Error(`invalid_price_matrix:sofa_tier:${height}.${tier}`);
        }
        if (val === null || val === undefined || val === '') continue;
        const n = typeof val === 'number' ? val : Number(val);
        if (!Number.isFinite(n) || n < 0) {
          throw new Error(`invalid_price_matrix:sofa_value:${height}.${tier}`);
        }
        tiers[tier] = Math.round(n);
      }
      if (Object.keys(tiers).length > 0) out[height] = tiers;
    }
    return Object.keys(out).length === 0 ? null : out;
  }

  // Unknown category (e.g. fabric / raw bindings) — accept empty only.
  if (Object.keys(raw as Record<string, unknown>).length === 0) return null;
  throw new Error(`invalid_price_matrix:unsupported_category:${cat || 'UNKNOWN'}`);
}

/* Look up the mfg_products.category for a item_code so the matrix can
   be shape-validated. Returns null for non-mfg_product kinds (fabric/raw)
   or codes that aren't in the catalogue — those bindings should not carry
   a price_matrix. */
/* One main supplier per SKU (renovation catalog "Binding", migration 0063
   uq_smb_one_main). The main binding is the SKU's default PO party, so the first
   binding a SKU gets becomes its main; a clash with the unique index (another
   request promoted a main in between) is a 409 the screen can explain. */
const MAIN_CONFLICT = {
  error: 'main_supplier_conflict',
  reason: 'Another supplier became the main supplier for this item at the same time. Refresh and try again.',
};
const isMainConflict = (e: { code?: string; message?: string } | null | undefined) =>
  !!e && e.code === '23505' && /uq_smb_one_main/.test(e.message ?? '');

/** Item codes (of one kind) that already have any binding in this company. */
async function boundCodes(supabase: SupabaseClient, kind: string, codes: string[], companyId: number | null | undefined): Promise<Set<string> | null> {
  if (codes.length === 0) return new Set();
  let q = pgrestIn(supabase.from('supplier_material_bindings').select('item_code').eq('material_kind', kind), 'item_code', codes);
  if (companyId != null) q = q.eq('company_id', companyId);
  const { data, error } = await q;
  if (error) return null;
  return new Set(((data ?? []) as Array<{ item_code: string }>).map((r) => r.item_code));
}

async function categoryForMaterial(
  supabase: SupabaseClient,
  kind: string,
  code: string,
  companyId?: number,
): Promise<string | null> {
  if (kind !== 'mfg_product') return null;
  // Multi-company: `code` is shared across companies, so pin to the active
  // company or maybeSingle() could resolve the other company's product.
  let q = supabase.from('mfg_products').select('category').eq('code', code);
  if (companyId != null) q = q.eq('company_id', companyId);
  const { data } = await q.maybeSingle();
  return (data?.category as string | undefined) ?? null;
}

/* ── Cost anchor (migration 0177) ─────────────────────────────────────────
   R8 at the SKU level. When a binding flagged is_cost_anchor has its cost
   written, mirror that cost onto the matching mfg_products row so
   Product-Maintenance cost == this supplier's cost. BEST-EFFORT: any failure
   here is swallowed (the primary binding write already committed). SOFA is
   skipped by the pure helper (ambiguous per-height grid). The mirror write
   targets mfg_products directly — it does NOT re-enter the binding PATCH route,
   so there is no sync loop. */
async function syncAnchoredProductFromBinding(
  supabase: SupabaseClient,
  binding: {
    is_cost_anchor?: boolean | null;
    material_kind?: string | null;
    item_code?: string | null;
    unit_price_sen?: number | null;
    price_matrix?: unknown;
  },
  companyId?: number,
): Promise<void> {
  try {
    if (!binding.is_cost_anchor) return;
    if (binding.material_kind !== 'mfg_product') return;
    const code = binding.item_code;
    if (!code) return;

    // Multi-company: `code` is shared, so pin to the active company or we could
    // mirror this binding's cost onto the OTHER company's product row.
    let pq = supabase.from('mfg_products').select('id, category').eq('code', code);
    if (companyId != null) pq = pq.eq('company_id', companyId);
    const { data: product } = await pq.maybeSingle();
    if (!product) return;

    const result = bindingToProductPatch({
      category: (product as { category: string | null }).category,
      unit_price_sen: binding.unit_price_sen ?? null,
      price_matrix: binding.price_matrix ?? null,
    });
    if (result.skipped) return;
    if (Object.keys(result.patch).length === 0) return;

    await supabase
      .from('mfg_products')
      .update({ ...result.patch, updated_at: new Date().toISOString() })
      .eq('id', (product as { id: string }).id);
  } catch {
    // Best-effort mirror — never surface to the primary write.
  }
}

/* After a binding write, keep the product cost in step. Auto-derive stage 2b:
   when the app_config flag is ON, recompute this SKU's derived cost from ALL its
   suppliers (whole-set max) and write it to the product — this is the mechanism
   that replaces the is_cost_anchor mirror. When the flag is OFF (the shipped
   default), run `fallback` instead, which is exactly today's behaviour (the
   is_cost_anchor mirror at the sites that had one, or nothing at the sites that
   did not). Best-effort on both legs: a projection failure never fails the
   supplier-price write that is the source of truth. */
type BindingSnapshot = {
  supplier_id?: string | null;
  unit_price_sen?: number | null;
  price_matrix?: unknown;
  is_main_supplier?: boolean | null;
  price_valid_from?: string | null;
};

async function afterBindingWrite(
  supabase: SupabaseClient,
  companyId: number | null | undefined,
  itemCode: string | null | undefined,
  fallback: () => Promise<void>,
  binding?: BindingSnapshot | null,
): Promise<void> {
  if (await autoDeriveEnabled(supabase, companyId)) {
    const code = String(itemCode ?? '').trim();
    if (code) {
      // Stage 3b-supplier: snapshot this supplier's price into the source
      // timeline (prior value kept), then recompute the derived product cost.
      if (binding?.supplier_id) {
        await recordSupplierPriceHistorySafe(supabase, {
          companyId,
          supplierId: binding.supplier_id,
          itemCode: code,
          unitPriceSen: binding.unit_price_sen ?? null,
          priceMatrix: binding.price_matrix ?? null,
          isMainSupplier: binding.is_main_supplier ?? null,
          effectiveFrom: binding.price_valid_from ?? null,
        });
      }
      await recomputeDerivedProductCostSafe(supabase, companyId, code);
    }
    return;
  }
  await fallback();
}

// ── List suppliers ────────────────────────────────────────────────────
suppliers.get('/', async (c) => {
  const status = c.req.query('status');
  const search = c.req.query('search');
  const supabase = c.get('supabase');

  /* Opt-in server-side pagination + search + sort + Supply-Category filter
     (mirrors usePurchaseOrdersPaged in mfg-purchase-orders.ts). The PRESENCE
     of `page` switches paging on; when it is absent/empty the query below is
     the same list as before (order name asc, every row,
     status + search params, company scope, `{ suppliers }` shape) — so the
     supplier PICKERS (MultiSupplierPicker, ProductModels supplier select) and
     every other caller of the full list are UNAFFECTED. */
  const pageRaw = c.req.query('page');
  const paginate = pageRaw !== undefined && pageRaw !== '';

  if (!paginate) {
    /* --- LEGACY PATH (unchanged) --- */
    /* Query the derived-category view so the list page can show an
       auto-derived Category column (see migration 0088). */
    // Paged: `.limit(2000)` never lifted the 1,000-row cap, so the last names were missing from every supplier picker.
    const { data, error } = await paginateAll((from, to) => {
      let q = supabase
        .from('suppliers_with_derived_category')
        .select(SUPPLIER_LIST_COLS)
        .order('name', { ascending: true })
        .order('id');
      if (status && SUPPLIER_STATUSES.has(status)) q = q.eq('status', status);
      if (search) { const s = escapeForOr(search); if (s) q = q.or(`code.ilike.%${s}%,name.ilike.%${s}%,contact_person.ilike.%${s}%`); }
      return scopeToCompany(q, c).range(from, to); // multi-company: suppliers are per-company (view exposes company_id via mig 0062)
    });
    if (error) return c.json({ error: 'load_failed', reason: error.message }, 500);
    return c.json({ suppliers: data ?? [] });
  }

  /* --- PAGINATED PATH (opt-in via `page`) --- */
  const page = Math.max(0, Math.trunc(Number(pageRaw)) || 0);
  const psRaw = Number(c.req.query('pageSize'));
  const pageSize = Number.isFinite(psRaw) && psRaw > 0 ? Math.min(200, Math.max(1, Math.trunc(psRaw))) : 50;

  /* Deterministic order + a unique tiebreaker (id) so range paging can't
     skip/repeat rows that share the sort key (e.g. duplicate names). */
  const SORT_COLS = new Set(['name', 'code', 'status', 'created_at']);
  const [rawCol, rawDir] = (c.req.query('sort') ?? 'name:asc').split(':');
  const sortCol = SORT_COLS.has(rawCol) ? rawCol : 'name';
  const sortAsc = rawDir !== 'desc';

  let q = supabase
    .from('suppliers_with_derived_category')
    .select(SUPPLIER_LIST_COLS, { count: 'exact' })
    .order(sortCol, { ascending: sortAsc });
  if (sortCol !== 'id') q = q.order('id', { ascending: true }); // unique tiebreaker

  if (status && SUPPLIER_STATUSES.has(status)) q = q.eq('status', status);

  /* Free-text search over the SAME base-table columns the legacy `search`
     param + the FE client search cover (code / name / contact_person).
     Accept both `q` (paged contract) and the legacy `search` alias. */
  const qText = c.req.query('q') ?? search;
  if (qText) { const s = escapeForOr(qText); if (s) q = q.or(`code.ilike.%${s}%,name.ilike.%${s}%,contact_person.ilike.%${s}%`); }

  /* Supply-Category chip filter — applied server-side so it stays correct
     ACROSS pages (the list page previously filtered the whole in-memory
     array). Suppliers store a comma-joined `category` text ("Sofa, Bedframe"),
     so a concrete chip matches via ilike — pool values are distinct words, so
     no substring collision in practice. The synthetic "Mixed / Other" chip
     (`__mixed__`) = has a category AND is NOT a single in-pool token: the FE
     passes the active pool (`pool`, `||`-joined) so we exclude the in-pool
     singletons exactly. A comma-joined multi-category value is never equal to
     a single pool token, so it is correctly kept as mixed. */
  const category = c.req.query('category');
  if (category === '__mixed__') {
    q = q.not('category', 'is', null).neq('category', '');
    const poolRaw = c.req.query('pool');
    if (poolRaw) {
      const variants = [...new Set(
        poolRaw.split('||').map((v) => v.trim()).filter(Boolean)
          .flatMap((v) => [v, v.toUpperCase(), v.toLowerCase()]),
      )].map((v) => `"${v.replace(/["(),{}]/g, '')}"`);
      if (variants.length) q = q.not('category', 'in', `(${variants.join(',')})`);
    }
  } else if (category && category !== '__all__') {
    const s = escapeForOr(category);
    if (s) q = q.ilike('category', `%${s}%`);
  }

  q = scopeToCompany(q, c); // multi-company: suppliers are per-company (view exposes company_id via mig 0062)
  q = q.range(page * pageSize, page * pageSize + pageSize - 1);

  const { data, error, count } = await q;
  if (error) return c.json({ error: 'load_failed', reason: error.message }, 500);
  return c.json({ suppliers: data ?? [], total: count ?? (data?.length ?? 0), page, pageSize });
});

// ── Supplier detail (+ bindings) ──────────────────────────────────────
suppliers.get('/:id', async (c) => {
  const id = c.req.param('id');
  const supabase = c.get('supabase');

  const [supplierRes, bindingsRes] = await Promise.all([
    scopeToCompany(supabase.from('suppliers').select(SUPPLIER_COLS).eq('id', id), c).maybeSingle(),
    /* PAGED. This is the supplier's WHOLE binding list and it had no `.range()`
       at all, so PostgREST's 1,000-row response cap silently truncated it —
       production carries 2,660 bindings across 43 suppliers, so a large
       supplier's detail page could show a subset of its own SKUs and report
       nothing. `.order('id')` after item_code makes the order total, which is
       what makes `.range()` windows coherent (item_code is not unique per
       supplier — one SKU may carry several rows). */
    paginateAll((from, to) =>
      scopeToCompany(supabase.from('supplier_material_bindings').select(BINDING_COLS).eq('supplier_id', id), c)
        .order('item_code').order('id').range(from, to)),
  ]);

  if (supplierRes.error) return c.json({ error: 'load_failed', reason: supplierRes.error.message }, 500);
  if (!supplierRes.data) {
    // Not in the ACTIVE company — say whether it lives in another company the
    // caller may see (calm "switch to view") vs is genuinely gone. See
    // detailMissResponse: the alarming supplier-404 owner ask, 2026-07-24.
    return c.json(await detailMissResponse(c, supabase.from('suppliers').select('company_id').eq('id', id), 'supplier'), 404);
  }
  if (bindingsRes.error) return c.json({ error: 'load_failed', reason: bindingsRes.error.message }, 500);

  return c.json({ supplier: supplierRes.data, bindings: bindingsRes.data ?? [] });
});

// ── Create supplier ──────────────────────────────────────────────────
const NO_CONTROL_PERM = { error: 'forbidden', message: "Choosing a supplier's control needs the Ledger and its post key." };
/** The Ledger asked for literally (the * of Full in the supply areas does not open the books: ledger-access.ts), and
    its post key. */
const mayChooseControl = (c: any): boolean => holdsLedger(c.get('houzsUser') ?? c.get('user')) && hasHouzsPerm(c, 'scm.payment_voucher.post');

/** The payables control a supplier is given: a supplier control of the chart (special type SCC), or — when none is
    named — the one its code's rule gives (405- other creditors, else trade creditors; no code yet: trade creditors).
    Anything else is refused by name. (Conts, finance phase 1.5.) */
async function supplierControlOrRefusal(c: any, raw: string | null, supplierCode: string | null = null): Promise<{ code: string } | { resp: Response }> {
  const sb = c.get('supabase');
  const companyId = activeCompanyId(c) ?? null;
  const code = raw ?? apControlOf(await resolveRoles(sb, companyId), { code: supplierCode, control_account: null });
  const { data, error } = await sb.from('accounts').select('account_code, special_type').eq('company_id', companyId).eq('account_code', code).maybeSingle();
  if (error) return { resp: c.json({ error: 'load_failed', reason: error.message }, 500) };
  if (raw && (data as { special_type?: string | null } | null)?.special_type !== 'SCC') {
    return { resp: c.json({ error: 'not_a_supplier_control', message: `${code} is not a supplier control (SCC) of the chart.` }, 400) };
  }
  return { code };
}

/* Exported so a test can drive it without the supabaseAuth bridge. */
export const createSupplierHandler = async (c: any): Promise<Response> => {
  let body: Record<string, unknown>;
  try { body = (await c.req.json()) as Record<string, unknown>; } catch {
    return c.json({ error: 'invalid_json' }, 400);
  }

  const name = (body.name as string | undefined)?.trim();
  if (!name) return c.json({ error: 'name_required' }, 400);
  /* Conts (finance phase 1.5; SOP 2.1): the payables control the supplier posts to (default the trade creditors
     control), and — when no code is typed — the next code under it, coded like AutoCount (400-H011). */
  const controlRaw = String(body.controlAccount ?? '').trim();
  /* Where the supplier's bills post is the ledger's to decide: naming a control needs its post key. */
  if (controlRaw && !mayChooseControl(c)) return c.json(NO_CONTROL_PERM, 403);
  const typedCode = (body.code as string | undefined)?.trim();
  const control = await supplierControlOrRefusal(c, controlRaw || null, typedCode || null);
  if ('resp' in control) return control.resp;
  let code = typedCode ?? '';
  if (!code) {
    const next = await nextSupplierCode(c.get('supabase'), activeCompanyId(c) ?? null, name, control.code);
    if (!next.ok) return c.json({ error: 'load_failed', reason: next.error }, 500);
    code = next.code;
  }

  const row = {
    code,
    name,
    control_account: control.code,
    /* Task #91 — normalize phone-like fields to E.164 on the server too. */
    whatsapp_number: normPhone(body.whatsappNumber),
    email: (body.email as string) ?? null,
    contact_person: (body.contactPerson as string) ?? null,
    phone: normPhone(body.phone),
    address: (body.address as string) ?? null,
    state: (body.state as string) ?? null,
    payment_terms: (body.paymentTerms as string) ?? null,
    status: SUPPLIER_STATUSES.has(body.status as string) ? body.status : 'ACTIVE',
    rating: typeof body.rating === 'number' ? body.rating : 0,
    notes: (body.notes as string) ?? null,
    /* PR #40 — full master record */
    supplier_type: (body.supplierType as string) ?? null,
    category: (body.category as string) ?? null,
    /* PR #47 — country (defaults Malaysia at DB level) */
    country: (body.country as string) ?? 'Malaysia',
    tin_number: (body.tinNumber as string) ?? null,
    business_reg_no: (body.businessRegNo as string) ?? null,
    postcode: (body.postcode as string) ?? null,
    area: (body.area as string) ?? null,
    /* Mig 0131 — structured address, same shape as the SO header. */
    address1: (body.address1 as string) ?? null,
    address2: (body.address2 as string) ?? null,
    address3: (body.address3 as string) ?? null,
    address4: (body.address4 as string) ?? null,
    city: (body.city as string) ?? null,
    mobile: normPhone(body.mobile),
    fax: (body.fax as string) ?? null,
    website: (body.website as string) ?? null,
    attention: (body.attention as string) ?? null,
    business_nature: (body.businessNature as string) ?? null,
    currency: CURRENCIES.has(body.currency as string) ? body.currency : 'MYR',
    statement_type: STATEMENT_TYPES.has(body.statementType as string) ? body.statementType : 'OPEN_ITEM',
    aging_basis: AGING_BASES.has(body.agingBasis as string) ? body.agingBasis : 'INVOICE_DATE',
    credit_limit_sen: typeof body.creditLimitSen === 'number' ? body.creditLimitSen : 0,
    /* Mig 0028 — AutoCount creditor-export parity. phone2 normalizes to E.164
       like the other phone fields. */
    registration_no: (body.registrationNo as string) ?? null,
    nature_of_business: (body.natureOfBusiness as string) ?? null,
    exemption_no: (body.exemptionNo as string) ?? null,
    phone2: normPhone(body.phone2),
  };

  const supabase = c.get('supabase');
  let { data, error } = await supabase.from('suppliers').insert({ ...row, company_id: activeCompanyId(c) }).select(SUPPLIER_COLS).single();
  /* A code worked out here and taken a moment ago by another new supplier: work it out again (a typed code is the
     operator's, and its clash is theirs to see). */
  for (let attempt = 0; !typedCode && error?.code === '23505' && attempt < 4; attempt += 1) {
    const next = await nextSupplierCode(supabase, activeCompanyId(c) ?? null, name, control.code);
    if (!next.ok) return c.json({ error: 'load_failed', reason: next.error }, 500);
    ({ data, error } = await supabase.from('suppliers').insert({ ...row, code: next.code, company_id: activeCompanyId(c) }).select(SUPPLIER_COLS).single());
  }
  if (error) {
    if (error.code === '23505') return c.json({ error: 'duplicate_code' }, 409);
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
  return c.json({ supplier: data }, 201);
};
suppliers.post('/', createSupplierHandler);

// ── Update supplier ─────────────────────────────────────────────────
export const patchSupplierHandler = async (c: any) => {
  const id = c.req.param('id');
  let body: Record<string, unknown>;
  try { body = (await c.req.json()) as Record<string, unknown>; } catch {
    return c.json({ error: 'invalid_json' }, 400);
  }

  const updates: Record<string, unknown> = { updated_at: new Date().toISOString() };
  const map: Array<[keyof typeof body, string]> = [
    ['code', 'code'], ['name', 'name'], ['whatsappNumber', 'whatsapp_number'],
    ['email', 'email'], ['contactPerson', 'contact_person'], ['phone', 'phone'],
    ['address', 'address'], ['state', 'state'], ['paymentTerms', 'payment_terms'],
    ['rating', 'rating'], ['notes', 'notes'],
    /* PR #40 — full master record */
    ['supplierType', 'supplier_type'], ['category', 'category'], ['country', 'country'],
    ['tinNumber', 'tin_number'], ['businessRegNo', 'business_reg_no'],
    ['postcode', 'postcode'], ['area', 'area'], ['mobile', 'mobile'],
    ['fax', 'fax'], ['website', 'website'], ['attention', 'attention'],
    ['businessNature', 'business_nature'], ['creditLimitSen', 'credit_limit_sen'],
    /* Mig 0028 — AutoCount creditor-export parity. */
    ['registrationNo', 'registration_no'], ['natureOfBusiness', 'nature_of_business'],
    ['exemptionNo', 'exemption_no'], ['phone2', 'phone2'],
    /* Mig 0131 — structured pickup address. */
    ['address1', 'address1'], ['address2', 'address2'], ['address3', 'address3'],
    ['address4', 'address4'], ['city', 'city'],
    /* Conts 0336 — where the supplier is paid. */
    ['bankName', 'bank_name'], ['bankAccountNo', 'bank_account_no'], ['bankAccountName', 'bank_account_name'],
  ];
  /* Task #91 — normalize phone-like columns to E.164 on PATCH too.
     Mig 0028 — phone2 joins the same normalization set. */
  const PHONE_FIELDS = new Set(['phone', 'mobile', 'whatsappNumber', 'phone2']);
  for (const [from, to] of map) {
    if (body[from] === undefined) continue;
    if (PHONE_FIELDS.has(from as string) && typeof body[from] === 'string') {
      const raw = body[from] as string;
      updates[to] = normalizePhone(raw) ?? raw;
    } else {
      updates[to] = body[from];
    }
  }
  /* Conts: the payables control, a supplier control of the chart (or cleared back to the code's rule). */
  if (body.controlAccount !== undefined) {
    if (!mayChooseControl(c)) return c.json(NO_CONTROL_PERM, 403);
    const raw = String(body.controlAccount ?? '').trim() || null;
    if (raw) {
      const ok = await supplierControlOrRefusal(c, raw);
      if ('resp' in ok) return ok.resp;
    }
    /* What the supplier still owes cannot follow it to another control (manual journals may not touch one), so a
       supplier is moved only once nothing is left on the control it books to now. */
    const co = requireActiveCompanyId(c);
    if (!co.ok) return c.json(co.refusal, 409);
    const sb = c.get('supabase');
    const { data: cur, error: curErr } = await sb.from('suppliers').select('code, control_account').eq('company_id', co.companyId).eq('id', id).maybeSingle();
    if (curErr) return c.json({ error: 'load_failed', reason: curErr.message }, 500);
    if (cur) {
      const roles = await resolveRoles(sb, co.companyId);
      const from = apControlOf(roles, cur as { code: string; control_account: string | null });
      const to = apControlOf(roles, { code: (cur as { code: string }).code, control_account: raw });
      if (from !== to) {
        const bal = await partyBalanceOn(sb, co.companyId, (cur as { code: string }).code, from);
        if (!bal.ok) return c.json({ error: 'load_failed', reason: bal.error }, 500);
        if (bal.balanceSen !== 0) {
          return c.json({
            error: 'supplier_has_balance', accountCode: from, balanceSen: bal.balanceSen,
            message: `${(cur as { code: string }).code} still has a balance on ${from}. Settle its bills there first, then move it to ${to}.`,
          }, 409);
        }
      }
    }
    updates.control_account = raw;
  }
  if (body.status !== undefined && SUPPLIER_STATUSES.has(body.status as string)) {
    updates.status = body.status;
  }
  if (body.currency !== undefined && CURRENCIES.has(body.currency as string)) {
    updates.currency = body.currency;
  }
  if (body.statementType !== undefined && STATEMENT_TYPES.has(body.statementType as string)) {
    updates.statement_type = body.statementType;
  }
  if (body.agingBasis !== undefined && AGING_BASES.has(body.agingBasis as string)) {
    updates.aging_basis = body.agingBasis;
  }

  const supabase = c.get('supabase');
  /* Multi-company: an edit must act only on THIS company's supplier. Scope the
     UPDATE predicate on company_id (not just id) so a blind id from another
     company matches nothing — maybeSingle then reports it as not-found rather
     than mutating a supplier the caller can't even see in its own list. */
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  const { data, error } = await scopeToCompanyId(supabase.from('suppliers').update(updates).eq('id', id), co.companyId).select(SUPPLIER_COLS).maybeSingle();
  if (error) {
    if (error.code === '42501') return c.json({ error: 'forbidden', reason: error.message }, 403);
    return c.json({ error: 'update_failed', reason: error.message }, 500);
  }
  if (!data) return c.json(NOT_THIS_COMPANY, 404);
  return c.json({ supplier: data });
};
suppliers.patch('/:id', patchSupplierHandler);

// ── Bindings: list / create / update / delete ─────────────────────────
suppliers.get('/:id/bindings', async (c) => {
  const id = c.req.param('id');
  const supabase = c.get('supabase');
  /* Paged: the largest supplier already has ~580 items mapped, and one read stops at 1,000. id breaks item_code ties
     (one code can be bound for two material kinds) so pages never overlap. */
  const { data, error } = await paginateAll((from, to) => scopeToCompany(
    supabase
      .from('supplier_material_bindings')
      .select(BINDING_COLS)
      .eq('supplier_id', id),
    c,
  )
    .order('item_code')
    .order('id')
    .range(from, to));
  if (error) return c.json({ error: 'load_failed', reason: error.message }, 500);
  return c.json({ bindings: data ?? [] });
});

// Exported so a cross-tenant test can drive it without the supabaseAuth bridge.
export const createSupplierBindingHandler = async (c: any) => {
  const supplierId = c.req.param('id');
  let body: Record<string, unknown>;
  try { body = (await c.req.json()) as Record<string, unknown>; } catch {
    return c.json({ error: 'invalid_json' }, 400);
  }

  const kind = body.materialKind as string;
  if (!MATERIAL_KINDS.has(kind)) return c.json({ error: 'invalid_material_kind' }, 400);
  if (!body.itemCode) return c.json({ error: 'item_code_required' }, 400);
  if (!body.materialName) return c.json({ error: 'material_name_required' }, 400);
  if (!body.supplierSku) return c.json({ error: 'supplier_sku_required' }, 400);
  const currency = (body.currency as string) ?? 'MYR';
  if (!CURRENCIES.has(currency)) return c.json({ error: 'invalid_currency' }, 400);

  const supabase = c.get('supabase');

  /* Multi-company: verify the supplier belongs to the active company before
     creating a binding stamped with company_id = active. The SCM client is
     service-role (RLS bypassed), so an unchecked :id from another company would
     mint this company's binding against a foreign supplier. Mirror the scorecard
     guard (~L862) and the scoped edit/delete paths below. */
  const { data: ownerRow, error: ownerErr } = await scopeToCompany(
    supabase.from('suppliers').select('id').eq('id', supplierId),
    c,
  ).maybeSingle();
  if (ownerErr) return c.json({ error: 'load_failed', reason: ownerErr.message }, 500);
  if (!ownerRow) {
    return c.json(await detailMissResponse(c, supabase.from('suppliers').select('company_id').eq('id', supplierId), 'supplier'), 404);
  }

  // PR — Commander 2026-05-27: validate per-category price_matrix shape
  // against the SKU's mfg_products.category.
  let priceMatrix: Record<string, unknown> | null | undefined;
  if (body.priceMatrix !== undefined) {
    const cat = await categoryForMaterial(supabase, kind, String(body.itemCode), activeCompanyId(c));
    try {
      priceMatrix = validatePriceMatrix(body.priceMatrix, cat);
    } catch (e) {
      const reason = e instanceof Error ? e.message : 'invalid_price_matrix';
      return c.json({ error: 'invalid_price_matrix', reason }, 400);
    }
  }

  const row: Record<string, unknown> = {
    supplier_id: supplierId,
    material_kind: kind,
    item_code: body.itemCode,
    ac_item_code: (body.acItemCode as string | undefined) ?? null,
    material_name: body.materialName,
    supplier_sku: body.supplierSku,
    unit_price_sen: typeof body.unitPriceSen === 'number' ? body.unitPriceSen : 0,
    currency,
    lead_time_days: typeof body.leadTimeDays === 'number' ? body.leadTimeDays : 0,
    payment_terms_override: (body.paymentTermsOverride as string) ?? null,
    moq: typeof body.moq === 'number' ? body.moq : 0,
    price_valid_from: (body.priceValidFrom as string) ?? null,
    price_valid_to: (body.priceValidTo as string) ?? null,
    is_main_supplier: Boolean(body.isMainSupplier),
    notes: (body.notes as string) ?? null,
  };
  if (priceMatrix !== undefined) row.price_matrix = priceMatrix;

  // Every line of a SKU can ask to bind the same supplier before the list reloads: the second ask finds the first.
  const { data: same, error: sameErr } = await supabase.from('supplier_material_bindings').select(BINDING_COLS)
    .eq('supplier_id', supplierId).eq('material_kind', kind).eq('item_code', body.itemCode as string)
    .eq('company_id', activeCompanyId(c)).limit(1).maybeSingle();
  if (sameErr) return c.json({ error: 'load_failed', reason: sameErr.message }, 500);
  if (same) return c.json({ binding: same }, 200);

  // The first binding of a SKU is its main supplier. A failed read leaves the
  // request as sent (not main): this is a default, not a gate.
  if (!row.is_main_supplier) {
    const bound = await boundCodes(supabase, kind, [String(body.itemCode)], activeCompanyId(c));
    if (bound && bound.size === 0) row.is_main_supplier = true;
  }

  // If marking as main supplier, demote any other main for the same material.
  if (row.is_main_supplier) {
    await supabase
      .from('supplier_material_bindings')
      .update({ is_main_supplier: false })
      .eq('material_kind', row.material_kind)
      .eq('item_code', row.item_code)
      .eq('is_main_supplier', true)
      .eq('company_id', activeCompanyId(c));
  }

  const { data, error } = await supabase.from('supplier_material_bindings').insert({ ...row, company_id: activeCompanyId(c) }).select(BINDING_COLS).single();
  if (error) {
    if (isMainConflict(error)) return c.json(MAIN_CONFLICT, 409);
    if (error.code === '42501') return c.json({ error: 'forbidden', reason: error.message }, 403);
    return c.json({ error: 'insert_failed', reason: error.message }, 500);
  }
  // Auto-derive stage 2b: recompute the product cost from all suppliers when the
  // flag is ON; OFF is a no-op (today's create did not sync).
  await afterBindingWrite(supabase, activeCompanyId(c), (data as { item_code?: string } | null)?.item_code, async () => {}, data as unknown as BindingSnapshot);
  return c.json({ binding: data }, 201);
};
suppliers.post('/:id/bindings', createSupplierBindingHandler);

// Batch-create bindings — multi-select from Products app maps to N bindings
// in a single POST. Each row may have its own supplier_sku/price/lead/moq.
// Skips materials already bound for this supplier (returns count skipped).
// Exported so a cross-tenant test can drive it without the supabaseAuth bridge.
export const createSupplierBindingsBatchHandler = async (c: any) => {
  const supplierId = c.req.param('id');
  let body: { bindings?: Array<Record<string, unknown>> };
  try { body = (await c.req.json()) as typeof body; } catch { return c.json({ error: 'invalid_json' }, 400); }
  const list = body.bindings;
  if (!Array.isArray(list) || list.length === 0) return c.json({ error: 'bindings_required' }, 400);

  const supabase = c.get('supabase');

  /* Multi-company: verify the supplier belongs to the active company before
     minting bindings stamped with company_id = active (service-role bypasses
     RLS). Same guard as the single POST above. */
  const { data: ownerRow, error: ownerErr } = await scopeToCompany(
    supabase.from('suppliers').select('id').eq('id', supplierId),
    c,
  ).maybeSingle();
  if (ownerErr) return c.json({ error: 'load_failed', reason: ownerErr.message }, 500);
  if (!ownerRow) {
    return c.json(await detailMissResponse(c, supabase.from('suppliers').select('company_id').eq('id', supplierId), 'supplier'), 404);
  }

  // Pre-check: drop rows already bound for this supplier (avoid 23505).
  const codes = list.map((b) => String(b.itemCode ?? '')).filter(Boolean);
  const { data: existing, error: existingErr } = await pgrestIn(supabase
    .from('supplier_material_bindings')
    .select('item_code, material_kind')
    .eq('supplier_id', supplierId), 'item_code', codes);
  // A failed read would let every row through as new and bind them twice.
  if (existingErr) return c.json({ error: 'load_failed', reason: existingErr.message }, 500);
  const seen = new Set<string>(
    ((existing ?? []) as Array<{ item_code: string; material_kind: string }>)
      .map((r) => `${r.material_kind}|${r.item_code}`),
  );

  const rows: Array<Record<string, unknown>> = [];
  let skipped = 0;
  for (const b of list) {
    const kind = String(b.materialKind ?? 'mfg_product');
    if (!MATERIAL_KINDS.has(kind)) continue;
    if (!b.itemCode || !b.materialName || !b.supplierSku) continue;
    const key = `${kind}|${b.itemCode}`;
    if (seen.has(key)) { skipped += 1; continue; }
    seen.add(key);
    const currency = String(b.currency ?? 'MYR');
    if (!CURRENCIES.has(currency)) continue;
    const row: Record<string, unknown> = {
      supplier_id: supplierId,
      material_kind: kind,
      item_code: b.itemCode,
      ac_item_code: (b.acItemCode as string | undefined) ?? null,
      material_name: b.materialName,
      supplier_sku: b.supplierSku,
      unit_price_sen: typeof b.unitPriceSen === 'number' ? b.unitPriceSen : 0,
      currency,
      lead_time_days: typeof b.leadTimeDays === 'number' ? b.leadTimeDays : 0,
      moq: typeof b.moq === 'number' ? b.moq : 0,
      is_main_supplier: Boolean(b.isMainSupplier),
      notes: (b.notes as string | undefined) ?? null,
    };
    // PR — Commander 2026-05-27: optional per-category cost matrix on batch
    // create. Shape validated against the SKU's category; on error we skip
    // the row rather than 400ing the whole batch (caller can read the
    // inserted/skipped counts to know something dropped).
    if (b.priceMatrix !== undefined) {
      const cat = await categoryForMaterial(supabase, kind, String(b.itemCode), activeCompanyId(c));
      try {
        const pm = validatePriceMatrix(b.priceMatrix, cat);
        if (pm !== undefined) row.price_matrix = pm;
      } catch {
        // Invalid matrix for this row — drop the row from the batch.
        skipped += 1;
        continue;
      }
    }
    rows.push(row);
    seen.add(key);
  }

  if (rows.length === 0) return c.json({ inserted: 0, skipped });

  /* One main per SKU: a row asking to be main demotes the current main of its
     code first (the single create always did this; the batch did not); a code
     with no binding at all gets this supplier as its main. */
  const companyId = activeCompanyId(c);
  for (const kind of new Set(rows.map((r) => String(r.material_kind)))) {
    const ofKind = rows.filter((r) => r.material_kind === kind);
    const bound = await boundCodes(supabase, kind, ofKind.map((r) => String(r.item_code)), companyId);
    for (const r of ofKind) {
      if (!r.is_main_supplier && bound && !bound.has(String(r.item_code))) r.is_main_supplier = true;
    }
    const promote = ofKind.filter((r) => r.is_main_supplier).map((r) => String(r.item_code));
    if (promote.length > 0) {
      let dq = pgrestIn(supabase.from('supplier_material_bindings').update({ is_main_supplier: false })
        .eq('material_kind', kind).eq('is_main_supplier', true), 'item_code', promote);
      if (companyId != null) dq = dq.eq('company_id', companyId);
      const { error: dErr } = await dq;
      if (dErr) return c.json({ error: 'update_failed', reason: dErr.message }, 500);
    }
  }

  const { data, error } = await supabase
    .from('supplier_material_bindings')
    .insert(stampCompany(rows, c))
    .select(BINDING_COLS);
  if (error) {
    if (isMainConflict(error)) return c.json(MAIN_CONFLICT, 409);
    if (error.code === '42501') return c.json({ error: 'forbidden', reason: error.message }, 403);
    return c.json({ error: 'insert_failed', reason: error.message }, 500);
  }
  // Auto-derive stage 2b: recompute each affected SKU's product cost when ON;
  // OFF is a no-op (today's batch create did not sync).
  if (await autoDeriveEnabled(supabase, activeCompanyId(c))) {
    const companyId = activeCompanyId(c);
    // Stage 3b-supplier: snapshot each inserted supplier price into the source
    // timeline, then recompute each affected SKU's product cost once.
    for (const r of (data ?? []) as unknown as (BindingSnapshot & { item_code?: string })[]) {
      const code = String(r.item_code ?? '').trim();
      if (code && r.supplier_id) {
        await recordSupplierPriceHistorySafe(supabase, {
          companyId, supplierId: r.supplier_id, itemCode: code,
          unitPriceSen: r.unit_price_sen ?? null, priceMatrix: r.price_matrix ?? null,
          isMainSupplier: r.is_main_supplier ?? null, effectiveFrom: r.price_valid_from ?? null,
        });
      }
    }
    const rawCodes: string[] = (data ?? []).map((r: { item_code?: string }) => String(r.item_code ?? '').trim());
    const codes = [...new Set(rawCodes.filter((s) => s.length > 0))];
    for (const code of codes) await recomputeDerivedProductCostSafe(supabase, companyId, code);
  }
  return c.json({ inserted: (data ?? []).length, skipped, bindings: data ?? [] }, 201);
};
suppliers.post('/:id/bindings/batch', createSupplierBindingsBatchHandler);

// Exported so a cross-tenant test can drive it without the supabaseAuth bridge.
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- bare-Hono handler, mirrors createSupplierBindingHandler
export const patchSupplierBindingHandler = async (c: any) => {
  const bindingId = c.req.param('bindingId');
  let body: Record<string, unknown>;
  try { body = (await c.req.json()) as Record<string, unknown>; } catch {
    return c.json({ error: 'invalid_json' }, 400);
  }

  const updates: Record<string, unknown> = { updated_at: new Date().toISOString() };
  const map: Array<[keyof typeof body, string]> = [
    ['itemCode', 'item_code'], ['acItemCode', 'ac_item_code'], ['materialName', 'material_name'],
    ['supplierSku', 'supplier_sku'], ['unitPriceSen', 'unit_price_sen'],
    ['leadTimeDays', 'lead_time_days'], ['paymentTermsOverride', 'payment_terms_override'],
    ['moq', 'moq'], ['priceValidFrom', 'price_valid_from'], ['priceValidTo', 'price_valid_to'],
    ['notes', 'notes'],
  ];
  for (const [from, to] of map) if (body[from] !== undefined) updates[to] = body[from];
  if (body.currency !== undefined && CURRENCIES.has(body.currency as string)) updates.currency = body.currency;
  if (body.materialKind !== undefined && MATERIAL_KINDS.has(body.materialKind as string)) updates.material_kind = body.materialKind;
  if (body.isMainSupplier !== undefined) updates.is_main_supplier = Boolean(body.isMainSupplier);

  const supabase = c.get('supabase');
  /* Multi-company: this binding carries a costing (price_matrix / unit cost) —
     scope every load AND the write to the active company so a blind bindingId
     from another company can't be read or re-priced. */
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);

  // PR — Commander 2026-05-27: validate price_matrix shape against the
  // binding's current category. We fetch the existing row's material_kind +
  // item_code (since the PATCH body may omit them), then look up the
  // SKU's category.
  if (body.priceMatrix !== undefined) {
    const { data: existing } = await scopeToCompanyId(supabase
      .from('supplier_material_bindings')
      .select('material_kind, item_code')
      .eq('id', bindingId), co.companyId)
      .maybeSingle();
    if (!existing) return c.json(NOT_THIS_COMPANY, 404);
    const kind = (updates.material_kind as string | undefined) ?? existing.material_kind;
    const code = (updates.item_code as string | undefined) ?? existing.item_code;
    const cat = await categoryForMaterial(supabase, kind, code, co.companyId);
    try {
      updates.price_matrix = validatePriceMatrix(body.priceMatrix, cat);
    } catch (e) {
      const reason = e instanceof Error ? e.message : 'invalid_price_matrix';
      return c.json({ error: 'invalid_price_matrix', reason }, 400);
    }
  }

  // Moving a binding to another item must not make a second one for the same supplier: MRP lists every binding row.
  if (updates.item_code !== undefined || updates.material_kind !== undefined) {
    const { data: cur, error: curErr } = await scopeToCompanyId(supabase.from('supplier_material_bindings')
      .select('supplier_id, material_kind, item_code').eq('id', bindingId), co.companyId).maybeSingle();
    if (curErr) return c.json({ error: 'load_failed', reason: curErr.message }, 500);
    if (!cur) return c.json(NOT_THIS_COMPANY, 404);
    const { data: twin, error: twinErr } = await scopeToCompanyId(supabase.from('supplier_material_bindings').select('id')
      .eq('supplier_id', cur.supplier_id).eq('material_kind', (updates.material_kind as string | undefined) ?? cur.material_kind)
      .eq('item_code', (updates.item_code as string | undefined) ?? cur.item_code).neq('id', bindingId), co.companyId).limit(1).maybeSingle();
    if (twinErr) return c.json({ error: 'load_failed', reason: twinErr.message }, 500);
    if (twin) return c.json({ error: 'duplicate_binding', message: 'This supplier is already bound to this item. Edit that binding instead.' }, 409);
  }

  // If promoting to main, demote others first (need to fetch the binding's material info).
  if (updates.is_main_supplier === true) {
    const { data: existing } = await scopeToCompanyId(supabase
      .from('supplier_material_bindings')
      .select('material_kind, item_code')
      .eq('id', bindingId), co.companyId)
      .maybeSingle();
    if (existing) {
      await supabase
        .from('supplier_material_bindings')
        .update({ is_main_supplier: false })
        .eq('material_kind', existing.material_kind)
        .eq('item_code', existing.item_code)
        .eq('is_main_supplier', true)
        .eq('company_id', co.companyId)
        .neq('id', bindingId);
    }
  }

  const { data, error } = await scopeToCompanyId(supabase.from('supplier_material_bindings').update(updates).eq('id', bindingId), co.companyId).select(BINDING_COLS).maybeSingle();
  if (error) {
    if (isMainConflict(error)) return c.json(MAIN_CONFLICT, 409);
    if (error.code === '42501') return c.json({ error: 'forbidden', reason: error.message }, 403);
    return c.json({ error: 'update_failed', reason: error.message }, 500);
  }
  if (!data) return c.json(NOT_THIS_COMPANY, 404);

  /* Keep the product cost in step with this binding write. Flag ON (stage 2b):
     recompute from all suppliers. Flag OFF (default): the is_cost_anchor mirror,
     exactly as before. Best-effort: a sync failure must not 500 this response. */
  await afterBindingWrite(
    supabase,
    activeCompanyId(c),
    (data as { item_code?: string }).item_code,
    () => syncAnchoredProductFromBinding(supabase, data as unknown as Record<string, unknown>, activeCompanyId(c)),
    data as unknown as BindingSnapshot,
  );

  return c.json({ binding: data });
};
suppliers.patch('/:id/bindings/:bindingId', patchSupplierBindingHandler);

// ── Set / clear the cost anchor for a binding ────────────────────────────
// PATCH /suppliers/:id/bindings/:bindingId/cost-anchor   body { anchor: boolean }
//
// Migration 0177. Flags (or clears) this binding as THE cost anchor for its
// item_code. At most one anchor per item_code is enforced here (app
// layer, like is_main_supplier): setting the anchor first clears the flag on
// every OTHER binding with the same item_code. On SET we also push the
// binding's current cost → the product immediately, so the two sides start
// aligned. Gated by RLS on supplier_material_bindings (write denial → 403),
// the same gate the cost-field PATCH above relies on.
suppliers.patch('/:id/bindings/:bindingId/cost-anchor', async (c) => {
  const bindingId = c.req.param('bindingId');
  let body: { anchor?: unknown };
  try { body = (await c.req.json()) as typeof body; } catch {
    return c.json({ error: 'invalid_json' }, 400);
  }
  if (typeof body.anchor !== 'boolean') return c.json({ error: 'anchor_required' }, 400);
  const anchor = body.anchor;

  const supabase = c.get('supabase');
  /* Multi-company: setting a cost anchor re-points a material's costing and
     pushes it onto the product, so scope both the load and the write to the
     active company — a blind bindingId from another company is not found. */
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);

  // Fetch the binding's material identity (needed to clear sibling anchors and
  // to drive the initial sync).
  const { data: existing, error: loadErr } = await scopeToCompanyId(supabase
    .from('supplier_material_bindings')
    .select('id, material_kind, item_code')
    .eq('id', bindingId), co.companyId)
    .maybeSingle();
  if (loadErr) return c.json({ error: 'load_failed', reason: loadErr.message }, 500);
  if (!existing) return c.json(NOT_THIS_COMPANY, 404);

  // Set this binding's flag first (this is the write RLS gates → 403 on denial).
  const { data: updated, error: setErr } = await scopeToCompanyId(supabase
    .from('supplier_material_bindings')
    .update({ is_cost_anchor: anchor, updated_at: new Date().toISOString() })
    .eq('id', bindingId), co.companyId)
    .select(BINDING_COLS)
    .single();
  if (setErr) {
    if (setErr.code === '42501') return c.json({ error: 'forbidden', reason: setErr.message }, 403);
    return c.json({ error: 'update_failed', reason: setErr.message }, 500);
  }

  // Enforce one-anchor-per-material: clear the flag on every OTHER binding for
  // the same item_code (only when turning this one ON).
  if (anchor) {
    await supabase
      .from('supplier_material_bindings')
      .update({ is_cost_anchor: false })
      .eq('material_kind', existing.material_kind)
      .eq('item_code', existing.item_code)
      .eq('is_cost_anchor', true)
      .eq('company_id', co.companyId)
      .neq('id', bindingId);

    // Initial sync — align the product with this binding. Flag ON (stage 2b):
    // recompute from all suppliers (whole-set max). Flag OFF: push this anchor's
    // cost, as before. Best-effort (never fails the anchor toggle).
    await afterBindingWrite(
      supabase,
      activeCompanyId(c),
      (updated as { item_code?: string }).item_code,
      () => syncAnchoredProductFromBinding(supabase, updated as unknown as Record<string, unknown>, activeCompanyId(c)),
      updated as unknown as BindingSnapshot,
    );
  }

  return c.json({ binding: updated });
});

suppliers.delete('/:id/bindings/:bindingId', async (c) => {
  const bindingId = c.req.param('bindingId');
  const supabase = c.get('supabase');
  /* Multi-company: scope the DELETE to the active company. select+maybeSingle
     reports whether a row in THIS company was actually removed — a blind
     bindingId from another company deletes nothing and returns not-found. */
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  /* A USED BINDING IS NOT DELETABLE (owner 2026-09-18). purchase_order_items is
     the only table that references a binding (binding_id, ON DELETE SET NULL), so
     a hard delete would silently null the "which supplier binding this line came
     from" link on real purchase orders. Refuse instead — only an UNUSED binding
     may be removed (the case this affordance is for: clearing junk RM0 bindings
     never ordered against). binding_id is a company-unique UUID, so a hit is this
     company's own PO line; no separate company predicate is needed to read it.
     Error is bound and branched (swallowed-reads): a failed check must not let a
     used binding through. */
  {
    const { data: usedBy, error: usedErr } = await supabase
      .from('purchase_order_items')
      .select('id, purchase_orders(po_number)')
      .eq('binding_id', bindingId)
      .limit(50);
    if (usedErr) return c.json({ error: 'binding_use_check_failed', reason: usedErr.message }, 500);
    if (usedBy && usedBy.length > 0) {
      /* Name the orders, so whoever asked can open them (staff, 24 Dec 2026: "it gives no info"). */
      const pos = [...new Set((usedBy as Array<{ purchase_orders: { po_number: string | null } | Array<{ po_number: string | null }> | null }>)
        .flatMap((r) => (Array.isArray(r.purchase_orders) ? r.purchase_orders : r.purchase_orders ? [r.purchase_orders] : []))
        .map((p) => p.po_number).filter((n): n is string => !!n))];
      const named = pos.length === 0 ? 'a purchase order' : `${pos.length === 1 ? 'purchase order' : 'purchase orders'} ${pos.slice(0, 10).join(', ')}${pos.length > 10 ? ` and ${pos.length - 10} more` : ''}`;
      return c.json({
        error: 'binding_in_use',
        reason: `This supplier binding has been used on ${named}, so it can't be removed. It stays as the record of what was ordered.`,
        purchaseOrders: pos,
      }, 409);
    }
  }
  const { data, error } = await scopeToCompanyId(supabase.from('supplier_material_bindings').delete().eq('id', bindingId), co.companyId).select('id, item_code').maybeSingle();
  if (error) return c.json({ error: 'delete_failed', reason: error.message }, 500);
  if (!data) return c.json(NOT_THIS_COMPANY, 404);
  // Auto-derive stage 2b: a removed supplier can change the max — recompute when
  // ON (if it was the last supplier the derivation skips, leaving the cost as-is
  // for the binding-gap report to surface). OFF is a no-op (today's delete).
  if (await autoDeriveEnabled(supabase, co.companyId)) {
    const code = String((data as { item_code?: string }).item_code ?? '').trim();
    if (code) await recomputeDerivedProductCostSafe(supabase, co.companyId, code);
  }
  return c.body(null, 204);
});

// ── Supplier binding price timeline (B1, effective-dated) ────────────────────
// GET  /suppliers/:id/bindings/:bindingId/price-changes  — the binding's price
//      history (newest first) + the current flat cost, for the timeline panel.
// POST /suppliers/:id/bindings/:bindingId/price-changes  — append ONE effective-
//      dated cost row. Auto-baselines the current flat cost at today when
//      scheduling the FIRST future price for a binding with no history, so the
//      timeline reads "today = current, <future> = new". Append-only: a wrong
//      future price is corrected by appending, never by editing the past.
//
// Supplier side of docs/pricing-effective-dating-design.md phase 2. These rows
// are the SAME table auto-derive stage 3b reads as-of (supplier-price-history.ts),
// so a scheduled price takes effect for the derived product cost on its date.
// Additive + append-only: no existing row changes, so today's pricing is
// unchanged until a scheduled date arrives. Company-scoped throughout.
const PRICE_ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

async function loadBindingForPriceHistory(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- Hono ctx, matches the binding handlers
  c: any,
  bindingId: string,
  companyId: number,
) {
  const supabase = c.get('supabase');
  return scopeToCompanyId(
    supabase
      .from('supplier_material_bindings')
      .select('id, supplier_id, material_kind, item_code, unit_price_sen, price_matrix, is_main_supplier')
      .eq('id', bindingId),
    companyId,
  ).maybeSingle();
}

// Exported so a cross-tenant test can drive it without the supabaseAuth bridge.
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- bare-Hono handler, mirrors the binding handlers
export const listBindingPriceChangesHandler = async (c: any) => {
  const bindingId = c.req.param('bindingId');
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  const supabase = c.get('supabase');
  const { data: binding, error: bErr } = await loadBindingForPriceHistory(c, bindingId, co.companyId);
  if (bErr) return c.json({ error: 'load_failed', reason: bErr.message }, 500);
  if (!binding) return c.json(NOT_THIS_COMPANY, 404);
  const b = binding as { supplier_id: string; material_kind: string; item_code: string; unit_price_sen: number | null; price_matrix: unknown };

  const { data, error } = await supabase
    .from('supplier_binding_price_history')
    .select('id, effective_from, unit_price_sen, price_matrix, notes, created_by, created_at')
    .eq('company_id', co.companyId)
    .eq('supplier_id', b.supplier_id)
    .eq('material_kind', b.material_kind)
    .eq('item_code', b.item_code)
    .order('effective_from', { ascending: false })
    .order('created_at', { ascending: false });
  if (error) return c.json({ error: 'load_failed', reason: error.message }, 500);
  return c.json({
    history: data ?? [],
    currentUnitPriceSen: b.unit_price_sen ?? null,
    currentPriceMatrix: b.price_matrix ?? null,
  });
};
suppliers.get('/:id/bindings/:bindingId/price-changes', listBindingPriceChangesHandler);

// Exported so a cross-tenant test can drive it without the supabaseAuth bridge.
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- bare-Hono handler, mirrors the binding handlers
export const createBindingPriceChangeHandler = async (c: any) => {
  const bindingId = c.req.param('bindingId');
  let body: { effectiveFrom?: string; unitPriceSen?: number | null; priceMatrix?: unknown; notes?: string };
  try { body = (await c.req.json()) as typeof body; } catch { return c.json({ error: 'invalid_json' }, 400); }

  const effectiveFrom = (body.effectiveFrom ?? '').trim();
  if (!PRICE_ISO_DATE.test(effectiveFrom)) return c.json({ error: 'effective_from_required', message: 'YYYY-MM-DD' }, 400);
  const unitPriceSen = body.unitPriceSen;
  if (typeof unitPriceSen !== 'number' || !Number.isInteger(unitPriceSen) || unitPriceSen < 0) {
    return c.json({ error: 'unit_price_required', message: 'integer sen >= 0' }, 400);
  }

  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  const supabase = c.get('supabase');
  const houzsUser = c.get('houzsUser');
  const systemUser = c.get('user');

  const { data: binding, error: bErr } = await loadBindingForPriceHistory(c, bindingId, co.companyId);
  if (bErr) return c.json({ error: 'load_failed', reason: bErr.message }, 500);
  if (!binding) return c.json(NOT_THIS_COMPANY, 404);
  const b = binding as { supplier_id: string; material_kind: string; item_code: string; unit_price_sen: number | null; price_matrix: unknown; is_main_supplier: boolean | null };

  // Validate any explicit matrix against the SKU's category (money shape safety);
  // when omitted, the binding's CURRENT matrix rides along unchanged.
  let priceMatrix: Record<string, unknown> | null | undefined;
  if (body.priceMatrix !== undefined) {
    const cat = await categoryForMaterial(supabase, b.material_kind, b.item_code, co.companyId);
    try { priceMatrix = validatePriceMatrix(body.priceMatrix, cat); }
    catch (e) { return c.json({ error: 'invalid_price_matrix', reason: e instanceof Error ? e.message : 'invalid_price_matrix' }, 400); }
  }

  const createdBy =
    (houzsUser?.name?.trim() || houzsUser?.email?.trim() ||
      (houzsUser?.id != null ? String(houzsUser.id) : '')) || systemUser.id;
  const today = todayMyt();

  // Auto-baseline: scheduling the FIRST future price for a binding with no
  // history also snapshots the current flat cost at today.
  const toInsert: Array<Record<string, unknown>> = [];
  let baselined = false;
  if (effectiveFrom > today) {
    const { data: existing, error: exErr } = await supabase
      .from('supplier_binding_price_history')
      .select('id')
      .eq('company_id', co.companyId).eq('supplier_id', b.supplier_id)
      .eq('material_kind', b.material_kind).eq('item_code', b.item_code)
      .limit(1).maybeSingle();
    if (exErr) return c.json({ error: 'load_failed', reason: exErr.message }, 500);
    if (!existing) {
      baselined = true;
      toInsert.push({
        company_id: co.companyId, supplier_id: b.supplier_id, material_kind: b.material_kind,
        item_code: b.item_code, unit_price_sen: b.unit_price_sen ?? null, price_matrix: b.price_matrix ?? null,
        is_main_supplier: Boolean(b.is_main_supplier), effective_from: today,
        notes: 'Auto-baseline: current cost before the first scheduled change.', created_by: createdBy,
      });
    }
  }
  toInsert.push({
    company_id: co.companyId, supplier_id: b.supplier_id, material_kind: b.material_kind,
    item_code: b.item_code, unit_price_sen: unitPriceSen,
    price_matrix: priceMatrix !== undefined ? priceMatrix : (b.price_matrix ?? null),
    is_main_supplier: Boolean(b.is_main_supplier), effective_from: effectiveFrom,
    notes: body.notes?.trim() ? body.notes.trim() : null, created_by: createdBy,
  });

  const { data, error } = await supabase
    .from('supplier_binding_price_history')
    .insert(toInsert)
    .select('id, effective_from, unit_price_sen, price_matrix, notes, created_by, created_at');
  if (error) {
    if (error.code === '42501') return c.json({ error: 'forbidden', reason: error.message }, 403);
    return c.json({ error: 'insert_failed', reason: error.message }, 500);
  }
  const inserted = (data ?? []) as Array<{ effective_from: string }>;
  const row = inserted.find((r) => r.effective_from === effectiveFrom) ?? inserted.at(-1) ?? null;
  return c.json({ ok: true, baselined, row }, 201);
};
suppliers.post('/:id/bindings/:bindingId/price-changes', createBindingPriceChangeHandler);

// ── Price list from what was paid (TODO port item 11, Hookka 5957bdd87 + 6801df6fb)
// GET  /suppliers/:id/price-refresh  — each binding against the latest purchase
//      invoice line for this supplier and item: eligible changes and refusals.
//      Writes nothing.
// POST /suppliers/:id/price-refresh  body { bindingIds: string[] } — re-plans
//      on fresh reads and applies only the chosen rows that are still eligible.
//      The new price takes effect from the invoice's own date (price_valid_from),
//      through the same after-write step as PATCH so the cost history and the
//      product cost follow it exactly as for a typed price.
/* Accepted invoices only: a draft is not a price yet, a cancelled one never was. */
const PAID_PI_STATUSES = ['POSTED', 'PARTIALLY_PAID', 'PAID', 'ON_HOLD'];

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- Hono ctx, matches the binding handlers
async function loadPriceRefreshPlan(c: any, supplierId: string, companyId: number) {
  const supabase = c.get('supabase');
  /* Paged: PostgREST stops at 1,000 rows, and a dropped row here would leave that item out of the plan. */
  const { data: bindings, error: bErr } = await paginateAll((from, to) => scopeToCompanyId(
    supabase.from('supplier_material_bindings')
      .select('id, supplier_id, item_code, material_name, unit_price_sen, price_matrix, price_valid_from, currency, is_main_supplier')
      .eq('supplier_id', supplierId)
      .eq('material_kind', 'mfg_product'),
    companyId,
  ).order('id').range(from, to));
  if (bErr) return { ok: false as const, reason: bErr.message };
  const list = (bindings ?? []) as Array<BindingForRefresh & { supplier_id: string; is_main_supplier: boolean | null }>;
  if (list.length === 0) return { ok: true as const, plan: [], bindings: list };

  const { data: pis, error: piErr } = await paginateAll((from, to) => scopeToCompanyId(
    supabase.from('purchase_invoices').select('id, invoice_number, invoice_date, currency')
      .eq('supplier_id', supplierId).in('status', PAID_PI_STATUSES),
    companyId,
  ).order('id').range(from, to));
  if (piErr) return { ok: false as const, reason: piErr.message };
  const piById = new Map(((pis ?? []) as Array<{ id: string; invoice_number: string | null; invoice_date: string | null; currency: string | null }>).map((p) => [p.id, p]));
  const codes = [...new Set(list.map((b) => b.item_code))];
  const lines: PaidLine[] = [];
  const piIds = [...piById.keys()];
  for (let i = 0; i < piIds.length; i += 100) {
    /* Paged: 100 invoices can hold more than 1,000 lines, and a dropped newest line would offer an older price. */
    const { data, error } = await paginateAll((from, to) => pgrestIn(
      supabase.from('purchase_invoice_items').select('purchase_invoice_id, item_code, qty, unit_price_sen, discount_sen, uom').gt('unit_price_sen', 0),
      'purchase_invoice_id', piIds.slice(i, i + 100),
    ).order('id').range(from, to));
    if (error) return { ok: false as const, reason: (error as { message: string }).message };
    for (const l of (data ?? []) as Array<{ purchase_invoice_id: string; item_code: string | null; qty: number | null; unit_price_sen: number; discount_sen: number | null; uom: string | null }>) {
      const pi = piById.get(l.purchase_invoice_id);
      if (!pi || !l.item_code || !codes.includes(l.item_code)) continue;
      /* Net of the line's discount: what one unit actually cost. */
      lines.push({ itemCode: l.item_code, invoiceDate: pi.invoice_date, invoiceNumber: pi.invoice_number, unitPriceSen: netUnitSen(l.qty, l.unit_price_sen, l.discount_sen), uom: l.uom, currency: pi.currency });
    }
  }
  const skuUom = new Map<string, string | null>();
  for (let i = 0; i < codes.length; i += 100) {
    const { data, error } = await scopeToCompanyId(
      pgrestIn(supabase.from('mfg_products').select('code, uom'), 'code', codes.slice(i, i + 100)),
      companyId,
    );
    if (error) return { ok: false as const, reason: (error as { message: string }).message };
    for (const r of (data ?? []) as Array<{ code: string; uom: string | null }>) skuUom.set(r.code, r.uom);
  }
  /* A price change entered on the binding's timeline (POST .../price-changes)
     lands in supplier_binding_price_history and leaves price_valid_from alone:
     the newest effective_from there also makes the list "newer" than an invoice. */
  /* Paged like the bindings above: the largest supplier's history is ~580 rows and one read stops at 1,000. */
  const { data: hist, error: hErr } = await paginateAll((from, to) => supabase.from('supplier_binding_price_history')
    .select('item_code, effective_from')
    .eq('company_id', companyId).eq('supplier_id', supplierId).eq('material_kind', 'mfg_product')
    .order('id').range(from, to));
  if (hErr) return { ok: false as const, reason: hErr.message };
  const newest = new Map<string, string>();
  for (const h of (hist ?? []) as Array<{ item_code: string; effective_from: string | null }>) {
    const d = String(h.effective_from ?? '').slice(0, 10);
    if (d && d > (newest.get(h.item_code) ?? '')) newest.set(h.item_code, d);
  }
  for (const b of list) b.history_from = newest.get(b.item_code) ?? null;
  return { ok: true as const, plan: planPriceRefresh(list, lines, skuUom), bindings: list };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- bare-Hono handler, mirrors the binding handlers
export const getSupplierPriceRefreshHandler = async (c: any) => {
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  const res = await loadPriceRefreshPlan(c, c.req.param('id'), co.companyId);
  if (!res.ok) return c.json({ error: 'load_failed', reason: res.reason }, 500);
  return c.json({
    changes: res.plan.filter((r) => r.eligible),
    /* The ones a person has to look at, kept apart from "already current". */
    unitMismatches: res.plan.filter((r) => r.reason === 'unit_mismatch'),
    refused: res.plan.filter((r) => !r.eligible && r.reason !== 'current' && r.reason !== 'unit_mismatch'),
    current: res.plan.filter((r) => r.reason === 'current').length,
  });
};
suppliers.get('/:id/price-refresh', getSupplierPriceRefreshHandler);

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- bare-Hono handler, mirrors the binding handlers
export const applySupplierPriceRefreshHandler = async (c: any) => {
  let body: { bindingIds?: unknown };
  try { body = (await c.req.json()) as typeof body; } catch { return c.json({ error: 'invalid_json' }, 400); }
  const chosen = new Set(Array.isArray(body.bindingIds) ? body.bindingIds.map(String) : []);
  if (chosen.size === 0) return c.json({ error: 'binding_ids_required' }, 400);
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  const supabase = c.get('supabase');
  const res = await loadPriceRefreshPlan(c, c.req.param('id'), co.companyId);
  if (!res.ok) return c.json({ error: 'load_failed', reason: res.reason }, 500);

  const updated: string[] = [];
  const failed: Array<{ bindingId: string; itemCode: string; reason: string }> = [];
  for (const r of res.plan) {
    if (!chosen.has(r.bindingId)) continue;
    /* Chosen but no longer eligible (someone changed the price or a new invoice came in). */
    if (!r.eligible || r.paidSen == null) { failed.push({ bindingId: r.bindingId, itemCode: r.itemCode, reason: r.whyNot ?? 'no longer eligible' }); continue; }
    const { data, error } = await scopeToCompanyId(
      supabase.from('supplier_material_bindings')
        .update({ unit_price_sen: r.paidSen, price_valid_from: r.paidOn, updated_at: new Date().toISOString() })
        .eq('id', r.bindingId),
      co.companyId,
    ).select(BINDING_COLS).maybeSingle();
    if (error || !data) { failed.push({ bindingId: r.bindingId, itemCode: r.itemCode, reason: error?.message ?? 'not found' }); continue; }
    await afterBindingWrite(
      supabase,
      co.companyId,
      r.itemCode,
      () => syncAnchoredProductFromBinding(supabase, data as unknown as Record<string, unknown>, co.companyId),
      data as unknown as BindingSnapshot,
    );
    updated.push(r.bindingId);
  }
  for (const id of chosen) {
    if (!res.plan.some((r) => r.bindingId === id)) failed.push({ bindingId: id, itemCode: '', reason: 'not a binding of this supplier with an invoice' });
  }
  return c.json({ updated: updated.length, failed });
};
suppliers.post('/:id/price-refresh', applySupplierPriceRefreshHandler);

// ── Scorecard: live PO + GRN aggregation for KPI tiles ───────────────
//
// Returns:
//   { onTimeRate %, defectRate %, averageLeadDays, totalPOs, receivedPOs,
//     onTimeCount, last10POs: [...] }
//
// Computed live (NOT from a cached supplier_scorecards row — keep this
// single endpoint truthful while volumes stay low). Promote to a view +
// nightly refresh job if/when PO volume passes a few hundred per supplier.
suppliers.get('/:id/scorecard', async (c) => {
  const id = c.req.param('id');
  const supabase = c.get('supabase');

  // Multi-company: verify the supplier belongs to the active company before
  // aggregating — the PO/GRN reads below key on supplier_id only.
  const { data: supplierRow } = await scopeToCompany(
    supabase.from('suppliers').select('id').eq('id', id),
    c,
  ).maybeSingle();
  if (!supplierRow) {
    return c.json(await detailMissResponse(c, supabase.from('suppliers').select('company_id').eq('id', id), 'supplier'), 404);
  }

  const { data: pos, error: posErr } = await scopeToCompany(
    supabase
      .from('purchase_orders')
      .select('id, po_number, status, po_date, expected_at, supplier_delivery_date_2, supplier_delivery_date_3, supplier_delivery_date_4, received_at, total_sen')
      .eq('supplier_id', id),
    c,
  )
    .order('po_date', { ascending: false });

  if (posErr) return c.json({ error: 'load_failed', reason: posErr.message }, 500);

  const all = pos ?? [];
  const totalPOs = all.length;
  const receivedRows = all.filter((p) => p.status === 'RECEIVED' && p.received_at);

  let onTimeCount = 0;
  let leadDaysSum = 0;
  for (const p of receivedRows) {
    /* Migration 0180 — on-time is measured against the EFFECTIVE (LATEST revised)
       delivery date, per owner decision: MAX over non-null of [expected_at,
       _2, _3, _4]. camelCase trap — dual-read snake_case off the raw row. */
    const pr = p as Record<string, string | null | undefined>;
    const effExpected = effectiveDelivery(
      p.expected_at,
      pr.supplierDeliveryDate2 ?? pr.supplier_delivery_date_2,
      pr.supplierDeliveryDate3 ?? pr.supplier_delivery_date_3,
      pr.supplierDeliveryDate4 ?? pr.supplier_delivery_date_4,
    );
    if (effExpected && p.received_at) {
      const rec = new Date(p.received_at).getTime();
      const exp = new Date(effExpected).getTime();
      if (Number.isFinite(rec) && Number.isFinite(exp) && rec <= exp) onTimeCount += 1;
    }
    if (p.received_at && p.po_date) {
      const rec = new Date(p.received_at).getTime();
      const ord = new Date(p.po_date).getTime();
      if (Number.isFinite(rec) && Number.isFinite(ord)) {
        leadDaysSum += Math.max(0, Math.round((rec - ord) / 86400000));
      }
    }
  }

  const receivedPOs = receivedRows.length;
  const onTimeRate = receivedPOs > 0 ? (onTimeCount / receivedPOs) * 100 : 0;
  const averageLeadDays = receivedPOs > 0 ? leadDaysSum / receivedPOs : 0;

  // Defect rate = rejected_qty / received_qty across this supplier's posted GRNs.
  const { data: grnAgg } = await scopeToCompany(
    supabase
      .from('grn_items')
      .select('qty_received, qty_rejected, grn:grns!inner(supplier_id, status)')
      .eq('grn.supplier_id', id)
      .eq('grn.status', 'POSTED'),
    c,
  );

  let totalReceived = 0;
  let totalRejected = 0;
  for (const row of (grnAgg ?? []) as Array<{ qty_received: number; qty_rejected: number }>) {
    totalReceived += row.qty_received || 0;
    totalRejected += row.qty_rejected || 0;
  }
  const defectRate = totalReceived > 0 ? (totalRejected / totalReceived) * 100 : 0;

  // Last 10 POs with ordered/received qty totals.
  // Perf (go-live) — was N+1: one purchase_order_items query PER PO (10
  // subrequests). Collapsed to a SINGLE `.in(purchase_order_id, [...])` batch,
  // then the qty totals are summed per PO in memory.
  const last10Raw = all.slice(0, 10);
  const last10Ids = last10Raw.map((po) => po.id);
  const qtyByPo = new Map<string, { orderedQty: number; receivedQty: number }>();
  if (last10Ids.length > 0) {
    const { data: itemRows } = await scopeToCompany(
      supabase
        .from('purchase_order_items')
        .select('purchase_order_id, qty, received_qty')
        .in('purchase_order_id', last10Ids),
      c,
    );
    for (const r of (itemRows ?? []) as Array<{ purchase_order_id: string; qty: number | null; received_qty: number | null }>) {
      // Dual-read camelCase ?? snake_case for the FK column.
      const poId = ((r as Record<string, unknown>).purchaseOrderId ?? r.purchase_order_id) as string;
      const agg = qtyByPo.get(poId) ?? { orderedQty: 0, receivedQty: 0 };
      agg.orderedQty += r.qty || 0;
      agg.receivedQty += r.received_qty || 0;
      qtyByPo.set(poId, agg);
    }
  }
  const last10POs = last10Raw.map((po) => {
    const agg = qtyByPo.get(po.id) ?? { orderedQty: 0, receivedQty: 0 };
    return {
      id: po.id,
      poNo: po.po_number,
      status: po.status,
      poDate: po.po_date,
      expectedDate: po.expected_at,
      receivedDate: po.received_at,
      totalSen: po.total_sen,
      orderedQty: agg.orderedQty,
      receivedQty: agg.receivedQty,
    };
  });

  return c.json({
    supplierId: id,
    onTimeRate,
    defectRate,
    averageLeadDays,
    totalPOs,
    receivedPOs,
    onTimeCount,
    last10POs,
  });
});

// ── Reverse lookup: who supplies this material? ──────────────────────
suppliers.get('/material/:kind/:code', async (c) => {
  const kind = c.req.param('kind');
  const code = c.req.param('code');
  const mainOnly = c.req.query('mainOnly') === 'true';

  if (!MATERIAL_KINDS.has(kind)) return c.json({ error: 'invalid_material_kind' }, 400);

  const supabase = c.get('supabase');
  let q = scopeToCompany(
    supabase
      .from('supplier_material_bindings')
      .select(`${BINDING_COLS}, supplier:suppliers(id, code, name, status)`)
      .eq('material_kind', kind)
      .eq('item_code', code),
    c,
  )
    .order('is_main_supplier', { ascending: false })
    .order('unit_price_sen', { ascending: true });
  if (mainOnly) q = q.eq('is_main_supplier', true);

  const { data, error } = await q;
  if (error) return c.json({ error: 'load_failed', reason: error.message }, 500);
  return c.json({ bindings: data ?? [] });
});
