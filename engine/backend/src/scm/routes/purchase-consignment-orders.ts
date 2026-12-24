import { Hono } from 'hono';
import { buildVariantSummary } from '../shared';
import {
  orderSofaModuleRowsWithinBuilds,
  sortSoLinesByGroupRank,
} from '../shared/so-line-display';
import { supabaseAuth } from '../middleware/auth';
import { VALID_CURRENCIES, VALID_KINDS } from '../lib/purchase-doc-vocab';
import { dateOrNull, coerceEmptyDates } from '../lib/date-coerce';
import { todayMyt } from '../lib/my-time';
import { changedLockedCols, identityLockedRefusal } from '../shared/header-inherited-lock';
import { PCO_LOCK_COLS, PCO_LOCK_LABELS } from '../shared/document-policy';
import { mintMonthlyDocNo, insertWithDocNoRetry } from '../lib/doc-no';
import { enrichLinesWithFabricSupplierCode } from '../lib/fabric-supplier-code';
import { scopeToCompany, activeCompanyId, stampCompany, companyDocPrefix,
  requireActiveCompanyId, scopeToCompanyId, NOT_THIS_COMPANY } from '../lib/companyScope';
import { PURCHASE_CONSIGNMENT_ORDER_DOC, resolveDocId } from '../lib/doc-ref';
import type { Env, Variables } from '../env';

export const purchaseConsignmentOrders = new Hono<{ Bindings: Env; Variables: Variables }>();

purchaseConsignmentOrders.use('*', supabaseAuth);

const PCO_IDENTITY_LOCK_COLS = PCO_LOCK_COLS;
const PCO_IDENTITY_LABELS = PCO_LOCK_LABELS;

async function pcoHasDownstream(sb: any, pcoId: string): Promise<{ error: string; message: string } | null> {
  const { count, error } = await sb.from('purchase_consignment_receives')
    .select('id', { head: true, count: 'exact' })
    .eq('purchase_consignment_order_id', pcoId)
    .neq('status', 'CANCELLED');
  /* A failed count is not zero (mirrors scm/lib/downstream-lock.ts). Dropping
     the error made `count ?? 0` read as "no PC Receive", which is the very
     absence that authorises the cancel / line edit this guard exists to refuse.
     A failed read must never read as an absence when the absence is what
     authorises the write — so an unreadable count locks too. */
  if (error) {
    return { error: 'downstream_check_failed', message: `Could not check whether this PC Order has a Consignment Receive, so it is locked for safety — try again (${error.message}).` };
  }
  if ((count ?? 0) > 0) {
    return { error: 'pco_has_downstream', message: 'PC Order has a Consignment Receive — cancel it first to edit' };
  }
  return null;
}

const VALID_STATUSES = new Set(['SUBMITTED', 'PARTIALLY_RECEIVED', 'RECEIVED', 'CANCELLED']);

const HEADER_COLS =
  'id, pc_number, supplier_id, status, po_date, expected_at, currency, ' +
  'subtotal_sen, tax_sen, total_sen, notes, submitted_at, received_at, ' +
  'cancelled_at, created_at, created_by, updated_at, ' +
  'purchase_location_id, ' +
  'supplier_delivery_date_2, supplier_delivery_date_3, supplier_delivery_date_4';

const ITEM_COLS =
  'id, purchase_consignment_order_id, binding_id, material_kind, item_code, material_name, ' +
  'supplier_sku, qty, unit_price_sen, line_total_sen, received_qty, notes, created_at, ' +
  'item_group, description, description2, uom, discount_sen, unit_cost_sen, ' +
  'gap_inches, divan_height_inches, divan_price_sen, leg_height_inches, leg_price_sen, ' +
  'custom_specials, line_suffix, special_order_price_sen, variants, ' +
  'delivery_date, warehouse_id, ' +
  'supplier_delivery_date_2, supplier_delivery_date_3, supplier_delivery_date_4';

