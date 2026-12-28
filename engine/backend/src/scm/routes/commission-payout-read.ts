// Conts only (Dream Crafter AI Connector, gap brief 16 Dec 2026): one commission payout as it is now, so the connector
// can show it before "take this payout back" (POST /commission/payouts/:id/void) and check it again at approval. The
// commission routes (renovation-commission.ts) list payouts only inside the whole commission screen. Same rule as the
// void itself: management only (the `*` grant), this company only. Mounted at /commission in ../index.ts.
import { Hono } from 'hono';
import { supabaseAuth } from '../middleware/auth';
import { hasHouzsPerm } from '../lib/houzs-perms';
import { requireActiveCompanyId } from '../lib/companyScope';
import type { Env, Variables } from '../env';

export const commissionPayoutRead = new Hono<{ Bindings: Env; Variables: Variables }>();
commissionPayoutRead.use('/payouts/:id', supabaseAuth);

commissionPayoutRead.get('/payouts/:id', async (c) => {
  if (!hasHouzsPerm(c, '*')) return c.json({ error: 'forbidden', message: 'Only management can do this.' }, 403);
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  const { data, error } = await c.get('supabase').from('reno_commission_payouts')
    .select('id, so_doc_no, staff_id, amount_sen, paid_on, note, created_by, created_at, voided_at, voided_by')
    .eq('id', c.req.param('id')).eq('company_id', co.companyId).maybeSingle();
  if (error) return c.json({ error: 'load_failed', message: error.message }, 500);
  if (!data) return c.json({ error: 'not_found', message: 'That payout does not exist.' }, 404);
  return c.json({ payout: data });
});
