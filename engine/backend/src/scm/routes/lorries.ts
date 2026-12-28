import { Hono } from 'hono';
import { supabaseAuth } from '../middleware/auth';
import type { Env, Variables } from '../env';
import { activeCompanyId } from '../lib/companyScope';
import { normalizePlate } from '../lib/plate-normalize';
import { carrierLinkForInsert, resolveCarrierLink } from '../lib/threepl-link';

export const lorries = new Hono<{ Bindings: Env; Variables: Variables }>();
lorries.use('*', supabaseAuth);

const COLS = [
  'id', 'plate', 'type', 'is_internal', 'warehouse_id', 'capacity_m3', 'capacity_kg',
  'active', 'notes', 'created_at', 'updated_at',
  'model', 'purchase_date', 'purchase_price_sen',
  'purchase_invoice_key', 'purchase_invoice_name', 'purchase_invoice_mime', 'purchase_invoice_size',
  'road_tax_expiry', 'insurance_expiry', 'puspakom_expiry',
  'max_sets', 'max_revenue_sen', 'capacity_layer',
  'length_ft', 'width_ft', 'height_ft',
  'threepl_company_id',
  'manufacture_date', 'registration_date', 'in_service_date',
].join(', ');

const CAPACITY_LAYERS = new Set(['SETS', 'REVENUE', 'BOTH']);

const FT3_TO_M3 = 0.0283168;
export function boxCapacityM3(len: number | null, wid: number | null, hei: number | null): number | null {
  if (len == null || wid == null || hei == null) return null;
  return Math.round(len * wid * hei * FT3_TO_M3 * 100) / 100;
}

function toCapacityOrNull(v: unknown): { ok: true; value: number | null } | { ok: false } {
  if (v === null || v === undefined || v === '') return { ok: true, value: null };
  const n = Number(v);
  if (!Number.isFinite(n) || !Number.isInteger(n) || n < 0) return { ok: false };
  return { ok: true, value: n };
}

const LORRY_TYPES = new Set([
  'LORRY_10FT', 'LORRY_14FT', 'LORRY_17FT', 'LORRY_21FT', 'VAN', 'OUTSOURCE', 'OTHER',
]);