purchaseConsignmentOrders.get('/', async (c) => {
  const status = c.req.query('status');
  const supplierId = c.req.query('supplierId');
  const supabase = c.get('supabase');

  let q = supabase
    .from('purchase_consignment_orders')
    .select(
      `${HEADER_COLS}, supplier:suppliers(id, code, name), items:purchase_consignment_order_items(item_code, material_name, qty)`,
    )
    .order('po_date', { ascending: false })
    .order('created_at', { ascending: false });

  if (status && VALID_STATUSES.has(status)) q = q.eq('status', status);
  if (supplierId) q = q.eq('supplier_id', supplierId);
  q = scopeToCompany(q, c);

  const { data, error } = await q;
  if (error) return c.json({ error: 'load_failed', reason: error.message }, 500);

  const rows = (data ?? []) as Array<{ id: string } & Record<string, unknown>>;
  const childIds = new Set<string>();
  if (rows.length > 0) {
    const ids = rows.map((r) => r.id);
    const { data: recvRows } = await supabase
      .from('purchase_consignment_receives')
      .select('purchase_consignment_order_id')
      .in('purchase_consignment_order_id', ids)
      .neq('status', 'CANCELLED');
    for (const g of (recvRows ?? []) as Array<{ purchase_consignment_order_id: string | null }>) {
      if (g.purchase_consignment_order_id) childIds.add(g.purchase_consignment_order_id);
    }
  }
  const purchaseConsignmentOrdersList = rows.map((r) => ({ ...r, has_children: childIds.has(r.id) }));
  return c.json({ purchaseOrders: purchaseConsignmentOrdersList });
});

export type PcoLineReceipt = { receiveNumber: string; qty: number; status: string };
async function pcoLineReceipts(
  sb: any,
  pcoItemIds: string[],
): Promise<Map<string, PcoLineReceipt[]>> {
  const out = new Map<string, PcoLineReceipt[]>();
  if (pcoItemIds.length === 0) return out;
  const { data: recvLines } = await sb
    .from('purchase_consignment_receive_items')
    .select('pc_order_item_id, qty_accepted, returned_qty, pc_receive_id')
    .in('pc_order_item_id', pcoItemIds);
  const rows = (recvLines ?? []) as Array<{ pc_order_item_id: string | null; qty_accepted: number; returned_qty: number; pc_receive_id: string }>;
  const recvIds = [...new Set(rows.map((r) => r.pc_receive_id).filter(Boolean))];
  if (recvIds.length === 0) return out;
  const { data: receives } = await sb.from('purchase_consignment_receives').select('id, receive_number, status').in('id', recvIds);
  const recvMeta = new Map<string, { receiveNumber: string; status: string }>();
  for (const g of (receives ?? []) as Array<{ id: string; receive_number: string | null; status: string | null }>) {
    if ((g.status ?? '').toUpperCase() === 'CANCELLED') continue;
    recvMeta.set(g.id, { receiveNumber: g.receive_number ?? '—', status: (g.status ?? '').toUpperCase() });
  }
  for (const r of rows) {
    if (!r.pc_order_item_id) continue;
    const meta = recvMeta.get(r.pc_receive_id);
    if (!meta) continue;
    const net = Number(r.qty_accepted ?? 0) - Number(r.returned_qty ?? 0);
    if (net <= 0) continue;
    const arr = out.get(r.pc_order_item_id) ?? [];
    arr.push({ receiveNumber: meta.receiveNumber, qty: net, status: meta.status });
    out.set(r.pc_order_item_id, arr);
  }
  return out;
}

