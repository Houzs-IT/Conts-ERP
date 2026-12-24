// ----------------------------------------------------------------------------
// /warehouse-mirror — LIVE receiver for the 2990 -> Houzs one-way WAREHOUSE
// mirror.
//
// WHY THIS EXISTS: the same design risk R3 that wedged SO-2607-013 for 27 hours
// on a missing customer, one FK column over. scm.mfg_sales_order_items.
// warehouse_id carries a live FK to scm.warehouses (mfg_sales_order_items_
// warehouse_id_warehouses_id_fk), and warehouses were a ONE-TIME frozen import
// (migrate-2990-into-houzs.mjs, 33 tables, ON CONFLICT DO NOTHING, never
// updates). So the first SO line bound to a warehouse 2990 opened after that
// import fails the FK forever, exactly as the customer did. D6: masters mirror
// first, or everything else 500s.
//
// Unlike customers, this one is NOT known to be firing today — see the PR notes.
// It ships as the structural fix for a live FK parent that cannot self-heal, not
// as an incident response.
//
// The 2990 database (via pg_cron + pg_net) POSTs each changed warehouse here as
// { warehouseId, warehouse } (a raw 2990-shaped row) or { warehouseId,
// deleted:true }. Same shape, same auth, same transform rules as the other four
// receivers — see docs/2990-live-sync/06_masters_outbox_2990.sql for the sender.
//
// ONE-WAY, READ-ONLY, and `company_id = 2` IS the correct write-guard here — the
// same argument customer-mirror.ts makes, and it transfers cleanly because the
// same two facts hold: warehouses is a PER-COMPANY table (it has company_id,
// added by mig 0086 precisely so 2990's warehouses could migrate), and company_id
// does not over-match (nothing in Houzs mints a Houzs-NATIVE company-2 warehouse
// the way the headless scan job mints a company-2 SO — see lib/companyScope.ts's
// MIRRORED-SYSTEM OWNERSHIP note for that distinction). Every statement below is
// scoped to it.
//
// The global-unique trap that customers hit (customers_name_phone_unique, an
// unscoped index across two independent books, fixed by mig 0123) WAS present
// here too and is ALREADY FIXED: mig 0087 dropped warehouses_code_unique and
// replaced it with warehouses_company_code_unique UNIQUE (company_id, code). So
// 2990 and Houzs can each hold a warehouse coded 'KL'. No migration is needed for
// this receiver — 0086 + 0087 already prepared the table. Verified by reading
// both files, not assumed.
//
// WHETHER 2990'S WAREHOUSE SET ACTUALLY CHURNS IS NOT KNOWN — see the PR notes.
// The repo can prove the WEDGE (a live FK + a frozen import + FK checks that are
// ON for this receiver but were OFF for the import) but it cannot prove the
// FREQUENCY: nothing in the tree says how often 2990 opens a warehouse. A
// warehouse is opened once a year, not once a day, so the honest reading is that
// this ships as cheap structural insurance on a parent that CANNOT self-heal, not
// as a bug that is firing. If it never fires, it costs one drain tick.
//
// AUTH: the same static shared secret as the other receivers (x-sync-secret ==
// env.SYNC_SECRET) — the caller is the same 2990 database, not a user with a
// Supabase JWT. Fail-closed when the secret is unset (see mirrorAuthed).
//
// Mounted at '/api/sync/warehouse-mirror' in src/index.ts — PRE-AUTH, above the
// /api/* staff-session gate, because the caller is a database with no session.
// ----------------------------------------------------------------------------
import { Hono } from 'hono';
import type { Env } from '../../types';
import { C2990, createMirrorMapper, mirrorAuthed, upsert } from '../lib/mirror-map';

export const warehouseMirror = new Hono<{ Bindings: Env }>();

const { tableMap, applyMap } = createMirrorMapper({
  warehouses: { forceCols: { is_default: false } },
});

warehouseMirror.post('/', async (c) => {
  if (!mirrorAuthed(c)) return c.json({ error: 'unauthorized' }, 401);
  let body: { warehouseId?: string; deleted?: boolean; warehouse?: Record<string, unknown> };
  try { body = await c.req.json(); } catch { return c.json({ error: 'invalid_json' }, 400); }
  const id = String(body.warehouseId ?? body.warehouse?.id ?? '').trim();
  if (!id) return c.json({ error: 'warehouse_id_required' }, 400);
  const DB = c.env.DB;

  try {
    if (body.deleted) {
      await DB.prepare(`UPDATE scm."warehouses" SET is_active=false WHERE company_id=? AND id=?`)
        .bind(C2990, id).run();
      return c.json({ ok: true, warehouseId: id, action: 'deactivated' });
    }
    if (!body.warehouse) return c.json({ error: 'warehouse_required' }, 400);

    const map = await tableMap(DB, 'warehouses');
    await upsert(DB, 'warehouses', applyMap(body.warehouse, map), 'id');

    return c.json({ ok: true, warehouseId: id });
  } catch (e) {
    return c.json({ error: 'mirror_failed', reason: (e as Error).message }, 500);
  }
});