function toNumericOrNull(v: unknown): number | null {
  if (v === undefined || v === null || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
function toDateOrNull(v: unknown): { ok: true; value: string | null } | { ok: false } {
  if (v === null || v === undefined || v === '') return { ok: true, value: null };
  const s = String(v).slice(0, 10);
  return ISO_DATE.test(s) ? { ok: true, value: s } : { ok: false };
}

function toIntOrNull(v: unknown): { ok: true; value: number | null } | { ok: false } {
  if (v === null || v === undefined || v === '') return { ok: true, value: null };
  const n = Number(v);
  if (!Number.isFinite(n) || !Number.isInteger(n) || n < 0) return { ok: false };
  return { ok: true, value: n };
}

const LORRY_DATE_FIELDS: [wire: string, col: string][] = [
  ['purchaseDate', 'purchase_date'],
  ['manufactureDate', 'manufacture_date'],
  ['registrationDate', 'registration_date'],
  ['inServiceDate', 'in_service_date'],
  ['roadTaxExpiry', 'road_tax_expiry'],
  ['insuranceExpiry', 'insurance_expiry'],
  ['puspakomExpiry', 'puspakom_expiry'],
];

lorries.get('/', async (c) => {
  const sb = c.get('supabase');
  const onlyActive = c.req.query('active') !== 'false';
  const fleet = c.req.query('fleet');
  let q = sb.from('lorries').select(COLS).order('plate');
  if (onlyActive) q = q.eq('active', true);
  if (fleet === 'internal') q = q.eq('is_internal', true);
  if (fleet === 'outsourced') q = q.eq('is_internal', false);
  const { data, error } = await q;
  if (error) return c.json({ error: 'load_failed', reason: error.message }, 500);
  return c.json({ lorries: data ?? [] });
});

lorries.post('/', async (c) => {
  let body: Record<string, unknown>;
  try { body = (await c.req.json()) as Record<string, unknown>; } catch { return c.json({ error: 'invalid_json' }, 400); }
  const plate = normalizePlate(body.plate as string | null | undefined);
  if (!plate) return c.json({ error: 'plate_required' }, 400);
  const type = String(body.type ?? 'OTHER').trim();
  if (!LORRY_TYPES.has(type)) return c.json({ error: 'invalid_type' }, 400);

  const dates: Record<string, string | null> = {};
  for (const [wire, col] of LORRY_DATE_FIELDS) {
    const d = toDateOrNull(body[wire]);
    if (!d.ok) return c.json({ error: 'invalid_date', reason: `${wire} must be YYYY-MM-DD` }, 400);
    dates[col] = d.value;
  }
  const price = toIntOrNull(body.purchasePriceSen);
  if (!price.ok) return c.json({ error: 'invalid_amount', reason: 'purchasePriceSen must be a non-negative integer (cents)' }, 400);

  const maxSets = toCapacityOrNull(body.maxSets);
  if (!maxSets.ok) return c.json({ error: 'invalid_capacity', reason: 'maxSets must be a non-negative integer or blank' }, 400);
  const maxRevenue = toCapacityOrNull(body.maxRevenueSen);
  if (!maxRevenue.ok) return c.json({ error: 'invalid_capacity', reason: 'maxRevenueSen must be a non-negative integer (cents) or blank' }, 400);
  const layerRaw = body.capacityLayer === undefined || body.capacityLayer === null || body.capacityLayer === ''
    ? 'SETS' : String(body.capacityLayer).toUpperCase();
  if (!CAPACITY_LAYERS.has(layerRaw)) return c.json({ error: 'invalid_layer', reason: 'capacityLayer must be SETS, REVENUE or BOTH' }, 400);

  const lengthFt = toNumericOrNull(body.lengthFt);
  const widthFt = toNumericOrNull(body.widthFt);
  const heightFt = toNumericOrNull(body.heightFt);
  const derivedM3 = boxCapacityM3(lengthFt, widthFt, heightFt);
  const link = carrierLinkForInsert({
    threeplCompanyId: body.threeplCompanyId as string | null | undefined,
    ownFlag: body.isInternal === undefined ? undefined : body.isInternal !== false,
  });

  const sb = c.get('supabase');
  const { data, error } = await sb.from('lorries').insert({
    company_id: activeCompanyId(c),
    plate,
    type,
    is_internal: link.ownFlag,
    warehouse_id: (body.warehouseId as string) || null,
    threepl_company_id: link.carrierId,
    length_ft: lengthFt,
    width_ft: widthFt,
    height_ft: heightFt,
    capacity_m3: derivedM3 ?? toNumericOrNull(body.capacityM3),
    capacity_kg: toNumericOrNull(body.capacityKg),
    notes: (body.notes as string) ?? null,
    active: body.active === false ? false : true,
    model: (body.model as string) || null,
    purchase_price_sen: price.value,
    max_sets: maxSets.value,
    max_revenue_sen: maxRevenue.value,
    capacity_layer: layerRaw,
    ...dates,
    // The purchase invoice is NOT settable here — it arrives as a file via
    // PUT /lorries/:id/purchase-invoice, so the R2 key is server-minted and a
    // client can never point the row at an arbitrary bucket key.
  }).select(COLS).single();
  if (error) {
    if (error.code === '23505') return c.json({ error: 'duplicate_plate' }, 409);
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
  return c.json({ lorry: data }, 201);
});

lorries.patch('/:id', async (c) => {
  // company-scope: UNIFIED FLEET — deliberate, not an oversight. lorries.ts:132
  // and drivers.ts:24-26,48 declare one shared fleet/roster across ALL companies
  // ("every company's TMS page shows the same lorries/drivers"), and driver_code
  // carries a bare UNIQUE so per-company minting would collide across tenants.
  // scm.lorry_service_records' own DDL (mig 0121) spells out the consequence:
  // company_id is stamped on insert but "NOT used to scope reads", because a
  // lorry's history must be visible wherever the lorry is. Verified 2026-08-13
  // against the DDL and both route declarations before deciding NOT to change
  // this handler.
  const id = c.req.param('id');
  let body: Record<string, unknown>;
  try { body = (await c.req.json()) as Record<string, unknown>; } catch { return c.json({ error: 'invalid_json' }, 400); }

  const updates: Record<string, unknown> = {};
  if (body.plate !== undefined) {
    const plate = normalizePlate(body.plate as string | null | undefined);
    if (!plate) return c.json({ error: 'plate_required' }, 400);
    updates.plate = plate;
  }
  if (body.type !== undefined) {
    const type = String(body.type).trim();
    if (!LORRY_TYPES.has(type)) return c.json({ error: 'invalid_type' }, 400);
    updates.type = type;
  }
  if (body.warehouseId !== undefined) updates.warehouse_id = (body.warehouseId as string) || null;
  if (body.capacityM3 !== undefined) updates.capacity_m3 = toNumericOrNull(body.capacityM3);
  if (body.capacityKg !== undefined) updates.capacity_kg = toNumericOrNull(body.capacityKg);
  if (body.lengthFt !== undefined) updates.length_ft = toNumericOrNull(body.lengthFt);
  if (body.widthFt !== undefined) updates.width_ft = toNumericOrNull(body.widthFt);
  if (body.heightFt !== undefined) updates.height_ft = toNumericOrNull(body.heightFt);
  if (body.lengthFt !== undefined && body.widthFt !== undefined && body.heightFt !== undefined) {
    updates.capacity_m3 = boxCapacityM3(
      toNumericOrNull(body.lengthFt), toNumericOrNull(body.widthFt), toNumericOrNull(body.heightFt),
    );
  }
  if (body.notes !== undefined) updates.notes = (body.notes as string) || null;
  const sbCur = c.get('supabase');
  const { data: curRow, error: curErr } = await sbCur
    .from('lorries').select('threepl_company_id').eq('id', id).maybeSingle();
  if (curErr) return c.json({ error: 'load_failed', reason: curErr.message }, 500);
  if (!curRow) return c.json({ error: 'lorry_not_found' }, 404);

  const link = resolveCarrierLink({
    threeplCompanyId: body.threeplCompanyId as string | null | undefined,
    ownFlag: body.isInternal === undefined ? undefined : body.isInternal !== false,

    currentCarrierId: (curRow.threepl_company_id ?? null) as string | null,
  });
  if (link.conflict === 'own_flag_while_linked') {
    return c.json({
      error: 'linked_to_carrier',
      reason: 'This row belongs to a 3PL company. Detach it from the carrier first, then mark it in-house.',
    }, 409);
  }
  if (link.carrierId !== undefined) updates.threepl_company_id = link.carrierId;
  if (link.ownFlag !== undefined) updates.is_internal = link.ownFlag;
  if (body.active !== undefined) updates.active = Boolean(body.active);
  if (body.model !== undefined) updates.model = (body.model as string) || null;
  for (const [wire, col] of LORRY_DATE_FIELDS) {
    if (body[wire] === undefined) continue;
    const d = toDateOrNull(body[wire]);
    if (!d.ok) return c.json({ error: 'invalid_date', reason: `${wire} must be YYYY-MM-DD` }, 400);
    updates[col] = d.value;
  }
  if (body.purchasePriceSen !== undefined) {
    const price = toIntOrNull(body.purchasePriceSen);
    if (!price.ok) return c.json({ error: 'invalid_amount', reason: 'purchasePriceSen must be a non-negative integer (cents)' }, 400);
    updates.purchase_price_sen = price.value;
  }
  if (body.maxSets !== undefined) {
    const m = toCapacityOrNull(body.maxSets);
    if (!m.ok) return c.json({ error: 'invalid_capacity', reason: 'maxSets must be a non-negative integer or blank' }, 400);
    updates.max_sets = m.value;
  }
  if (body.maxRevenueSen !== undefined) {
    const m = toCapacityOrNull(body.maxRevenueSen);
    if (!m.ok) return c.json({ error: 'invalid_capacity', reason: 'maxRevenueSen must be a non-negative integer (cents) or blank' }, 400);
    updates.max_revenue_sen = m.value;
  }
  if (body.capacityLayer !== undefined) {
    const layer = String(body.capacityLayer ?? 'SETS').toUpperCase();
    if (!CAPACITY_LAYERS.has(layer)) return c.json({ error: 'invalid_layer', reason: 'capacityLayer must be SETS, REVENUE or BOTH' }, 400);
    updates.capacity_layer = layer;
  }
  // purchase_invoice_* are server-owned (minted by the upload route). NOT in
  // this map on purpose — a client-writable R2 key would let any caller point a
  // lorry row at another tenant's object, and all four R2 bindings share ONE
  // physical bucket (wrangler.toml:72-102), so the key IS the only boundary.
  // Touch updated_at on any edit (the master has an updated_at column).
  if (Object.keys(updates).length === 0) return c.json({ error: 'no_changes' }, 400);
  updates.updated_at = new Date().toISOString();

  const sb = c.get('supabase');
  const { data, error } = await sb.from('lorries').update(updates).eq('id', id).select(COLS).single();
  if (error) {
    if (error.code === '23505') return c.json({ error: 'duplicate_plate' }, 409);
    return c.json({ error: 'update_failed', reason: error.message }, 500);
  }
  return c.json({ lorry: data });
});

export default lorries;