purchaseConsignmentOrders.get('/:id', async (c) => {
  const supabase = c.get('supabase');
  const resolved = await resolveDocId(PURCHASE_CONSIGNMENT_ORDER_DOC, c.req.param('id'), (q) => scopeToCompany(q, c), supabase);
  if (!resolved.ok) return c.json(resolved.body, resolved.status);
  const id = resolved.id;

  const [headerRes, itemsRes] = await Promise.all([
    scopeToCompany(supabase
      .from('purchase_consignment_orders')
      .select(`${HEADER_COLS}, supplier:suppliers(id, code, name, contact_person, phone, email, address)`)
      .eq('id', id), c)
      .maybeSingle(),
    supabase.from('purchase_consignment_order_items').select(ITEM_COLS).eq('purchase_consignment_order_id', id).order('created_at'),
  ]);

  if (headerRes.error) return c.json({ error: 'load_failed', reason: headerRes.error.message }, 500);
  if (!headerRes.data) return c.json({ error: 'not_found' }, 404);

  const { count: childCount } = await supabase.from('purchase_consignment_receives')
    .select('id', { head: true, count: 'exact' })
    .eq('purchase_consignment_order_id', id)
    .neq('status', 'CANCELLED');
  const purchaseConsignmentOrder = {
    ...(headerRes.data as Record<string, unknown>),
    has_children: (childCount ?? 0) > 0,
  };

  type PcoItemRow = Record<string, unknown> & { id: string; item_code: string };
  const itemRows = orderSofaModuleRowsWithinBuilds(
    sortSoLinesByGroupRank(
      ((itemsRes.data ?? []) as unknown as Array<Record<string, unknown> & { id: string; item_code: string }>)
        .map((it): PcoItemRow => ({ ...it, item_code: it.item_code })),
      (r) => r.item_group as string | null | undefined,
    ),
  );
  const receiptsMap = await pcoLineReceipts(supabase, itemRows.map((it) => it.id));
  const items = itemRows.map((it) => ({ ...it, receipts: receiptsMap.get(it.id) ?? [] }));

  await enrichLinesWithFabricSupplierCode(supabase, c, items);
  return c.json({ purchaseOrder: purchaseConsignmentOrder, items });
});

purchaseConsignmentOrders.get('/:id/linked', async (c) => {
  const id = c.req.param('id');
  const sb = c.get('supabase');

  /* Prove the PC Order belongs to the active company BEFORE fanning out. This
     read was the only one on the router with no company scope, so a caller in
     one company could resolve another company's PCO to its receive/return
     numbers by id (found 2026-08-12 by code read; the module guide claimed
     scoping that was absent). 404 rather than 403: an unreachable row must not
     confirm its own existence. */
  const owner = await scopeToCompany(
    sb.from('purchase_consignment_orders').select('id').eq('id', id),
    c,
  ).maybeSingle();
  if (owner.error) return c.json({ error: 'load_failed', reason: owner.error.message }, 500);
  if (!owner.data) return c.json({ error: 'not_found' }, 404);

  const [recvRes, retRes] = await Promise.all([
    sb.from('purchase_consignment_receives')
      .select('id, receive_number, status, received_at')
      .eq('purchase_consignment_order_id', id)
      .order('received_at', { ascending: false }),
    sb.from('purchase_consignment_returns')
      .select('id, return_number, status, return_date')
      .eq('pc_order_id', id)
      .order('return_date', { ascending: false }),
  ]);

  if (recvRes.error) return c.json({ error: 'load_failed', reason: recvRes.error.message }, 500);
  if (retRes.error)  return c.json({ error: 'load_failed', reason: retRes.error.message  }, 500);

  return c.json({
    receives: recvRes.data ?? [],
    returns:  retRes.data  ?? [],
  });
});

