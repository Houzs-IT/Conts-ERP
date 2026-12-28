import { doCountsAsDelivered } from '../shared/do-shipped-states';
import { categoriesInGroup } from '../shared/renovation-catalog';
import { Hono, type Context } from 'hono';
import { supabaseAuth } from '../middleware/auth';
import { escapeForOr } from '../lib/postgrest-search';
import { paginateAll, chunkIn } from '../lib/paginate-all';
import { reconcileLedger } from '../lib/reconcile-ledger';
import { inventoryValuationHandler } from './inventory-valuation';
import {
  activeCompanyId, scopeToCompany,
  requireActiveCompanyId, scopeToCompanyId, NOT_THIS_COMPANY,
} from '../lib/companyScope';
import { canonicalizeMyState } from '../lib/canonical-state';
import { enrichVariantKeyRowsWithFabricSupplierCode } from '../lib/fabric-supplier-code';
import {
  isConsignmentLotSource, isMakeToOrderCategory, distributeAssignedToLots,
} from '../lib/inventory-movements';
import { computeVariantKey, effectiveDelivery, effectiveSoDelivery, isServiceLine, type VariantAttrs } from '../shared';
import { warehouseLabel } from '../lib/warehouse-label';
import { isNonSellingWarehouseType } from '../lib/non-selling-warehouse';
import { computeMrp, mrpStockAssignment, stockAssignmentKey } from './mrp';
import { loadLeadBuffers } from '../../services/agents/procurement-learning';
import type { Env, Variables } from '../env';
import { canViewScmFinance } from '../lib/houzs-perms';
import { pgrestIn } from '../lib/pgrest-in-list';
import { isStockBucket } from '../lib/stock-bucket';

/* FINANCE GATE — owner decision 2026-08-13, asked directly: "加财务门,仓管看
   不到成本".

   This router imported nothing from houzs-perms. Its only gate was
   scmAreaGuard("scm.warehouse.inventory") at VIEW level, and Storekeeper /
   Storekeeper Supervisor hold exactly that (services/positionPolicy.ts) — while
   the same policy sets `canSeeMargin: false` for them. That flag was WRITTEN and
   nothing enforced it, which is the "a written level sitting inert" trap this
   repo documents twice.

   Every sibling surface over the same numbers already gates: reports.ts:512 and
   entity-audit-log.ts:97 on canViewScmFinance, mfg-products on
   canViewScmProductCost, and /sofa-combos was deliberately denied openRead for
   precisely this reason.

   Quantity, location, batch and movement history stay visible to everyone with
   the area — only cost, value, margin and supplier pricing are withheld. */
/* Per-document subset, declared the way this rule's own message asks for
   rather than by re-declaring the shared vocabulary. Checked against
   scm/lib/finance-keys.ts on 2026-08-15: SEVEN of these eight columns appear
   in NO canonical list — unit_cost_sen, total_cost_sen, value_sen, cost_sen,
   avg_cost_sen, margin_sen, main_supplier_price_sen. They are STOCK
   VALUATION columns and `_sen`-denominated, while the document vocabulary
   (SO_FINANCE_KEYS / SO_ITEM_FINANCE_KEYS) is `_sen`. Different table,
   different denomination — folding them into the shared list would make it
   wrong for the documents that list exists for.

   The ONE overlap is `unit_cost_sen`, which IS in SO_ITEM_FINANCE_KEYS.
   Kept here deliberately: this route emits it on inventory rows too, and a
   subset that silently omitted it would leak a cost the SO path strips.
   If this list ever loses its `_sen` columns, delete it and import instead. */
const INVENTORY_FINANCE_KEYS = [
  'unit_cost_sen', 'total_cost_sen', 'value_sen', 'cost_sen', 'avg_cost_sen',
  // eslint-disable-next-line no-restricted-syntax -- per-document subset; see the note above the declaration
  'main_supplier_price_sen', 'margin_sen', 'unit_cost_sen',
] as const;

function stripInventoryFinance<T extends Record<string, unknown>>(rows: T[]): T[] {
  return rows.map((r) => {
    const out = { ...r } as Record<string, unknown>;
    for (const k of INVENTORY_FINANCE_KEYS) delete out[k];
    return out as T;
  });
}

export const inventory = new Hono<{ Bindings: Env; Variables: Variables }>();
inventory.use('*', supabaseAuth);

async function loadNonSellingWarehouseIds(
  sb: any,
  c: Parameters<typeof scopeToCompany>[1],
): Promise<Set<string>> {
  const ids = new Set<string>();
  const { data } = await scopeToCompany(sb.from('warehouses').select('id, type'), c);
  for (const w of (data ?? []) as Array<{ id: string; type: string | null }>) {
    if (isNonSellingWarehouseType(w.type)) ids.add(w.id);
  }
  return ids;
}

inventory.get('/warehouses', async (c) => {
  const sb = c.get('supabase');
  const includeInactive = c.req.query('includeInactive') === 'true';
  let q = scopeToCompany(
    sb.from('warehouses').select('id, code, name, location, country, state, postcode, city, is_active, is_default, is_showroom, venue_name, type, stock_bucket'),
    c,
  ).order('code');
  if (!includeInactive) q = q.eq('is_active', true);
  const { data, error } = await q;
  if (error) return c.json({ error: 'load_failed', reason: error.message }, 500);
  return c.json({ warehouses: data ?? [] });
});

inventory.post('/warehouses', async (c) => {
  const sb = c.get('supabase');
  let body: Record<string, unknown>;
  try { body = (await c.req.json()) as Record<string, unknown>; } catch { return c.json({ error: 'invalid_json' }, 400); }
  const code = String(body.code ?? '').trim().toUpperCase();
  const name = String(body.name ?? '').trim();
  if (!code) return c.json({ error: 'code_required' }, 400);
  if (!name) return c.json({ error: 'name_required' }, 400);

  /* Company is REQUIRED here, not best-effort. `company_id: activeCompanyId(c)`
     sent `undefined` when unresolved, supabase-js dropped the key, and mig 0091's
     `DEFAULT <HOUZS id>` then stamped the row HOUZS — so a 2990 warehouse could
     be silently filed under Houzs instead of failing. Resolve or refuse. */
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);

  const rawType = typeof body.type === 'string' ? body.type.trim().toLowerCase() : '';
  const ALLOWED_TYPES = ['warehouse', 'showroom', 'display', 'service', 'others'] as const;
  const wantType: (typeof ALLOWED_TYPES)[number] | null =
    (ALLOWED_TYPES as readonly string[]).includes(rawType) ? (rawType as (typeof ALLOWED_TYPES)[number]) : null;
  const finalType: (typeof ALLOWED_TYPES)[number] =
    wantType ?? (body.isShowroom === true ? 'showroom' : 'warehouse');
  const finalIsShowroom = finalType === 'showroom' || body.isShowroom === true;

  const country = typeof body.country === 'string' && body.country.trim()
    ? body.country.trim() : null;
  const state = canonicalizeMyState((body.state as string | null | undefined) ?? null);
  const postcode = typeof body.postcode === 'string' && body.postcode.trim()
    ? body.postcode.trim() : null;
  const city = typeof body.city === 'string' && body.city.trim()
    ? body.city.trim() : null;

  const { data, error } = await sb.from('warehouses').insert({
    company_id: co.companyId,
    code, name,
    location: (body.location as string) ?? null,
    country, state, postcode, city,
    is_active: body.isActive === false ? false : true,
    is_default: body.isDefault === true,
    is_showroom: finalIsShowroom,
    venue_name: typeof body.venueName === 'string' && body.venueName.trim()
      ? body.venueName.trim() : null,
    type: finalType,
    stock_bucket: isStockBucket(body.stockBucket) ? body.stockBucket : null,
  }).select('id, code, name, location, country, state, postcode, city, is_active, is_default, is_showroom, venue_name, type, stock_bucket').single();
  if (error) {
    if (error.code === '23505') return c.json({ error: 'duplicate_code' }, 409);
    return c.json({ error: 'insert_failed', reason: error.message }, 500);
  }
  if (body.isDefault === true) {
    await scopeToCompanyId(
      sb.from('warehouses').update({ is_default: false })
        .eq('is_default', true).neq('id', (data as { id: string }).id),
      co.companyId,
    );
  }
  return c.json({ warehouse: data }, 201);
});

