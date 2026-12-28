import { Hono } from 'hono';
import type { Env, Variables } from '../env';
import { supabaseAuth } from '../middleware/auth';
import { activeCompanyId, scopeToCompany,
  requireActiveCompanyId, scopeToCompanyId, NOT_THIS_COMPANY } from '../lib/companyScope';
import { resolveCallerStaffId, resolveSalesScopeIds } from '../lib/salesScope';
import { canViewAllSales } from '../lib/houzs-perms';
import { normalizePhone } from '../shared/phone';

export const quotes = new Hono<{ Bindings: Env; Variables: Variables }>();

quotes.use('*', supabaseAuth);

const QUOTE_PRICING_VERSION = 'v1';

const QUOTE_COLUMNS =
  'id, created_by, showroom_id, customer_name, customer_phone, customer_email, cart, addons, subtotal, addon_total, total, pricing_version, expires_at, promoted_to_order_id, cancelled_at, cancelled_by, created_at, updated_at';

quotes.get('/', async (c) => {
  const supabase = c.get('supabase');
  /* Row-level visibility — the SAME rule and source of truth as the sibling
     sales lists (SO mfg-sales-orders.ts, DO, SI, DR): view-all callers
     (`scm.so.view_all` or a director position via canViewAllSales) are
     unrestricted; everyone else sees SELF + their full manager_id downline.

     2990 row-scoped this list by RLS ("sales own, coordinator+ all"); the Houzs
     port runs the service-role client with NO RLS, so the rule silently
     evaporated and every open quote — someone else's customer, phone, email and
     priced cart — was readable by anyone with scm.sales.orders view. Scoping on
     created_by only became possible once fix/b7-poscart made it the caller's
     REAL scm.staff uuid instead of the pinned system row.

     created_by is the attribution column (uuid NOT NULL, mig 0101) and carries
     the same scm.staff vocabulary resolveSalesScopeIds returns. Rows predating
     fix/b7-poscart carry the pinned system uuid, whose staff row has user_id
     NULL (mig 0066) — so no caller's downline contains it and only a view-all
     caller sees those. Not backfilled: that is a data change, not a scoping fix.

     NOTE: must pass the REAL Houzs integer user id (houzsUser) — user.id here
     is the bridge's pinned system staff uuid, and feeding that to the scope
     lookup is the documented non-admin 500. */
  const scopeIds = await resolveSalesScopeIds(
    supabase,
    c.env,
    c.get('houzsUser')?.id,
    canViewAllSales(c),
  );
  let q = supabase.from('quotes').select(QUOTE_COLUMNS)
    .is('promoted_to_order_id', null)
    .is('cancelled_at', null);
  if (scopeIds) q = q.in('created_by', scopeIds);
  const { data, error } = await scopeToCompany(q, c)
    .order('created_at', { ascending: false })
    .limit(100);
  if (error) {
    return c.json({ error: 'db_fetch_failed', detail: error.message }, 500);
  }
  return c.json({ quotes: data ?? [] });
});