purchaseConsignmentOrders.post('/', async (c) => {
  /* company-scope: the only by-id write here is the ROLLBACK — the header this
     handler inserted moments earlier is deleted when the child insert fails.
     insertHeader / insertWithDocNoRetry stamp the active company on that row, so
     the id is not caller-supplied and cannot name another company's document.
     Verified 2026-08-13 by reading the handler end to end. */
  let body: Record<string, unknown>;
  try { body = (await c.req.json()) as Record<string, unknown>; } catch {
    return c.json({ error: 'invalid_json' }, 400);
  }

  const supplierId = body.supplierId as string | undefined;
  if (!supplierId) return c.json({ error: 'supplier_id_required' }, 400);

  const expectedAt = dateOrNull(body.expectedAt) ?? todayMyt();
  const purchaseLocationId = body.purchaseLocationId as string | undefined;
  if (!purchaseLocationId) return c.json({ error: 'purchase_location_id_required' }, 400);

  const items = (body.items as Array<Record<string, unknown>> | undefined) ?? [];

  const currency = ((body.currency as string) ?? 'MYR').toUpperCase();
  if (!VALID_CURRENCIES.has(currency)) return c.json({ error: 'invalid_currency' }, 400);

  const supabase = c.get('supabase');
  const user = c.get('user');

  const yymm = (() => {
    const d = new Date();
    return `${String(d.getFullYear()).slice(2)}${String(d.getMonth() + 1).padStart(2, '0')}`;
  })();

  const p = companyDocPrefix(c);
  const nextPcNumber = async (): Promise<string> =>
    mintMonthlyDocNo(supabase, 'purchase_consignment_orders', 'pc_number', `${p}PCO-${yymm}`);

  let subtotal = 0;
  const itemRows = items.map((it) => {
    const kind = it.materialKind as string;
    if (!VALID_KINDS.has(kind)) throw new Error(`invalid material_kind: ${kind}`);
    if (!it.itemCode || !it.materialName) throw new Error('item_code + material_name required per item');
    const qty = Math.max(0, Number(it.qty ?? 0));
    const unit = Math.max(0, Number(it.unitPriceSen ?? 0));
    const discountSen = Math.max(0, Number(it.discountSen ?? 0));
    const lineTotal = Math.max(0, qty * unit - discountSen);
    subtotal += lineTotal;
    return {
      binding_id: (it.bindingId as string | undefined) ?? null,
      material_kind: kind,
      item_code: it.itemCode,
      material_name: it.materialName,
      supplier_sku: (it.supplierSku as string | undefined) ?? null,
      qty,
      unit_price_sen: unit,
      line_total_sen: lineTotal,
      notes: (it.notes as string | undefined) ?? null,
      discount_sen: discountSen,
      delivery_date: dateOrNull(it.deliveryDate),
      supplier_delivery_date_2: dateOrNull(it.supplierDeliveryDate2),
      supplier_delivery_date_3: dateOrNull(it.supplierDeliveryDate3),
      supplier_delivery_date_4: dateOrNull(it.supplierDeliveryDate4),
      warehouse_id:  (it.warehouseId  as string | undefined) ?? null,
      item_group:   (it.itemGroup as string | undefined) ?? null,
      variants:     (it.variants as unknown) ?? null,
      description:  (it.description as string | undefined) ?? null,
      description2: buildVariantSummary(String(it.itemGroup ?? ''), (it.variants as Record<string, unknown> | null) ?? null) || null,
    };
  });

  const headerInsert: Record<string, unknown> = {
    company_id: activeCompanyId(c),
    supplier_id: supplierId,
    status: 'SUBMITTED',
    submitted_at: new Date().toISOString(),
    currency,
    expected_at: expectedAt,
    supplier_delivery_date_2: dateOrNull(body.supplierDeliveryDate2),
    supplier_delivery_date_3: dateOrNull(body.supplierDeliveryDate3),
    supplier_delivery_date_4: dateOrNull(body.supplierDeliveryDate4),
    notes: (body.notes as string | undefined) ?? null,
    subtotal_sen: subtotal,
    tax_sen: 0,
    total_sen: subtotal,
    created_by: user.id,
    purchase_location_id: purchaseLocationId,
  };
  if (body.poDate) headerInsert.po_date = body.poDate;

  const { data: headerData, error: hErr } = await insertWithDocNoRetry<{ id: string; pc_number: string }>(
    nextPcNumber,
    (pcNumber) => supabase
      .from('purchase_consignment_orders')
      .insert({ pc_number: pcNumber, ...headerInsert })
      .select(HEADER_COLS)
      .single(),
  );

  if (hErr) {
    /* DEAD BRANCH -- here and at EVERY other 42501 site in this file. 42501 is
       Postgres permission-denied, i.e. RLS, and RLS cannot fire on this path: mig
       0061 enabled RLS on every scm table with NO policies, and the SCM client is
       the SERVICE-ROLE client (scm/middleware/auth.ts:93 -> db/supabase.ts
       getSupabaseService), which bypasses RLS by design. No scm function RAISEs
       42501 either -- the live tree's only ERRCODE is 22023. Do NOT read this as a
       permission check and do NOT treat it as scoping: the only boundary is this
       route's own predicate. (docs/audit-2026-08-13-ledger.md K1) */
    if (hErr.code === '42501') return c.json({ error: 'forbidden', reason: hErr.message }, 403);
    return c.json({ error: 'insert_failed', reason: hErr.message }, 500);
  }

  const header = headerData as unknown as { id: string; pc_number: string };

  if (itemRows.length > 0) {
    const itemsToInsert = itemRows.map((r) => ({ ...r, purchase_consignment_order_id: header.id }));
    const { error: iErr } = await supabase.from('purchase_consignment_order_items').insert(stampCompany(itemsToInsert, c));
    if (iErr) {
      await supabase.from('purchase_consignment_orders').delete().eq('id', header.id);
      return c.json({ error: 'items_insert_failed', reason: iErr.message }, 500);
    }
  }

  return c.json({ id: header.id, pcNumber: header.pc_number }, 201);
});