/* PATCH /warehouses/:id — update a warehouse, incl. promoting it to default.
 *
 * LEAK FIX (audit item 2), and this one was not hypothetical and needed no
 * id-guessing: it fired on a normal click. The single-default enforcement below
 * ran `UPDATE warehouses SET is_default = false WHERE is_default = true AND id
 * <> $1` with NO company predicate, so setting your own default DEMOTED THE
 * OTHER COMPANY'S DEFAULT. The other company then had no default warehouse, and
 * defaultWarehouseId() (a maybeSingle) started returning null — which is the
 * fallback GRN / DO / return / consignment posts rely on.
 *
 * Scoping the demote alone is not enough: if A could still PATCH B's warehouse
 * by id, A would promote B's row and the now-scoped demote would clear A's own
 * default — strictly worse. So the target row is scoped too.
 *
 * Exported for the route test (see postJournalEntryHandler for why). */
export const patchWarehouseHandler = async (c: any) => {
  const sb = c.get('supabase');
  const id = c.req.param('id');
  let body: Record<string, unknown>;
  try { body = (await c.req.json()) as Record<string, unknown>; } catch { return c.json({ error: 'invalid_json' }, 400); }
  const updates: Record<string, unknown> = {};
  if (typeof body.code === 'string')      updates.code = body.code.trim().toUpperCase();
  if (typeof body.name === 'string')      updates.name = body.name.trim();
  if (typeof body.location === 'string')  updates.location = body.location;
  if (body.country !== undefined) {
    const cn = typeof body.country === 'string' ? body.country.trim() : '';
    updates.country = cn || null;
  }
  if (body.state !== undefined) {
    updates.state = canonicalizeMyState((body.state as string | null | undefined) ?? null);
  }
  if (body.postcode !== undefined) {
    const p = typeof body.postcode === 'string' ? body.postcode.trim() : '';
    updates.postcode = p || null;
  }
  if (body.city !== undefined) {
    const cc = typeof body.city === 'string' ? body.city.trim() : '';
    updates.city = cc || null;
  }
  if (typeof body.isActive === 'boolean') updates.is_active = body.isActive;
  if (typeof body.isDefault === 'boolean') updates.is_default = body.isDefault;
  const ALLOWED_TYPES = ['warehouse', 'showroom', 'display', 'service', 'others'] as const;
  const rawType = typeof body.type === 'string' ? body.type.trim().toLowerCase() : null;
  const typedType = rawType && (ALLOWED_TYPES as readonly string[]).includes(rawType)
    ? (rawType as (typeof ALLOWED_TYPES)[number]) : null;
  if (typedType) {
    updates.type = typedType;
    updates.is_showroom = typedType === 'showroom';
  } else if (typeof body.isShowroom === 'boolean') {
    updates.is_showroom = body.isShowroom;
    updates.type = body.isShowroom ? 'showroom' : 'warehouse';
  }
  if (body.venueName !== undefined) {
    const v = typeof body.venueName === 'string' ? body.venueName.trim() : '';
    updates.venue_name = v || null;
  }
  if (body.stockBucket !== undefined) {
    if (body.stockBucket !== null && !isStockBucket(body.stockBucket)) {
      return c.json({ error: 'bad_stock_bucket', message: 'stockBucket must be customer, display, service or null (by type).' }, 400);
    }
    updates.stock_bucket = body.stockBucket;
  }
  if (Object.keys(updates).length === 0) return c.json({ error: 'no_changes' }, 400);

  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);

  const { data, error } = await scopeToCompanyId(
    sb.from('warehouses').update(updates).eq('id', id),
    co.companyId,
  ).select('id, code, name, location, country, state, postcode, city, is_active, is_default, is_showroom, venue_name, type, stock_bucket').maybeSingle();
  if (error) return c.json({ error: 'update_failed', reason: error.message }, 500);
  if (!data) return c.json(NOT_THIS_COMPANY, 404);
  if (updates.is_default === true) {
    await scopeToCompanyId(
      sb.from('warehouses').update({ is_default: false })
        .eq('is_default', true).neq('id', id),
      co.companyId,
    );
  }
  return c.json({ warehouse: data });
};

inventory.patch('/warehouses/:id', patchWarehouseHandler);

/* Task #121 — Hard DELETE of a warehouse. Used by the inline Warehouses
   table on /mfg-sales-orders/maintenance so a coordinator can drop a
   row they just typed by mistake. Postgres FKs from inventory_movements
   / lots / cogs reject the delete when there's referenced history;
   commander should toggle is_active=false via PATCH in that case. We
   surface the FK error so the UI can hint at deactivate instead.

   Scoped to the active company alongside the PATCH above. Not one of the two
   items this pass was sequenced for, but it is the same blind-id defect on the
   same table three lines away — company A could DELETE company B's warehouse —
   and scoping a delete can only ever refuse a cross-company write, never hide a
   company's own rows from itself. */
inventory.delete('/warehouses/:id', async (c) => {
  const sb = c.get('supabase');
  const id = c.req.param('id');
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  const { error } = await scopeToCompanyId(
    sb.from('warehouses').delete().eq('id', id),
    co.companyId,
  );
  if (error) {
    if (error.code === '23503') return c.json({ error: 'in_use', reason: error.message }, 409);
    return c.json({ error: 'delete_failed', reason: error.message }, 500);
  }
  return c.json({ ok: true });
});

export const listInventoryHandler = async (c: any) => {
  const sb = c.get('supabase');
  const warehouseId = c.req.query('warehouseId');
  const search = c.req.query('search');
  const category = c.req.query('category');
  const showAll = c.req.query('showAll') === 'true';

  const tableName = showAll ? 'v_inventory_all_skus' : 'inventory_balances';
  const cols = showAll
    ? 'warehouse_id, warehouse_code, warehouse_name, item_code, product_name, category, size_label, qty, last_movement_at, value_sen, main_supplier_code, main_supplier_name'
    : 'warehouse_id, item_code, variant_key, product_name, qty, last_movement_at';

  const s = search ? escapeForOr(search) : '';
  const { data, error } = await paginateAll((from, to) => {
    let q = sb.from(tableName).select(cols);
    if (warehouseId) q = q.eq('warehouse_id', warehouseId);
    if (s) q = q.or(`item_code.ilike.%${s}%,product_name.ilike.%${s}%`);
    if (showAll && category && category !== 'all') q = q.in('category', categoriesInGroup(category));
    // multi-company: BOTH reads are per-company now. inventory_balances has
    // carried company_id since mig 0084; the showAll SKU rollup
    // (v_inventory_all_skus) gained company_id in mig 0154, which also stopped
    // its product-by-warehouse cross join from pairing the two companies. Scope
    // EVERY read so showAll can no longer leak the other company's catalogue,
    // warehouses, on-hand qty, valuation or main supplier. scopeToCompany still
    // degrades to no predicate when the active company is unresolved
    // (pre-migration / cold-start), so single-company Houzs is unchanged.
    q = scopeToCompany(q, c);
    q = q.order('item_code').order('warehouse_id');
    return (showAll ? q : q.order('variant_key')).order('company_id').range(from, to);
  });
  if (error) {
    if (/relation .* does not exist/i.test(error.message) || /column .* does not exist/i.test(error.message)) {
      return c.json({ error: 'migration_pending', reason: 'Run the SCM inventory view migrations (including 0154, which adds company_id to v_inventory_all_skus) against Supabase.' }, 500);
    }
    return c.json({ error: 'load_failed', reason: error.message }, 500);
  }

  /* SCOPED like every other read in this handler. This one was missed: the
     balances above are scoped, but the warehouse master was not, so the response
     carried the OTHER company's warehouse codes, names and — the part that
     mattered — their warehouse UUIDs. Those ids are what POST /stock-transfers
     takes from a request body, so this read was the practical enabler for a
     cross-company stock movement. Same helper as GET /warehouses (:127). */
  const { data: whs } = await scopeToCompany(sb.from('warehouses')
    .select('id, code, name, is_consignment')
    .or('is_active.eq.true,is_consignment.eq.true'), c);
  return c.json({ balances: data ?? [], warehouses: whs ?? [] });
};

inventory.get('/', listInventoryHandler);
inventory.get('/valuation', inventoryValuationHandler);