quotes.post('/', async (c) => {
  const supabase = c.get('supabase');
  const userId =
    (await resolveCallerStaffId(supabase, c.get('houzsUser')?.id)) ?? c.get('user').id;

  if (activeCompanyId(c) == null) {
    return c.json({ error: 'company_unresolved', message: 'The system could not tell which company you are working in just now. Wait a few seconds and press Save again; nothing was saved.' }, 409);
  }

  let body: any;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: 'invalid_json' }, 400);
  }

  const customerName = String(body?.customerName ?? '').trim();
  const customerPhone = normalizePhone(body?.customerPhone as string | null | undefined);
  const customerEmail = body?.customerEmail ? String(body.customerEmail).trim() : null;
  const cart = body?.cart ?? body?.lines;
  const subtotal = Number(body?.subtotal);
  const total = Number(body?.total);

  if (!customerName) return c.json({ error: 'missing_customer_name' }, 400);
  if (!Array.isArray(cart) || cart.length === 0) {
    return c.json({ error: 'missing_cart' }, 400);
  }
  if (!Number.isFinite(subtotal) || subtotal < 0) {
    return c.json({ error: 'invalid_subtotal' }, 400);
  }
  if (!Number.isFinite(total) || total < 0) {
    return c.json({ error: 'invalid_total' }, 400);
  }

  const id = `QU-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;

  const { data, error } = await supabase
    .from('quotes')
    .insert({
      id,
      company_id: activeCompanyId(c),
      created_by: userId,
      customer_name: customerName,
      customer_phone: customerPhone,
      customer_email: customerEmail,
      cart,
      addons: [],
      subtotal: Math.round(subtotal),
      addon_total: 0,
      total: Math.round(total),
      pricing_version: QUOTE_PRICING_VERSION,
    })
    .select('id, customer_name, total, created_at')
    .maybeSingle();

  if (error) {
    return c.json({ error: 'db_insert_failed', detail: error.message }, 500);
  }
  return c.json({ quote: data }, 201);
});

/* NO PER-SALESPERSON ROW SCOPE ON THE WRITES, DELIBERATELY — owner decision
   2026-08-13, asked directly.

   The LIST (:83-95) is row-scoped to the caller's own + downline via
   resolveSalesScopeIds, and this PATCH and the cancel below are not: with the
   id, any rep may edit or cancel a colleague's quote. An audit flagged the
   asymmetry as a defect; the owner's answer is that reps do amend each other's
   quotes and that is how the shop works. Company scope and the area guard still
   apply.

   Recorded here so the next audit does not re-open it. */
quotes.patch('/:id', async (c) => {
  const id = c.req.param('id');
  const supabase = c.get('supabase');

  let body: any;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: 'invalid_json' }, 400);
  }

  const cart = body?.cart ?? body?.lines;
  const subtotal = Number(body?.subtotal);
  const total = Number(body?.total);
  if (!Array.isArray(cart) || cart.length === 0) {
    return c.json({ error: 'missing_cart' }, 400);
  }
  if (!Number.isFinite(subtotal) || subtotal < 0) {
    return c.json({ error: 'invalid_subtotal' }, 400);
  }
  if (!Number.isFinite(total) || total < 0) {
    return c.json({ error: 'invalid_total' }, 400);
  }

  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  const { data, error } = await scopeToCompanyId(
    supabase
      .from('quotes')
      .update({
        cart,
        subtotal: Math.round(subtotal),
        total: Math.round(total),
      })
      .eq('id', id)
      .is('promoted_to_order_id', null)
      .is('cancelled_at', null),
    co.companyId,
  )
    .select('id, customer_name, total, updated_at')
    .maybeSingle();

  if (error) {
    return c.json({ error: 'db_update_failed', detail: error.message }, 500);
  }
  if (!data) {
    return c.json({ error: 'not_found_or_converted' }, 404);
  }
  return c.json({ quote: data });
});

quotes.patch('/:id/cancel', async (c) => {
  const id = c.req.param('id');
  const supabase = c.get('supabase');
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);

  const { data: cur, error: readErr } = await scopeToCompanyId(
    supabase.from('quotes').select('id, cancelled_at, promoted_to_order_id').eq('id', id),
    co.companyId,
  ).maybeSingle();
  if (readErr) return c.json({ error: 'db_read_failed', detail: readErr.message }, 500);
  if (!cur) return c.json(NOT_THIS_COMPANY, 404);

  const row = cur as { id: string; cancelled_at: string | null; promoted_to_order_id: string | null };
  if (row.promoted_to_order_id) {
    return c.json({
      error: 'already_converted',
      message: 'This quote became an order. Cancel the order, not the quote.',
    }, 409);
  }
  if (row.cancelled_at) return c.json({ quote: { id: row.id, cancelled_at: row.cancelled_at } });

  const cancelledBy =
    (await resolveCallerStaffId(supabase, c.get('houzsUser')?.id)) ?? c.get('user').id;

  const { data, error } = await scopeToCompanyId(
    supabase
      .from('quotes')
      .update({ cancelled_at: new Date().toISOString(), cancelled_by: cancelledBy })
      .eq('id', id)
      .is('promoted_to_order_id', null),
    co.companyId,
  ).select('id, cancelled_at, cancelled_by').maybeSingle();
  if (error) return c.json({ error: 'db_update_failed', detail: error.message }, 500);
  if (!data) return c.json({ error: 'not_found_or_converted' }, 404);
  return c.json({ quote: data });
});

/* ── DELETE /quotes/:id: REMOVED (owner rule, 2026-08-11) ───────────────────
   There was a DELETE /:id here that hard-purged a quote row. It is gone, and it
   must not come back.

   The owner's rule is 不可以删只可以 cancel — nothing is ever deleted, only
   cancelled. Of the three document-level hard deletes found on the SCM route
   surface this was the LEAST guarded: no status check, no audit row, no
   downstream lock. Any quote in the active company, at any point in its life,
   could be erased by id — including one that had already been promoted to a
   sales order, which would have destroyed the only record of what the customer
   was actually quoted before that order existed.

   A quote is pre-sale and never reaches AutoCount, so this is not a
   sync-divergence risk the way the PO and PC Order deletes were. It is a
   commercial-history risk: the priced cart, the customer contact and the
   salesperson attribution are the evidence behind a disputed order.

   PATCH /:id/cancel above is the replacement, and mig 0278 gave the table the
   cancelled_at / cancelled_by columns it needed to have one.

   The full classification of every delete on the SCM route surface is in
   docs/hard-delete-inventory.md. Check it before adding a DELETE handler. */