purchaseConsignmentOrders.patch('/:id', async (c) => {
  const id = c.req.param('id');
  let body: Record<string, unknown>;
  try { body = (await c.req.json()) as Record<string, unknown>; } catch { return c.json({ error: 'invalid_json' }, 400); }
  const sb = c.get('supabase');
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  const updates: Record<string, unknown> = { updated_at: new Date().toISOString() };
  for (const [from, to] of [
    ['poDate', 'po_date'], ['expectedAt', 'expected_at'], ['currency', 'currency'],
    ['notes', 'notes'], ['supplierId', 'supplier_id'],
    ['purchaseLocationId', 'purchase_location_id'],
    ['supplierDeliveryDate2', 'supplier_delivery_date_2'],
    ['supplierDeliveryDate3', 'supplier_delivery_date_3'],
    ['supplierDeliveryDate4', 'supplier_delivery_date_4'],
  ] as const) {
    if (body[from] !== undefined) updates[to] = body[from];
  }
  coerceEmptyDates(updates);
  /* Tier-2 lock — FIELD-LEVEL (owner 2026-08-20, §8 GAP-1): once a live PC Receive
     exists only the columns it inherits (supplier / currency / purchase location)
     freeze; the PCO's own dates + notes stay editable. Mirrors the mfg PO. */
  {
    const { data: before, error: bErr } = await scopeToCompanyId(sb.from('purchase_consignment_orders')
      .select('supplier_id, currency, purchase_location_id').eq('id', id), co.companyId).maybeSingle();
    if (bErr) return c.json({ error: 'update_failed', reason: bErr.message }, 500);
    const locked = before ? changedLockedCols(PCO_IDENTITY_LOCK_COLS, updates, before as Record<string, unknown>) : [];
    if (locked.length > 0 && (await pcoHasDownstream(sb, id))) {
      return c.json(identityLockedRefusal({
        error: 'pco_identity_locked', fields: locked, labels: PCO_IDENTITY_LABELS,
        what: 'Purchase-Consignment Order', child: 'PC Receive', ownFields: 'dates and notes',
      }), 409);
    }
  }
  const { data, error } = await scopeToCompanyId(sb.from('purchase_consignment_orders').update(updates).eq('id', id), co.companyId).select('*').maybeSingle();
  if (error) return c.json({ error: 'update_failed', reason: error.message }, 500);
  if (!data) return c.json(NOT_THIS_COMPANY, 404);
  return c.json({ purchaseConsignmentOrder: data });
});

async function recomputePcoTotals(sb: any, pcoId: string) {
  const { data: items, error: itemsErr } = await sb.from('purchase_consignment_order_items')
    .select('line_total_sen')
    .eq('purchase_consignment_order_id', pcoId);
  if (itemsErr) {
    /* eslint-disable-next-line no-console */
    console.error('[pco-recompute] item read failed — header left unchanged:', pcoId, itemsErr.message);
    return;
  }
  const subtotal = (items ?? []).reduce((s: number, r: any) => s + (r.line_total_sen ?? 0), 0);
  const { error: updErr } = await sb.from('purchase_consignment_orders').update({
    subtotal_sen: subtotal,
    total_sen: subtotal,
    updated_at: new Date().toISOString(),
  }).eq('id', pcoId);
  if (updErr) {
    /* eslint-disable-next-line no-console */
    console.error('[pco-recompute] header update failed — totals left STALE:', pcoId, updErr.message);
  }
}