async function deliveredReturnedBySoItem(
  sb: any,
  soItemIds: string[],
): Promise<{ deliveredBySoItem: Map<string, number>; returnedBySoItem: Map<string, number> }> {
  const deliveredBySoItem = new Map<string, number>();
  const returnedBySoItem = new Map<string, number>();
  if (soItemIds.length === 0) return { deliveredBySoItem, returnedBySoItem };

  const { data: doLines } = await chunkIn<{ id: string; so_item_id: string | null; qty: number; delivery_order_id: string }>(soItemIds, (batch, from, to) => sb
    .from('delivery_order_items')
    .select('id, so_item_id, qty, delivery_order_id')
    .in('so_item_id', batch)
    .order('id')
    .range(from, to));
  const doLineRows = (doLines ?? []) as Array<{ id: string; so_item_id: string | null; qty: number; delivery_order_id: string }>;
  const doIds = [...new Set(doLineRows.map((l) => l.delivery_order_id).filter(Boolean))];
  const activeDoIds = new Set<string>();
  const doLineToSoItem = new Map<string, string>();
  if (doIds.length > 0) {
    const { data: dos } = await chunkIn<{ id: string; status: string | null }>(doIds, (batch, from, to) =>
      sb.from('delivery_orders').select('id, status').in('id', batch).order('id').range(from, to));
    for (const d of (dos ?? []) as Array<{ id: string; status: string | null }>) {
      // A PRE-SHIP DO hasn't shipped and hasn't moved stock — excluding it
      // (like soDeliverableRemaining's LEAK GUARD) keeps its units in Reserved
      // so a free-to-sell KPI can't be inflated into over-sell. DRAFT *and*
      // LOADED: this read named only DRAFT until 2026-08-20. (DRs have no
      // DRAFT.)
      if (doCountsAsDelivered(d.status)) activeDoIds.add(d.id);
    }
  }
  for (const l of doLineRows) {
    if (!l.so_item_id || !activeDoIds.has(l.delivery_order_id)) continue;
    doLineToSoItem.set(l.id, l.so_item_id);
    deliveredBySoItem.set(l.so_item_id, (deliveredBySoItem.get(l.so_item_id) ?? 0) + Number(l.qty ?? 0));
  }

  const activeDoLineIds = [...doLineToSoItem.keys()];
  if (activeDoLineIds.length > 0) {
    const { data: drLines } = await chunkIn<{ do_item_id: string | null; qty_returned: number; delivery_return_id: string }>(activeDoLineIds, (batch, from, to) => sb
      .from('delivery_return_items')
      .select('do_item_id, qty_returned, delivery_return_id')
      .in('do_item_id', batch)
      .order('id')
      .range(from, to));
    const drLineRows = (drLines ?? []) as Array<{ do_item_id: string | null; qty_returned: number; delivery_return_id: string }>;
    const drIds = [...new Set(drLineRows.map((l) => l.delivery_return_id).filter(Boolean))];
    const activeDrIds = new Set<string>();
    if (drIds.length > 0) {
      const { data: drs } = await chunkIn<{ id: string; status: string | null }>(drIds, (batch, from, to) =>
        sb.from('delivery_returns').select('id, status').in('id', batch).order('id').range(from, to));
      for (const d of (drs ?? []) as Array<{ id: string; status: string | null }>) {
        if ((d.status ?? '').toUpperCase() !== 'CANCELLED') activeDrIds.add(d.id);
      }
    }
    for (const l of drLineRows) {
      if (!l.do_item_id || !activeDrIds.has(l.delivery_return_id)) continue;
      const soItemId = doLineToSoItem.get(l.do_item_id);
      if (!soItemId) continue;
      returnedBySoItem.set(soItemId, (returnedBySoItem.get(soItemId) ?? 0) + Number(l.qty_returned ?? 0));
    }
  }

  return { deliveredBySoItem, returnedBySoItem };
}

