import { Hono } from 'hono';
import { supabaseAuth } from '../middleware/auth';
import { activeCompanyId, scopeToCompany } from '../lib/companyScope';
import { resolveCallerStaffId } from '../lib/salesScope';
import type { Env, Variables } from '../env';

export const posCart = new Hono<{ Bindings: Env; Variables: Variables }>();

posCart.use('*', supabaseAuth);

type Row = {
  staff_id: string;
  lines: unknown[];
  source_quote_id: string | null;
  updated_at: string;
};

posCart.get('/', async (c) => {
  const supabase = c.get('supabase');
  const staffId = await resolveCallerStaffId(supabase, c.get('houzsUser')?.id);
  if (!staffId) return c.json({ lines: [], sourceQuoteId: null });

  const { data, error } = await scopeToCompany(
    supabase
      .from('pos_carts')
      .select('staff_id, lines, source_quote_id, updated_at')
      .eq('staff_id', staffId),
    c,
  ).maybeSingle();

  if (error) return c.json({ error: 'load_failed', reason: error.message }, 500);
  if (!data) return c.json({ lines: [], sourceQuoteId: null });
  const r = data as unknown as Row;
  return c.json({ lines: r.lines ?? [], sourceQuoteId: r.source_quote_id, updatedAt: r.updated_at });
});

posCart.put('/', async (c) => {
  let body: { lines?: unknown; sourceQuoteId?: string | null };
  try {
    body = (await c.req.json()) as typeof body;
  } catch {
    return c.json({ error: 'invalid_json' }, 400);
  }
  if (!Array.isArray(body.lines)) return c.json({ error: 'lines_required' }, 400);

  const supabase = c.get('supabase');
  const staffId = await resolveCallerStaffId(supabase, c.get('houzsUser')?.id);
  if (!staffId) {
    return c.json(
      {
        error: 'staff_unlinked',
        message:
          'Your account is not linked to a sales profile yet, so the cart cannot be saved. Ask IT to link your account.',
      },
      409,
    );
  }

  const companyId = activeCompanyId(c);
  if (companyId == null) {
    return c.json(
      {
        error: 'company_unresolved',
        message:
          'The active company could not be determined just now, so the cart was not saved. It will save again in a moment.',
      },
      409,
    );
  }

  const { error } = await supabase.from('pos_carts').upsert(
    {
      staff_id: staffId,
      lines: body.lines,
      source_quote_id: body.sourceQuoteId ?? null,
      updated_at: new Date().toISOString(),
      company_id: companyId,
    },
    { onConflict: 'staff_id,company_id' },
  );

  if (error) {
    /* DEAD BRANCH -- here and at EVERY other 42501 site in this file. 42501 is
       Postgres permission-denied, i.e. RLS, and RLS cannot fire on this path: mig
       0061 enabled RLS on every scm table with NO policies, and the SCM client is
       the SERVICE-ROLE client (scm/middleware/auth.ts:93 -> db/supabase.ts
       getSupabaseService), which bypasses RLS by design. No scm function RAISEs
       42501 either -- the live tree's only ERRCODE is 22023. Do NOT read this as a
       permission check and do NOT treat it as scoping: the only boundary is this
       route's own predicate. (docs/audit-2026-08-13-ledger.md K1) */
    if (error.code === '42501' || /permission denied/i.test(error.message)) {
      return c.json({ error: 'forbidden', reason: error.message }, 403);
    }
    return c.json({ error: 'save_failed', reason: error.message }, 500);
  }
  return c.body(null, 204);
});