purchaseConsignmentOrders.post('/:id/items', async (c) => {
  const pcoId = c.req.param('id');
  let it: Record<string, unknown>;
  try { it = (await c.req.json()) as Record<string, unknown>; } catch { return c.json({ error: 'invalid_json' }, 400); }
  if (!it.itemCode) return c.json({ error: 'item_code_required' }, 400);
  if (!it.materialName) return c.json({ error: 'material_name_required' }, 400);

  const sb = c.get('supabase');
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  /* The child is stamped with the active company; the parent it hangs off must
     be this company's too, or a line lands on another company's PC Order. */
  const { data: parent } = await scopeToCompanyId(sb.from('purchase_consignment_orders').select('id').eq('id', pcoId), co.companyId).maybeSingle();
  if (!parent) return c.json(NOT_THIS_COMPANY, 404);
  const childLock = await pcoHasDownstream(sb, pcoId);
  if (childLock) return c.json(childLock, 409);

  const qty = Number(it.qty ?? 1);
  const unitPriceSen = Number(it.unitPriceSen ?? 0);
  const discountSen = Number(it.discountSen ?? 0);
  const lineTotal = (qty * unitPriceSen) - discountSen;

  const row: Record<string, unknown> = {
    purchase_consignment_order_id: pcoId,
    binding_id: (it.bindingId as string) ?? null,
    material_kind: (it.materialKind as string) ?? 'mfg_product',
    item_code: it.itemCode,
    material_name: it.materialName,
    supplier_sku: (it.supplierSku as string) ?? null,
    qty,
    unit_price_sen: unitPriceSen,
    line_total_sen: lineTotal,
    notes: (it.notes as string) ?? null,
    gap_inches: (it.gapInches as number) ?? null,
    divan_height_inches: (it.divanHeightInches as number) ?? null,
    divan_price_sen: Number(it.divanPriceSen ?? 0),
    leg_height_inches: (it.legHeightInches as number) ?? null,
    leg_price_sen: Number(it.legPriceSen ?? 0),
    custom_specials: (it.customSpecials as unknown) ?? null,
    line_suffix: (it.lineSuffix as string) ?? null,
    special_order_price_sen: Number(it.specialOrderPriceSen ?? 0),
    variants: (it.variants as unknown) ?? null,
    item_group: (it.itemGroup as string) ?? null,
    description: (it.description as string) ?? null,
    description2: buildVariantSummary(String(it.itemGroup ?? ''), (it.variants as Record<string, unknown> | null) ?? null) || null,
    uom: (it.uom as string) ?? 'UNIT',
    discount_sen: discountSen,
    unit_cost_sen: Number(it.unitCostSen ?? 0),
    delivery_date: dateOrNull(it.deliveryDate),
    supplier_delivery_date_2: dateOrNull(it.supplierDeliveryDate2),
    supplier_delivery_date_3: dateOrNull(it.supplierDeliveryDate3),
    supplier_delivery_date_4: dateOrNull(it.supplierDeliveryDate4),
    warehouse_id: (it.warehouseId as string) ?? null,
  };
  const { data, error } = await sb.from('purchase_consignment_order_items').insert({ company_id: activeCompanyId(c), ...row }).select('*').single();
  if (error) return c.json({ error: 'insert_failed', reason: error.message }, 500);
  await recomputePcoTotals(sb, pcoId);
  return c.json({ item: data }, 201);
});