inventory.get('/products', async (c) => {
  const sb = c.get('supabase');
  const search = c.req.query('search');
  const category = c.req.query('category');
  const warehouseId = c.req.query('warehouseId') || null;

  const s = search ? escapeForOr(search) : '';
  const { data, error } = await paginateAll((from, to) => {
    let q = sb.from('v_inventory_product_totals').select('*');
    q = scopeToCompany(q, c);
    if (s) q = q.or(`item_code.ilike.%${s}%,product_name.ilike.%${s}%`);
    if (category && category !== 'all') q = q.in('category', categoriesInGroup(category));
    return q.order('item_code').order('company_id').range(from, to);
  });
  if (error) {
    if (/relation .* does not exist/i.test(error.message)) {
      return c.json({ error: 'migration_pending', reason: 'Run migrations 0050/0053/0054.' }, 500);
    }
    return c.json({ error: 'load_failed', reason: error.message }, 500);
  }

  const products = (data ?? []) as Array<Record<string, unknown>>;
  const codes = products.map((p) => String(p.item_code));
  const SO_DONE = new Set(['DELIVERED', 'INVOICED', 'CLOSED', 'CANCELLED']);
  const PO_LIVE = new Set(['SUBMITTED', 'PARTIALLY_RECEIVED']);
  const todayMY = new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);
  const plus = (n: number): string => {
    const d = new Date(`${todayMY}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + n);
    return d.toISOString().slice(0, 10);
  };
  const d30 = plus(30);

  const committedScheduled = new Map<string, number>();
  const unscheduled = new Map<string, number>();
  const incoming = new Map<string, number>();
  type IncPo = { po_number: string; eta: string | null; qty: number };
  const incomingPos = new Map<string, IncPo[]>();
  const oldestLot = new Map<string, string>();
  const whStock = new Map<string, number>();
  // OWNED value per item_code, summed from the open FIFO lots below (excluding
  // consignment-sourced lots). This OVERRIDES the value column in BOTH the
  // company-wide and warehouse-scoped cases so the list value never counts
  // consignment stock — matching the Stock Breakdown drawer's owned subtotal and
  // the Analytics figures (owner rule, BUG-HISTORY 2026-07-25).
  const ownedValueSen = new Map<string, number>();
  // OWNED qty per item_code (consignment lots excluded), so the list's avg
  // unit cost divides owned value by OWNED qty — not total_qty (which still
  // counts consignment units and would dilute the average) (owner 2026-07-25).
  const ownedQty = new Map<string, number>();
  const heldQty = new Map<string, number>();
  const heldValueSen = new Map<string, number>();
  const nonSellingQty = new Map<string, number>();

  if (codes.length > 0) {
    if (warehouseId) {
      const { data: bal, error: balErr } = await chunkIn(codes, (batch, from, to) => pgrestIn(scopeToCompany(sb
        .from('inventory_balances').select('item_code, qty'), c)
        .eq('warehouse_id', warehouseId), 'item_code', batch).order('item_code').order('warehouse_id').order('variant_key').order('company_id').range(from, to));
      if (balErr) {
        // eslint-disable-next-line no-console
        console.error('[inventory] warehouse balances read failed:', (balErr as { message?: unknown }).message ?? balErr);
      }
      for (const r of (bal ?? []) as Array<{ item_code: string; qty: number }>) {
        whStock.set(r.item_code, (whStock.get(r.item_code) ?? 0) + Number(r.qty ?? 0));
      }
    }

    const nonSellingIds = await loadNonSellingWarehouseIds(sb, c);
    const scopedNonSelling = warehouseId
      ? (nonSellingIds.has(warehouseId) ? [warehouseId] : [])
      : [...nonSellingIds];
    if (scopedNonSelling.length > 0) {
      const { data: nsBal, error: nsErr } = await chunkIn(codes, (batch, from, to) => pgrestIn(scopeToCompany(sb
        .from('inventory_balances').select('item_code, qty'), c)
        .in('warehouse_id', scopedNonSelling), 'item_code', batch).order('item_code').order('warehouse_id').order('variant_key').order('company_id').range(from, to));
      if (nsErr) {
        // eslint-disable-next-line no-console
        console.error('[inventory] non-selling balances read failed:', (nsErr as { message?: unknown }).message ?? nsErr);
      }
      for (const r of (nsBal ?? []) as Array<{ item_code: string; qty: number }>) {
        nonSellingQty.set(r.item_code, (nonSellingQty.get(r.item_code) ?? 0) + Number(r.qty ?? 0));
      }
    }

    const { data: demand, error: demandErr } = await chunkIn(codes, (batch, from, to) => {
      let dq = pgrestIn(scopeToCompany(sb
        .from('mfg_sales_order_items')
        .select('id, item_code, qty, warehouse_id, line_delivery_date, cancelled, so:mfg_sales_orders!inner(status, customer_delivery_date)'), c), 'item_code', batch)
        .eq('cancelled', false);
      if (warehouseId) dq = dq.eq('warehouse_id', warehouseId);
      return dq.order('id').range(from, to);
    });
    if (demandErr) {
      // eslint-disable-next-line no-console
      console.error('[inventory] SO demand read failed:', (demandErr as { message?: unknown }).message ?? demandErr);
    }
    const demandRows = ((demand ?? []) as Array<{ id: string; item_code: string; qty: number; line_delivery_date: string | null; so: { status: string; customer_delivery_date: string | null } | Array<{ status: string; customer_delivery_date: string | null }> | null }>)
      .map((r) => ({ id: r.id, item_code: r.item_code, qty: Number(r.qty ?? 0), line_delivery_date: r.line_delivery_date, so: Array.isArray(r.so) ? r.so[0] : r.so }))
      .filter((r) => r.so != null && !SO_DONE.has(r.so.status) && r.qty > 0);

    const { deliveredBySoItem, returnedBySoItem } = await deliveredReturnedBySoItem(sb, demandRows.map((r) => r.id));

    for (const r of demandRows) {
      const so = r.so!;
      const net = Math.max(0, r.qty - (deliveredBySoItem.get(r.id) ?? 0) + (returnedBySoItem.get(r.id) ?? 0));
      if (net <= 0) continue;
      const code = r.item_code;
      const dd = (r.line_delivery_date ?? so.customer_delivery_date)?.slice(0, 10);
      if (dd) committedScheduled.set(code, (committedScheduled.get(code) ?? 0) + net);
      else    unscheduled.set(code, (unscheduled.get(code) ?? 0) + net);
    }

    const { data: poItems, error: poErr } = await chunkIn(codes, (batch, from, to) => pgrestIn(scopeToCompany(sb
      .from('purchase_order_items')
      .select('item_code, qty, received_qty, delivery_date, supplier_delivery_date_2, supplier_delivery_date_3, supplier_delivery_date_4, warehouse_id, po:purchase_orders!inner(po_number, status, expected_at, supplier_delivery_date_2, supplier_delivery_date_3, supplier_delivery_date_4, purchase_location_id)'), c), 'item_code', batch).order('id').range(from, to));
    if (poErr) {
      // eslint-disable-next-line no-console
      console.error('[inventory] incoming PO lines read failed:', (poErr as { message?: unknown }).message ?? poErr);
    }
    for (const r of (poItems ?? []) as Array<{ item_code: string; qty: number; received_qty: number | null; delivery_date: string | null; supplier_delivery_date_2: string | null; supplier_delivery_date_3: string | null; supplier_delivery_date_4: string | null; warehouse_id: string | null; po: { po_number: string; status: string; expected_at: string | null; supplier_delivery_date_2: string | null; supplier_delivery_date_3: string | null; supplier_delivery_date_4: string | null; purchase_location_id: string | null } | Array<{ po_number: string; status: string; expected_at: string | null; supplier_delivery_date_2: string | null; supplier_delivery_date_3: string | null; supplier_delivery_date_4: string | null; purchase_location_id: string | null }> | null }>) {
      const po = Array.isArray(r.po) ? r.po[0] : r.po;
      if (!po || !PO_LIVE.has(po.status)) continue;
      const left = Number(r.qty ?? 0) - Number(r.received_qty ?? 0);
      if (left <= 0) continue;
      const poWh = r.warehouse_id ?? po.purchase_location_id ?? null;
      if (warehouseId && poWh !== warehouseId) continue;
      const rawEta = effectiveDelivery(r.delivery_date, r.supplier_delivery_date_2, r.supplier_delivery_date_3, r.supplier_delivery_date_4)
        ?? effectiveDelivery(po.expected_at, po.supplier_delivery_date_2, po.supplier_delivery_date_3, po.supplier_delivery_date_4)
        ?? null;
      const eta = rawEta ? rawEta.slice(0, 10) : null;
      if (!eta || eta > d30) continue;
      incoming.set(r.item_code, (incoming.get(r.item_code) ?? 0) + left);
      const arr = incomingPos.get(r.item_code) ?? [];
      const existing = arr.find((x) => x.po_number === po.po_number);
      if (existing) {
        existing.qty += left;
        if (eta && (!existing.eta || eta < existing.eta)) existing.eta = eta;
      } else {
        arr.push({ po_number: po.po_number, eta, qty: left });
      }
      incomingPos.set(r.item_code, arr);
    }

    const { data: lots, error: lotsErr } = await chunkIn(codes, (batch, from, to) => {
      let lq = pgrestIn(scopeToCompany(sb
        .from('v_inventory_lots_open')
        .select('item_code, received_at, qty_remaining, remaining_value_sen, source_doc_type, source_doc_no'), c), 'item_code', batch);
      if (warehouseId) lq = lq.eq('warehouse_id', warehouseId);
      return lq.order('received_at').order('id').range(from, to);
    });
    if (lotsErr) {
      // eslint-disable-next-line no-console
      console.error('[inventory] open lots read failed:', (lotsErr as { message?: unknown }).message ?? lotsErr);
    }
    for (const r of (lots ?? []) as Array<{ item_code: string; received_at: string | null; qty_remaining: number | null; remaining_value_sen: number | null; source_doc_type: string | null; source_doc_no: string | null }>) {
      if (!isConsignmentLotSource(r.source_doc_type, r.source_doc_no)) {
        ownedValueSen.set(r.item_code, (ownedValueSen.get(r.item_code) ?? 0) + Number(r.remaining_value_sen ?? 0));
        ownedQty.set(r.item_code, (ownedQty.get(r.item_code) ?? 0) + Number(r.qty_remaining ?? 0));
        if (r.received_at) {
          const cur = oldestLot.get(r.item_code);
          if (!cur || r.received_at < cur) oldestLot.set(r.item_code, r.received_at);
        }
      } else {
        heldQty.set(r.item_code, (heldQty.get(r.item_code) ?? 0) + Number(r.qty_remaining ?? 0));
        heldValueSen.set(r.item_code, (heldValueSen.get(r.item_code) ?? 0) + Number(r.remaining_value_sen ?? 0));
      }
    }
  }

  const enriched = products.map((p) => {
    const code = String(p.item_code);
    if (isServiceLine({ itemGroup: (p as { item_group?: string | null }).item_group ?? null,
                        category: (p as { category?: string | null }).category ?? null,
                        itemCode: code })) {
      return {
        ...p,
        total_qty: 0, total_value_sen: 0, owned_qty: 0, held_qty: 0,
        committed_scheduled: 0, unscheduled_qty: 0, reserved_total: 0,
        available_qty: 0, surplus_qty: 0,
        sellable_surplus_qty: 0, non_selling_qty: 0,
        incoming_qty: 0, incoming_pos: [],
        oldest_lot_at: null,
      };
    }
    /* ONE stock number, used by the column AND by the arithmetic below.
       ------------------------------------------------------------------
       These were two different numbers until 2026-08-05, and the row
       contradicted itself in public: the Stock column showed the LOT ledger
       (owned open lots) while `available` was computed from the MOVEMENT
       rollup, so a row could read "1 stock, +1 incoming, −2 scheduled → −1
       available". Owner: "明明一加一减二等于零,可是它却呈现出来是减一".

       Which ledger to stand on was settled with EVIDENCE, not preference.
       `reconcile-sku.mjs` walks the actual GRN receipts, DO shipments and
       returns for a SKU and states what the documents require. Run against the
       five drifting sofas on 2026-08-05, every one came back the same way:

         XAMMAR-1A(LHF)  documents 0   movement −1 WRONG   lots 0 matches
         XAMMAR-2A(RHF)  documents 1   movement  0 WRONG   lots 1 matches
         OMMBUC-1A(LHF)  documents 0   movement −1 WRONG   lots 0 matches
         OMMBUC-2A(RHF)  documents 0   movement −1 WRONG   lots 0 matches

       So the column was already reading the right side and the arithmetic the
       wrong one. Both now read the lots.

       THIS IS A COHERENCE FIX, NOT A RULING ON WHICH LEDGER IS RIGHT, and the
       distinction matters because the repo holds a direct counterexample.
       `plan-phantom-lots.mjs` opens by stating that for ITS three SKUs "the
       MOVEMENT ledger — the number the Inventory screen shows and MRP allocates
       from — is CORRECT on all of them, proven against the documents. The LOT
       ledger carries units that are not there." That was 2026-08-04, and it was
       equally evidence-backed.

       So neither ledger is universally correct, and no line of code here can
       decide which one is. What a row CAN do is stop contradicting itself: one
       number, shown and computed from. The Stock column already stood on the
       lots, so the arithmetic follows it there.

       `ledger_mismatch` below is the part that carries the uncertainty to the
       screen — it marks exactly the rows where either side may be wrong, so a
       planner reconciles instead of trusting. Hiding the disagreement behind
       whichever side we picked is how it survived this long. */
    const lotOwned = Math.round(ownedQty.get(code) ?? 0);
    const lotHeld = Math.round(heldQty.get(code) ?? 0);
    const stock = lotOwned + lotHeld;
    const movementStock = warehouseId ? (whStock.get(code) ?? 0) : Number(p.total_qty ?? 0);
    const value = Math.round(ownedValueSen.get(code) ?? 0);
    const committed = committedScheduled.get(code) ?? 0;
    const unsched = unscheduled.get(code) ?? 0;
    const inc = incoming.get(code) ?? 0;
    /* Arithmetic stands on OWNED only. `stock` (owned + held) is what the row
       DISPLAYS — the held suffix keeps consignment findable — but a held unit is
       somebody else's goods and must not read as available or spare. Owner,
       2026-07-25 and again 2026-08-05 when the one-number unification briefly
       let held leak into Available/Spare: "consignment 的东西怎么可以放进 my
       stocks 里面 … 你这样子我会以为我有货" / "好像显得我们还有过量". */
    const available = lotOwned + inc - committed;
    const pos = (incomingPos.get(code) ?? []).slice().sort((a, b) => byDateAsc(a.eta, b.eta));
    return {
      ...p,
      total_qty:           stock,
      total_value_sen:     value,
      owned_qty:           lotOwned,
      held_qty:            lotHeld,
      held_value_sen:      Math.round(heldValueSen.get(code) ?? 0),
      movement_qty:        movementStock,
      ledger_mismatch:     movementStock !== stock,
      committed_scheduled: committed,
      unscheduled_qty:     unsched,
      reserved_total:      committed + unsched,
      available_qty:       available,
      surplus_qty:         available - unsched,
      /* Held is already out of `available`, and the non-selling balance COUNTS
         those held units (they stand in the showroom), so subtract only the
         OWNED portion parked in non-selling warehouses — else held would be
         removed twice and a real dead-stock candidate could hide. */
      sellable_surplus_qty: Math.max(0, (available - unsched) - Math.max(0, (nonSellingQty.get(code) ?? 0) - lotHeld)),
      non_selling_qty:     nonSellingQty.get(code) ?? 0,
      incoming_qty:        inc,
      incoming_pos:        pos,
      oldest_lot_at:       oldestLot.get(code) ?? null,
    };
  });
  const out = warehouseId
    ? enriched.filter((r) => (r.total_qty as number) !== 0 || r.incoming_qty > 0 || r.reserved_total > 0)
    : enriched;
  return c.json({ products: out });
});

function byDateAsc(a: string | null, b: string | null): number {
  if (a === b) return 0;
  if (a == null) return 1;
  if (b == null) return -1;
  return a < b ? -1 : 1;
}

inventory.get('/breakdown/:itemCode', async (c) => {
  const sb = c.get('supabase');
  const itemCode = c.req.param('itemCode');

  const { data: bal, error: balErr } = await sb.from('inventory_balances')
    .select('warehouse_id, variant_key, qty, last_movement_at')
    .eq('item_code', itemCode)
    .eq('company_id', activeCompanyId(c));
  if (balErr) {
    if (/relation .* does not exist/i.test(balErr.message) || /column .* does not exist/i.test(balErr.message)) {
      return c.json({ error: 'migration_pending', reason: 'Run migration 0095 against Supabase.' }, 500);
    }
    return c.json({ error: 'load_failed', reason: balErr.message }, 500);
  }
  // OWNED value per (warehouse, variant) from the OPEN LOTS, excluding consignment-
  // sourced lots (owner rule, BUG-HISTORY 2026-07-25) — NOT the raw v_inventory_value,
  // which sums every lot including consignment. This keeps a variant row's value in
  // the list expansion / Stock Card consistent with the SKU-row total and the drawer:
  // the ONE classifier isConsignmentLotSource + the ONE basis remaining_value_sen
  // (= qty_remaining * unit_cost_sen). Bounded — single product, one query.
  const { data: lots } = await scopeToCompany(sb.from('v_inventory_lots_open')
    .select('warehouse_id, variant_key, remaining_value_sen, source_doc_type, source_doc_no')
    .eq('item_code', itemCode), c);
  const { data: whs } = await sb.from('warehouses').select('id, code, name, is_consignment');

  const whMap = new Map((whs ?? []).map((w: { id: string; code: string; name: string; is_consignment: boolean | null }) => [w.id, w]));
  const valMap = new Map<string, number>();
  for (const l of (lots ?? []) as Array<{ warehouse_id: string; variant_key: string | null; remaining_value_sen: number | null; source_doc_type: string | null; source_doc_no: string | null }>) {
    if (isConsignmentLotSource(l.source_doc_type, l.source_doc_no)) continue;
    const k = `${l.warehouse_id}|${l.variant_key ?? ''}`;
    valMap.set(k, (valMap.get(k) ?? 0) + Number(l.remaining_value_sen ?? 0));
  }
  const balances = ((bal ?? []) as Array<{ warehouse_id: string; variant_key: string | null; qty: number; last_movement_at: string | null }>)
    .map((b) => {
      const vk = b.variant_key ?? '';
      const w = whMap.get(b.warehouse_id) as { code: string; name: string; is_consignment: boolean | null } | undefined;
      return {
        warehouse_id: b.warehouse_id,
        warehouse_code: w?.code ?? null,
        warehouse_name: w?.name ?? null,
        is_consignment: !!w?.is_consignment,
        variant_key: vk,
        item_code: itemCode,
        qty: Number(b.qty ?? 0),
        value_sen: valMap.get(`${b.warehouse_id}|${vk}`) ?? 0,
        last_movement_at: b.last_movement_at ?? null,
      };
    });
  await enrichVariantKeyRowsWithFabricSupplierCode(sb, c, balances);
  return c.json({ balances });
});

inventory.get('/movements', async (c) => {
  const sb = c.get('supabase');
  const warehouseId = c.req.query('warehouseId');
  const itemCode = c.req.query('itemCode');
  const docType = c.req.query('docType');
  const dateFrom = c.req.query('dateFrom');
  const dateTo = c.req.query('dateTo');
  const limit = Math.min(500, Number(c.req.query('limit') ?? 200));

  let q = sb.from('inventory_movements')
    .select('id, movement_type, warehouse_id, item_code, product_name, qty, unit_cost_sen, total_cost_sen, source_doc_type, source_doc_id, source_doc_no, reason_code, notes, performed_by, created_at')
    .order('created_at', { ascending: false })
    .limit(limit);
  if (warehouseId) q = q.eq('warehouse_id', warehouseId);
  if (itemCode) q = q.eq('item_code', itemCode);
  if (docType) q = q.eq('source_doc_type', docType);
  if (dateFrom) q = q.gte('created_at', dateFrom);
  if (dateTo) q = q.lte('created_at', `${dateTo}T23:59:59Z`);
  q = scopeToCompany(q, c);

  const { data, error } = await q;
  if (error) return c.json({ error: 'load_failed', reason: error.message }, 500);
  const movements = (data ?? []) as Array<Record<string, unknown>>;
  return c.json({ movements: canViewScmFinance(c) ? movements : stripInventoryFinance(movements) });
});

export const inventoryLotsHandler = async (
  c: Context<{ Bindings: Env; Variables: Variables }>,
) => {
  const sb = c.get('supabase');
  const itemCode = c.req.param('itemCode');
  const warehouseId = c.req.query('warehouseId');
  const includeClosed = c.req.query('includeClosed') === 'true';

  const tbl = includeClosed ? 'inventory_lots' : 'v_inventory_lots_open';
  let q = sb.from(tbl).select('*').eq('item_code', itemCode);
  if (warehouseId) q = q.eq('warehouse_id', warehouseId);
  q = scopeToCompany(q, c);
  const { data, error } = await q.order('received_at', { ascending: true });
  if (error) return c.json({ error: 'load_failed', reason: error.message }, 500);
  /* Every lot says whether it is CONSIGNMENT — stock in our warehouse that the
     supplier still owns. Classified by SOURCE, never by the warehouse flag (a PC
     Receive mis-posted into a normal warehouse is still not ours), by the same
     one classifier `/breakdown/:itemCode` skips on and `/reservations` stamps.
     It was the only lot feed that did not say, so its one consumer — the desktop
     Stock Card — valued the supplier's goods as ours while the per-warehouse
     table directly underneath, fed by /breakdown, excluded them. */
  const lots = (data ?? []).map((l: Record<string, unknown>) => ({
    ...l,
    is_consignment: isConsignmentLotSource(
      l.source_doc_type as string | null, l.source_doc_no as string | null,
    ),
  })) as Array<Record<string, unknown>>;
  return c.json({ lots: canViewScmFinance(c) ? lots : stripInventoryFinance(lots) });
};
inventory.get('/lots/:itemCode', inventoryLotsHandler);

inventory.get('/batches', async (c) => {
  const sb = c.get('supabase');
  const warehouseId = c.req.query('warehouseId');
  const itemCode = c.req.query('itemCode');

  let q = sb.from('v_inventory_lots_open')
    .select('warehouse_id, batch_no, item_code, variant_key, product_name, qty_remaining, unit_cost_sen, received_at')
    .not('batch_no', 'is', null)
    .gt('qty_remaining', 0);
  q = scopeToCompany(q, c);
  if (warehouseId) q = q.eq('warehouse_id', warehouseId);
  const { data: lots, error } = await q.order('received_at', { ascending: true });
  if (error) return c.json({ error: 'load_failed', reason: error.message }, 500);

  type Lot = {
    warehouse_id: string; batch_no: string; item_code: string;
    variant_key: string | null; product_name: string | null;
    qty_remaining: number; unit_cost_sen: number | null; received_at: string | null;
  };
  const rows = (lots ?? []) as Lot[];

  const { data: whs } = await sb.from('warehouses').select('id, code, name');
  const whName = new Map<string, string>();
  for (const w of (whs ?? []) as Array<{ id: string; code: string | null; name: string | null }>) {
    const label = warehouseLabel(w);
    if (label) whName.set(w.id, label);
  }

  const batchNos = [...new Set(rows.map((r) => r.batch_no))];
  const supplierByPo = new Map<string, { id: string | null; name: string | null }>();
  if (batchNos.length > 0) {
    const { data: pos } = await sb.from('purchase_orders')
      .select('po_number, supplier_id, suppliers(name)')
      .in('po_number', batchNos);
    for (const p of (pos ?? []) as unknown as Array<{ po_number: string; supplier_id: string | null; suppliers: { name: string | null } | { name: string | null }[] | null }>) {
      const sup = Array.isArray(p.suppliers) ? (p.suppliers[0] ?? null) : p.suppliers;
      supplierByPo.set(p.po_number, { id: p.supplier_id ?? null, name: sup?.name ?? null });
    }
  }

  type Component = {
    itemCode: string; variantKey: string | null; productName: string | null;
    qtyRemaining: number; unitCostSen: number; receivedAt: string | null;
  };
  type Batch = {
    warehouseId: string; warehouseName: string | null; batchNo: string;
    supplierId: string | null; supplierName: string | null;
    receivedAt: string | null; totalRemaining: number; components: Component[];
  };
  const byBatch = new Map<string, Batch>();
  for (const r of rows) {
    const key = `${r.warehouse_id}|${r.batch_no}`;
    let b = byBatch.get(key);
    if (!b) {
      const sup = supplierByPo.get(r.batch_no) ?? { id: null, name: null };
      b = {
        warehouseId: r.warehouse_id,
        warehouseName: whName.get(r.warehouse_id) ?? null,
        batchNo: r.batch_no,
        supplierId: sup.id,
        supplierName: sup.name,
        receivedAt: r.received_at,
        totalRemaining: 0,
        components: [],
      };
      byBatch.set(key, b);
    }
    const existing = b.components.find((c2) => c2.itemCode === r.item_code && (c2.variantKey ?? '') === (r.variant_key ?? ''));
    if (existing) {
      existing.qtyRemaining += r.qty_remaining;
    } else {
      b.components.push({
        itemCode: r.item_code,
        variantKey: r.variant_key,
        productName: r.product_name,
        qtyRemaining: r.qty_remaining,
        unitCostSen: Number(r.unit_cost_sen ?? 0),
        receivedAt: r.received_at,
      });
    }
    b.totalRemaining += r.qty_remaining;
    if (r.received_at && (!b.receivedAt || r.received_at < b.receivedAt)) b.receivedAt = r.received_at;
  }

  let batches = [...byBatch.values()];
  if (itemCode) batches = batches.filter((b) => b.components.some((c2) => c2.itemCode === itemCode));
  batches.sort((a, b) => (a.receivedAt ?? '').localeCompare(b.receivedAt ?? ''));

  const allComponents = batches.flatMap((b) => b.components as unknown as Array<Record<string, unknown>>);
  await enrichVariantKeyRowsWithFabricSupplierCode(sb, c, allComponents, 'variantKey');

  return c.json({ batches });
});

inventory.get('/cogs', async (c) => {
  if (!canViewScmFinance(c)) {
    return c.json({ error: 'forbidden', message: "You don't have permission to see cost of goods sold." }, 403);
  }
  const sb = c.get('supabase');
  const warehouseId = c.req.query('warehouseId');
  const itemCode = c.req.query('itemCode');
  const from = c.req.query('from');
  const to = c.req.query('to');

  const { data, error } = await paginateAll((pFrom, pTo) => {
    let q = sb.from('v_cogs_entries').select('*');
    q = scopeToCompany(q, c);
    if (warehouseId) q = q.eq('warehouse_id', warehouseId);
    if (itemCode) q = q.eq('item_code', itemCode);
    if (from) q = q.gte('consumed_at', from);
    if (to)   q = q.lte('consumed_at', `${to}T23:59:59Z`);
    return q.order('id').range(pFrom, pTo);
  });
  if (error) return c.json({ error: 'load_failed', reason: error.message }, 500);
  return c.json({ cogs: data ?? [] });
});

inventory.get('/value', async (c) => {
  if (!canViewScmFinance(c)) {
    return c.json({ error: 'forbidden', message: "You don't have permission to see inventory valuation." }, 403);
  }
  const sb = c.get('supabase');
  const warehouseId = c.req.query('warehouseId');
  const { data, error } = await paginateAll((from, to) => {
    let q = sb.from('v_inventory_value').select('*');
    q = scopeToCompany(q, c);
    if (warehouseId) q = q.eq('warehouse_id', warehouseId);
    return q.order('item_code').order('warehouse_id').order('variant_key').order('company_id').order('product_name').range(from, to);
  });
  if (error) return c.json({ error: 'load_failed', reason: error.message }, 500);
  return c.json({ value: data ?? [] });
});

inventory.get('/analytics', async (c) => {
  const sb = c.get('supabase');
  const warehouseId = c.req.query('warehouseId');
  const days = Math.max(1, Math.min(365, Math.round(Number(c.req.query('days') ?? 90)) || 90));
  const nowMs = Date.now();
  const cutoffIso = new Date(nowMs - days * 86_400_000).toISOString();

  const { data: lots, error: lotsErr } = await paginateAll((from, to) => {
    let lotsQ = sb.from('v_inventory_lots_open')
      .select('item_code, product_name, qty_remaining, remaining_value_sen, received_at, warehouse_id, source_doc_type, source_doc_no');
    lotsQ = scopeToCompany(lotsQ, c);
    if (warehouseId) lotsQ = lotsQ.eq('warehouse_id', warehouseId);
    return lotsQ.order('received_at').order('id').range(from, to);
  });
  if (lotsErr) return c.json({ error: 'load_failed', reason: lotsErr.message }, 500);

  const { data: cogs, error: cogsErr } = await paginateAll((from, to) => {
    let cogsQ = sb.from('v_cogs_entries')
      .select('item_code, total_cost_sen, consumed_at, warehouse_id');
    cogsQ = scopeToCompany(cogsQ, c);
    if (warehouseId) cogsQ = cogsQ.eq('warehouse_id', warehouseId);
    return cogsQ.order('id').range(from, to);
  });
  if (cogsErr) return c.json({ error: 'load_failed', reason: cogsErr.message }, 500);

  const lotRows = lots ?? [];
  const cogsRows = cogs ?? [];

  const nonSellingWh = await loadNonSellingWarehouseIds(sb, c);

  const BUCKETS = [
    { key: '0-30', label: '0–30 days', max: 30 },
    { key: '31-60', label: '31–60 days', max: 60 },
    { key: '61-90', label: '61–90 days', max: 90 },
    { key: '91-180', label: '91–180 days', max: 180 },
    { key: '180+', label: '180+ days', max: Infinity },
  ];
  const aging = BUCKETS.map((b) => ({ key: b.key, label: b.label, qty: 0, valueSen: 0 }));
  const prod = new Map<string, { name: string; qty: number; valueSen: number }>();
  const sellable = new Map<string, { name: string; qty: number; valueSen: number }>();
  let totalValueSen = 0;
  for (const l of lotRows) {
    if (isConsignmentLotSource(l.source_doc_type as string | null, l.source_doc_no as string | null)) continue;
    const ageDays = (nowMs - new Date(l.received_at as string).getTime()) / 86_400_000;
    const idx = BUCKETS.findIndex((b) => ageDays <= b.max);
    const bucket = aging[idx < 0 ? aging.length - 1 : idx];
    const qty = Number(l.qty_remaining ?? 0);
    const val = Number(l.remaining_value_sen ?? 0);
    if (bucket) { bucket.qty += qty; bucket.valueSen += val; }
    totalValueSen += val;
    const code = String(l.item_code ?? '');
    const p = prod.get(code) ?? { name: String(l.product_name ?? code), qty: 0, valueSen: 0 };
    p.qty += qty; p.valueSen += val;
    prod.set(code, p);

    if (!nonSellingWh.has(String(l.warehouse_id ?? ''))) {
      const s = sellable.get(code) ?? { name: String(l.product_name ?? code), qty: 0, valueSen: 0 };
      s.qty += qty; s.valueSen += val;
      sellable.set(code, s);
    }
  }

  const trailingCogs = new Map<string, number>();
  const lastSold = new Map<string, string>();
  let trailingCogsTotal = 0;
  for (const e of cogsRows) {
    const code = String(e.item_code ?? '');
    const at = String(e.consumed_at ?? '');
    const prev = lastSold.get(code);
    if (!prev || at > prev) lastSold.set(code, at);
    if (at >= cutoffIso) {
      const v = Number(e.total_cost_sen ?? 0);
      trailingCogs.set(code, (trailingCogs.get(code) ?? 0) + v);
      trailingCogsTotal += v;
    }
  }

  const annualizedCogs = trailingCogsTotal * (365 / days);
  const turns = totalValueSen > 0 ? annualizedCogs / totalValueSen : 0;
  const daysOnHand = trailingCogsTotal > 0 ? (totalValueSen * days) / trailingCogsTotal : null;

  const deadStock = [...sellable.entries()]
    .filter(([code]) => !(trailingCogs.get(code) ?? 0))
    .map(([code, p]) => ({
      item_code: code, product_name: p.name, qty: p.qty, valueSen: p.valueSen,
      lastSoldAt: lastSold.get(code) ?? null,
    }))
    .sort((a, b) => b.valueSen - a.valueSen);

  const codes = new Set<string>([...prod.keys(), ...trailingCogs.keys()]);
  const ranked = [...codes]
    .map((code) => ({
      item_code: code,
      product_name: prod.get(code)?.name ?? code,
      cogsSen: trailingCogs.get(code) ?? 0,
      onHandValueSen: prod.get(code)?.valueSen ?? 0,
    }))
    .sort((a, b) => b.cogsSen - a.cogsSen);
  const summary = { A: { count: 0, valueSen: 0 }, B: { count: 0, valueSen: 0 }, C: { count: 0, valueSen: 0 } };
  let cum = 0;
  const abcItems = ranked.map((r) => {
    cum += r.cogsSen;
    const cumPct = trailingCogsTotal > 0 ? (cum / trailingCogsTotal) * 100 : 100;
    const cls: 'A' | 'B' | 'C' = cumPct <= 80 ? 'A' : cumPct <= 95 ? 'B' : 'C';
    summary[cls].count += 1;
    summary[cls].valueSen += r.onHandValueSen;
    return { ...r, cumPct, class: cls };
  });

  return c.json({
    asOf: new Date(nowMs).toISOString(),
    windowDays: days,
    totalValueSen,
    distinctSkus: prod.size,
    aging,
    turnover: { trailingCogsSen: trailingCogsTotal, annualizedTurns: turns, daysOnHand },
    deadStock,
    abc: { items: abcItems, summary },
  });
});

inventory.get('/reconcile', async (c) => {
  const sb = c.get('supabase');
  try {
    /* PER-COMPANY, and it has to be typed out. reconcile-ledger.ts documents
       exactly two modes — "when a companyId is given (operator-facing
       /reconcile, which is per-company)" and "when omitted (System Health's
       cross-company integrity count)" — and tests/reconcileLedgerScope.test.ts
       pins the per-company mode in both directions after company A's report
       listed company B's PC-Return numbers. That fix was tested at the function
       and never wired here: this call passed no company at all, so the
       operator-facing report had been running in System Health's cross-company
       mode. Found 2026-08-13 by audit:decision-params, when the parameter
       stopped being omissible. */
    return c.json(await reconcileLedger(sb, activeCompanyId(c)));
  } catch (e: any) {
    return c.json({ error: 'load_failed', reason: e?.message ?? 'reconcile failed' }, 500);
  }
});

inventory.get('/buckets/:itemCode', async (c) => {
  const sb = c.get('supabase');
  const itemCode = c.req.param('itemCode');
  const warehouseId = c.req.query('warehouseId');

  let q = sb.from('v_inventory_lots_open')
    .select('warehouse_id, variant_key, batch_no, product_name, qty_remaining')
    .eq('item_code', itemCode);
  q = scopeToCompany(q, c);
  if (warehouseId) q = q.eq('warehouse_id', warehouseId);
  const { data, error } = await q;
  if (error) return c.json({ error: 'load_failed', reason: error.message }, 500);

  type Lot = {
    warehouse_id: string; variant_key: string | null; batch_no: string | null;
    product_name: string | null; qty_remaining: number | null;
  };
  const byBucket = new Map<string, {
    warehouse_id: string; variant_key: string; batch_no: string | null;
    product_name: string | null; qty: number;
  }>();
  for (const l of (data ?? []) as Lot[]) {
    const vk = l.variant_key ?? '';
    const bn = l.batch_no ?? null;
    const key = `${l.warehouse_id}|${vk}|${bn ?? ''}`;
    const cur = byBucket.get(key);
    if (cur) cur.qty += Number(l.qty_remaining ?? 0);
    else byBucket.set(key, { warehouse_id: l.warehouse_id, variant_key: vk, batch_no: bn, product_name: l.product_name, qty: Number(l.qty_remaining ?? 0) });
  }
  const buckets = [...byBucket.values()]
    .filter((b) => b.qty > 0)
    .sort((a, b) => (a.batch_no ?? '').localeCompare(b.batch_no ?? '') || a.variant_key.localeCompare(b.variant_key));
  return c.json({ buckets });
});

inventory.get('/reservations', async (c) => {
  const sb = c.get('supabase');
  const warehouseId = c.req.query('warehouseId');
  const itemCode = c.req.query('itemCode');

  const { data: lotRows, error: lotErr } = await paginateAll<{
    id: string; item_code: string; product_name: string | null; variant_key: string | null;
    warehouse_id: string; batch_no: string | null; qty_remaining: number | null;
    unit_cost_sen: number | null; received_at: string | null;
    source_doc_type: string | null; source_doc_no: string | null;
  }>((from, to) => {
    let q = sb.from('v_inventory_lots_open')
      .select('id, item_code, product_name, variant_key, warehouse_id, batch_no, qty_remaining, unit_cost_sen, received_at, source_doc_type, source_doc_no')
      .gt('qty_remaining', 0);
    q = scopeToCompany(q, c);
    if (warehouseId) q = q.eq('warehouse_id', warehouseId);
    if (itemCode) q = q.eq('item_code', itemCode);
    return q.order('received_at', { ascending: true }).order('id').range(from, to);
  });
  if (lotErr) return c.json({ error: 'load_failed', reason: lotErr.message }, 500);
  const lots = lotRows ?? [];

  const grnNos = [...new Set(
    lots
      .filter((l) => (l.source_doc_type ?? '').toUpperCase() === 'GRN')
      .map((l) => l.source_doc_no)
      .filter((n): n is string => !!n),
  )];
  const grnToPoNo = new Map<string, string>();
  if (grnNos.length > 0) {
    const { data: grnRows } = await chunkIn<{ grn_number: string; purchase_order_id: string | null }>(
      grnNos,
      (batch, from, to) => scopeToCompany(sb
        .from('grns').select('grn_number, purchase_order_id'), c)
        .in('grn_number', batch).order('grn_number').range(from, to),
    );
    const poIds = [...new Set(
      (grnRows ?? [])
        .map((g) => g.purchase_order_id)
        .filter((x): x is string => !!x),
    )];
    const poNoById = new Map<string, string>();
    if (poIds.length > 0) {
      const { data: poRows } = await chunkIn<{ id: string; po_number: string | null }>(
        poIds,
        (batch, from, to) => scopeToCompany(sb
          .from('purchase_orders').select('id, po_number'), c)
          .in('id', batch).order('id').range(from, to),
      );
      for (const p of poRows ?? []) {
        if (p.po_number) poNoById.set(p.id, p.po_number);
      }
    }
    for (const g of grnRows ?? []) {
      const po = g.purchase_order_id ? poNoById.get(g.purchase_order_id) : undefined;
      if (po) grnToPoNo.set(g.grn_number, po);
    }
  }

  const SO_DONE = new Set(['DELIVERED', 'INVOICED', 'CLOSED', 'CANCELLED', 'SHIPPED']);
  type SoJoin = {
    created_at: string | null; status: string | null;
    customer_delivery_date?: string | null; amended_delivery_date?: string | null;
  };
  type ReadyLine = {
    id: string; doc_no: string; item_code: string; item_group: string | null;
    variants: VariantAttrs | null; warehouse_id: string | null;
    stock_qty_ready: number | null; allocated_batch_no?: string | null;
    so: SoJoin | SoJoin[] | null;
  };
  const READY_SELECT = 'id, doc_no, item_code, item_group, variants, warehouse_id, stock_qty_ready, allocated_batch_no, so:mfg_sales_orders!inner(created_at, status, customer_delivery_date, amended_delivery_date)';
  const READY_SELECT_NOBATCH = 'id, doc_no, item_code, item_group, variants, warehouse_id, stock_qty_ready, so:mfg_sales_orders!inner(created_at, status, customer_delivery_date, amended_delivery_date)';
  let readyRows: ReadyLine[] = [];
  {
    const pull = (select: string) => paginateAll<ReadyLine>((from, to) => scopeToCompany(sb
      .from('mfg_sales_order_items')
      .select(select)
      .eq('stock_status', 'READY')
      .eq('cancelled', false), c)
      .order('id')
      .range(from, to) as unknown as PromiseLike<{ data: ReadyLine[] | null; error: { message: string; code?: string } | null }>);
    let res = await pull(READY_SELECT);
    if (res.error && /allocated_batch_no|column .* does not exist/i.test(res.error.message ?? '')) {
      res = await pull(READY_SELECT_NOBATCH);
    }
    if (res.error) return c.json({ error: 'load_failed', reason: res.error.message }, 500);
    readyRows = (res.data ?? []).filter((r) => {
      const so = Array.isArray(r.so) ? r.so[0] : r.so;
      return so != null && !SO_DONE.has((so.status ?? '').toUpperCase());
    });
  }

  type Claim = { docNo: string; soCreatedAt: string | null; qtyReady: number; deliveryDate: string | null; viaBatch: boolean };
  const byBatch = new Map<string, Claim[]>();
  const byBucket = new Map<string, Claim[]>();
  for (const r of readyRows) {
    const so = Array.isArray(r.so) ? r.so[0] : r.so;
    const deliveryDate = so ? effectiveSoDelivery(so) : null;
    const bn = r.allocated_batch_no ?? null;
    const claim: Claim = { docNo: r.doc_no, soCreatedAt: so?.created_at ?? null, qtyReady: Number(r.stock_qty_ready ?? 0), deliveryDate, viaBatch: Boolean(bn) };
    if (bn) {
      const k = `${bn}|${r.item_code}`;
      (byBatch.get(k) ?? byBatch.set(k, []).get(k)!).push(claim);
    }
    const vk = computeVariantKey(r.item_group ?? null, r.variants ?? null);
    const bk = `${r.warehouse_id ?? ''}|${r.item_code}|${vk}`;
    (byBucket.get(bk) ?? byBucket.set(bk, []).get(bk)!).push(claim);
  }

  const { data: whs } = await sb.from('warehouses').select('id, code, name');
  const whMap = new Map((whs ?? []).map((w: { id: string; code: string; name: string }) => [w.id, w]));

  const lotCodes = [...new Set(lots.map((l) => l.item_code).filter(Boolean))];
  const categoryByCode = new Map<string, string | null>();
  if (lotCodes.length > 0) {
    const { data: prods, error: prodErr } = await chunkIn(lotCodes, (batch, from, to) => pgrestIn(scopeToCompany(sb
      .from('mfg_products').select('code, category'), c), 'code', batch).order('code').order('company_id').range(from, to));
    if (prodErr) {
      // eslint-disable-next-line no-console
      console.error('[inventory] lot-code category read failed:', (prodErr as { message?: unknown }).message ?? prodErr);
    }
    for (const p of (prods ?? []) as Array<{ code: string; category: string | null }>) {
      categoryByCode.set(p.code, p.category ?? null);
    }
  }

  const assignedByLotId = new Map<string, {
    assigned: number; free: number;
    claims: Array<{ doc_no: string; delivery_date: string | null; qty: number }>;
  }>();
  try {
    const mrp = await computeMrp(sb, {
      catFilter: null,
      whFilter: null,
      includeUndated: true,
      companyId: activeCompanyId(c),
      leadBuffers: await loadLeadBuffers(c.env.DB),
    });
    const stockAsg = mrpStockAssignment(mrp);
    const lotsByBucket = new Map<string, typeof lots>();
    for (const l of lots) {
      const k = stockAssignmentKey(l.warehouse_id, l.item_code, l.variant_key ?? '');
      (lotsByBucket.get(k) ?? lotsByBucket.set(k, []).get(k)!).push(l);
    }
    for (const [k, bucketLots] of lotsByBucket.entries()) {
      const asg = stockAsg.get(k);
      const splits = distributeAssignedToLots(
        bucketLots.map((l) => Number(l.qty_remaining ?? 0)),
        asg?.assigned ?? 0,
        (asg?.claims ?? []).map((cl) => ({ soDocNo: cl.soDocNo, deliveryDate: cl.deliveryDate, qty: cl.qty })),
      );
      bucketLots.forEach((l, i) => {
        const s = splits[i];
        if (!s) return;
        assignedByLotId.set(l.id, {
          assigned: s.assignedQty,
          free: s.freeQty,
          claims: s.assignedTo.map((a) => ({ doc_no: a.soDocNo, delivery_date: a.deliveryDate, qty: a.qty })),
        });
      });
    }
  } catch (e) {
    // eslint-disable-next-line no-console
    console.error('[inventory] reservations MRP assignment failed (degraded to all-free):', e instanceof Error ? e.message : e);
  }

  const reservations = lots.map((l) => {
    const vk = l.variant_key ?? '';
    const bucketClaims = byBucket.get(`${l.warehouse_id}|${l.item_code}|${vk}`) ?? [];
    const claims = l.batch_no
      ? [...(byBatch.get(`${l.batch_no}|${l.item_code}`) ?? []), ...bucketClaims.filter((cl) => !cl.viaBatch)]
      : bucketClaims;
    const byDoc = new Map<string, Claim>();
    for (const cl of claims) {
      const cur = byDoc.get(cl.docNo);
      if (cur) cur.qtyReady += cl.qtyReady;
      else byDoc.set(cl.docNo, { ...cl });
    }
    const reservedBy = [...byDoc.values()].sort((a, b) => (a.soCreatedAt ?? '').localeCompare(b.soCreatedAt ?? ''));
    const reservedSince = reservedBy.length > 0 ? reservedBy[0].soCreatedAt : null;
    const w = whMap.get(l.warehouse_id);
    const isConsignment = isConsignmentLotSource(l.source_doc_type, l.source_doc_no);
    const qtyRemaining = Number(l.qty_remaining ?? 0);
    const mrpAsg = assignedByLotId.get(l.id);
    const assignedQty = mrpAsg?.assigned ?? 0;
    const freeQty = mrpAsg ? mrpAsg.free : qtyRemaining;
    const category = categoryByCode.get(l.item_code) ?? null;
    return {
      id: l.id,
      warehouse_id: l.warehouse_id,
      warehouse_code: w?.code ?? null,
      warehouse_name: w?.name ?? null,
      item_code: l.item_code,
      product_name: l.product_name,
      variant_key: vk,
      batch_no: l.batch_no,
      qty_remaining: Number(l.qty_remaining ?? 0),
      unit_cost_sen: Number(l.unit_cost_sen ?? 0),
      received_at: l.received_at,
      source_doc_type: l.source_doc_type ?? null,
      source_doc_no: l.source_doc_no ?? null,
      source_po_no: (l.source_doc_type ?? '').toUpperCase() === 'GRN' && l.source_doc_no
        ? (grnToPoNo.get(l.source_doc_no) ?? null)
        : null,
      is_consignment: isConsignment,
      status: reservedBy.length > 0 || assignedQty > 0 ? 'RESERVED' : 'FREE',
      reserved_by: reservedBy.map((x) => ({
        doc_no: x.docNo, so_created_at: x.soCreatedAt, qty_ready: x.qtyReady, delivery_date: x.deliveryDate,
      })),
      reserved_since: reservedSince,
      category,
      make_to_order: isMakeToOrderCategory(category),
      assigned_qty: assignedQty,
      free_qty: freeQty,
      mrp_assigned_to: mrpAsg?.claims ?? [],
      is_dead_stock: !isConsignment && freeQty > 0,
    };
  });

  await enrichVariantKeyRowsWithFabricSupplierCode(sb, c, reservations);

  return c.json({ reservations });
});