purchaseConsignmentOrders.patch('/:id/items/:itemId', async (c) => {
  const pcoId = c.req.param('id'); const itemId = c.req.param('itemId');
  let it: Record<string, unknown>;
  try { it = (await c.req.json()) as Record<string, unknown>; } catch { return c.json({ error: 'invalid_json' }, 400); }
  const sb = c.get('supabase');
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);

  const childLock = await pcoHasDownstream(sb, pcoId);
  if (childLock) return c.json(childLock, 409);

  const { data: prev } = await scopeToCompanyId(sb.from('purchase_consignment_order_items')
    .select('qty, unit_price_sen, discount_sen, unit_cost_sen, item_group, variants')
    .eq('id', itemId), co.companyId).maybeSingle();
  if (!prev) return c.json(NOT_THIS_COMPANY, 404);

  const qty = it.qty !== undefined ? Number(it.qty) : prev.qty;
  const unit = it.unitPriceSen !== undefined ? Number(it.unitPriceSen) : prev.unit_price_sen;
  const discount = it.discountSen !== undefined ? Number(it.discountSen) : prev.discount_sen;
  const lineTotal = (qty * unit) - discount;

  const updates: Record<string, unknown> = {
    qty, unit_price_sen: unit, discount_sen: discount, line_total_sen: lineTotal,
  };
  for (const [from, to] of [
    ['itemCode', 'item_code'], ['materialName', 'material_name'],
    ['supplierSku', 'supplier_sku'], ['itemGroup', 'item_group'],
    ['description', 'description'], ['description2', 'description2'],
    ['uom', 'uom'], ['unitCostSen', 'unit_cost_sen'], ['notes', 'notes'],
    ['gapInches', 'gap_inches'], ['divanHeightInches', 'divan_height_inches'],
    ['divanPriceSen', 'divan_price_sen'], ['legHeightInches', 'leg_height_inches'],
    ['legPriceSen', 'leg_price_sen'], ['customSpecials', 'custom_specials'],
    ['lineSuffix', 'line_suffix'], ['specialOrderPriceSen', 'special_order_price_sen'],
    ['variants', 'variants'],
    ['deliveryDate', 'delivery_date'], ['warehouseId', 'warehouse_id'],
    ['supplierDeliveryDate2', 'supplier_delivery_date_2'],
    ['supplierDeliveryDate3', 'supplier_delivery_date_3'],
    ['supplierDeliveryDate4', 'supplier_delivery_date_4'],
  ] as const) {
    if (it[from] !== undefined) updates[to] = it[from];
  }
  coerceEmptyDates(updates);
  {
    const effGroup = (it.itemGroup ?? (prev as { item_group?: string }).item_group) as string | null | undefined;
    const effVariants = (it.variants ?? (prev as { variants?: unknown }).variants) as Record<string, unknown> | null | undefined;
    updates['description2'] = buildVariantSummary(String(effGroup ?? ''), effVariants ?? null) || null;
  }

  const { error } = await scopeToCompanyId(sb.from('purchase_consignment_order_items').update(updates).eq('id', itemId), co.companyId);
  if (error) return c.json({ error: 'update_failed', reason: error.message }, 500);
  await recomputePcoTotals(sb, pcoId);
  return c.json({ ok: true });
});

purchaseConsignmentOrders.delete('/:id/items/:itemId', async (c) => {
  const pcoId = c.req.param('id'); const itemId = c.req.param('itemId');
  const sb = c.get('supabase');
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);

  const childLock = await pcoHasDownstream(sb, pcoId);
  if (childLock) return c.json(childLock, 409);

  const { data: del, error } = await scopeToCompanyId(sb.from('purchase_consignment_order_items').delete().eq('id', itemId), co.companyId).select('id').maybeSingle();
  if (error) return c.json({ error: 'delete_failed', reason: error.message }, 500);
  if (!del) return c.json(NOT_THIS_COMPANY, 404);
  await recomputePcoTotals(sb, pcoId);

  return c.body(null, 204);
});

purchaseConsignmentOrders.patch('/:id/submit', async (c) => {
  const id = c.req.param('id');
  const supabase = c.get('supabase');
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  const { data } = await scopeToCompanyId(supabase
    .from('purchase_consignment_orders')
    .select('id, status, submitted_at')
    .eq('id', id), co.companyId)
    .maybeSingle();
  if (!data) return c.json(NOT_THIS_COMPANY, 404);
  const row = data as { id: string; status: string; submitted_at: string | null };
  if (row.status === 'SUBMITTED') return c.json({ purchaseConsignmentOrder: row });
  return c.json({ error: 'cannot_submit', message: `PC Order is ${row.status}` }, 409);
});

export const cancelPurchaseConsignmentOrderHandler = async (c: any) => {
  const id = c.req.param('id');
  const supabase = c.get('supabase');
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);

  const { data: cur, error: readErr } = await scopeToCompanyId(supabase
    .from('purchase_consignment_orders')
    .select('id, status')
    .eq('id', id), co.companyId)
    .maybeSingle();
  if (readErr) return c.json({ error: 'load_failed', reason: readErr.message }, 500);
  if (!cur) return c.json(NOT_THIS_COMPANY, 404);
  const curStatus = (cur as { status: string }).status;
  if (curStatus === 'RECEIVED') return c.json({ error: 'cannot_cancel', message: 'PC Order already received' }, 409);
  if (curStatus === 'CANCELLED') return c.json({ purchaseConsignmentOrder: { id, status: 'CANCELLED' } });

  const childLock = await pcoHasDownstream(supabase, id);
  if (childLock) return c.json(childLock, 409);

  const { data: updRow, error: updErr } = await scopeToCompanyId(supabase
    .from('purchase_consignment_orders')
    .update({ status: 'CANCELLED', cancelled_at: new Date().toISOString(), updated_at: new Date().toISOString() })
    .eq('id', id).neq('status', 'CANCELLED'), co.companyId).select('id').maybeSingle();
  if (updErr) return c.json({ error: 'cancel_failed', reason: updErr.message }, 500);
  if (!updRow) return c.json({ purchaseConsignmentOrder: { id, status: 'CANCELLED' } });

  const { data: after } = await scopeToCompanyId(supabase
    .from('purchase_consignment_orders')
    .select('id, status, cancelled_at')
    .eq('id', id), co.companyId)
    .maybeSingle();
  return c.json({ purchaseConsignmentOrder: after ?? { id, status: 'CANCELLED' } });
};
purchaseConsignmentOrders.patch('/:id/cancel', cancelPurchaseConsignmentOrderHandler);

/* ── Delete: REMOVED (owner rule, 2026-08-11) ──────────────────────────────
   There was a DELETE /:id here that hard-purged a CANCELLED PC Order — the
   header, and by FK ON DELETE CASCADE every line with it. It is gone, and it
   must not come back.

   The owner's rule is 不可以删只可以 cancel — nothing is ever deleted, only
   cancelled. This was the same endpoint #1939 removed from purchase orders,
   copied into this module ("mirror PO", as the frontend hook said), and it was
   in fact WORSE than the PO one: the PO at least wrote an audit row before the
   purge, so something survived to say the document had existed. This one wrote
   nothing. A CANCELLED PC Order deleted here left no trace anywhere.

   Unlike the PO, a PC Order does NOT reach AutoCount — mig 0277 pins
   autocount_outbox.doc_type to SO / PO / DO / IV / GR / PI, and consignment
   purchasing is not in that vocabulary. So this is not the sync-divergence
   argument #1939 made. It is the plainer one: a PC Order commits the company to
   a supplier's goods held on consignment, and a purged one leaves no record
   that the commitment was ever made.

   CANCELLED already does everything the delete was used for. PATCH /:id/cancel
   above stamps cancelled_at, the order leaves every working list, and the
   downstream lock (pcoHasDownstream) already refuses to cancel one that has a
   PC Receive — so nothing needed deleting to stay consistent. The only thing
   delete added was the loss of the record.

   NOT touched, deliberately: the create-time rollback delete at :371. supabase-js
   has no transaction, so that compensating delete is the ONLY thing standing
   between a failed line insert and a headerless orphan document. It removes a
   document that never successfully existed; this endpoint removed one that did.

   The full classification of every delete on the SCM route surface is in
   docs/hard-delete-inventory.md. Check it before adding a DELETE handler. */
