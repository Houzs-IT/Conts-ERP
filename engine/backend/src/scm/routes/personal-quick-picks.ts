import { Hono, type Context } from 'hono';
import { supabaseAuth } from '../middleware/auth';
import { activeCompanyId, scopeToCompany } from '../lib/companyScope';
import type { Env, Variables } from '../env';
import { canonicalizeLayoutModulesForStorage, type ComboSlots } from '../shared';

type AppContext = Context<{ Bindings: Env; Variables: Variables }>;

export const personalQuickPicks = new Hono<{ Bindings: Env; Variables: Variables }>();

personalQuickPicks.use('*', supabaseAuth);

type Row = {
  id: string;
  company_id: number;
  owner_user_id: number;
  base_model: string;
  label: string | null;
  modules: ComboSlots;
  depth: string;
  sort_order: number;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
};

const SELECT_COLS =
  'id, company_id, owner_user_id, base_model, label, modules, depth, sort_order, deleted_at, created_at, updated_at';

function rowToWire(r: Row) {
  return {
    id: r.id,
    baseModel: r.base_model,
    label: r.label,
    modules: r.modules ?? [],
    depth: r.depth,
    sortOrder: r.sort_order,
    createdAt: r.created_at,
  };
}

function ownerId(c: AppContext): number | null {
  const id = c.get('houzsUser')?.id;
  return typeof id === 'number' && Number.isFinite(id) ? id : null;
}

function validateModules(v: unknown): ComboSlots | null {
  if (!Array.isArray(v) || v.length === 0) return null;
  for (const entry of v) {
    if (Array.isArray(entry)) {
      if (entry.some((code) => typeof code !== 'string')) return null;
    } else if (typeof entry !== 'string') {
      return null;
    }
  }
  return canonicalizeLayoutModulesForStorage(v);
}

personalQuickPicks.get('/', async (c) => {
  const uid = ownerId(c);
  if (uid == null) return c.json({ error: 'unauthorized' }, 401);

  const baseModel = (c.req.query('baseModel') ?? '').trim();
  if (!baseModel) return c.json({ picks: [] });

  const supabase = c.get('supabase');
  const query = supabase
    .from('personal_quick_picks')
    .select(SELECT_COLS)
    .is('deleted_at', null)
    .eq('owner_user_id', uid)
    .eq('base_model', baseModel)
    .order('sort_order', { ascending: true })
    .order('created_at', { ascending: false });

  const { data, error } = await scopeToCompany(query, c);
  if (error) return c.json({ error: 'load_failed', reason: error.message }, 500);
  return c.json({ picks: ((data ?? []) as unknown as Row[]).map(rowToWire) });
});

personalQuickPicks.post('/', async (c) => {
  const uid = ownerId(c);
  if (uid == null) return c.json({ error: 'unauthorized' }, 401);

  if (activeCompanyId(c) == null) {
    return c.json({ error: 'company_unresolved' }, 409);
  }

  let body: {
    baseModel?: string;
    modules?: unknown;
    depth?: string;
    label?: string | null;
    sortOrder?: number;
  };
  try {
    body = (await c.req.json()) as typeof body;
  } catch {
    return c.json({ error: 'invalid_json' }, 400);
  }

  const baseModel = (body.baseModel ?? '').trim();
  if (!baseModel) return c.json({ error: 'base_model_required' }, 400);

  const modules = validateModules(body.modules);
  if (!modules) return c.json({ error: 'modules_required' }, 400);

  const depth = (body.depth ?? '').trim();
  if (!depth) return c.json({ error: 'depth_required' }, 400);

  const supabase = c.get('supabase');
  const { data, error } = await supabase
    .from('personal_quick_picks')
    .insert({
      company_id: activeCompanyId(c),
      owner_user_id: uid,
      base_model: baseModel,
      label: body.label ?? null,
      modules,
      depth,
      sort_order: Number.isFinite(body.sortOrder) ? Math.round(body.sortOrder!) : 0,
    })
    .select(SELECT_COLS)
    .single();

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
    return c.json({ error: 'insert_failed', reason: error.message }, 500);
  }
  return c.json(rowToWire(data as unknown as Row), 201);
});

personalQuickPicks.delete('/:id', async (c) => {
  const uid = ownerId(c);
  if (uid == null) return c.json({ error: 'unauthorized' }, 401);

  const id = c.req.param('id');
  const supabase = c.get('supabase');
  const query = supabase
    .from('personal_quick_picks')
    .update({ deleted_at: new Date().toISOString(), updated_at: new Date().toISOString() })
    .eq('id', id)
    .eq('owner_user_id', uid);

  const { error } = await scopeToCompany(query, c);
  if (error) {
    if (error.code === '42501' || /permission denied/i.test(error.message)) {
      return c.json({ error: 'forbidden', reason: error.message }, 403);
    }
    return c.json({ error: 'delete_failed', reason: error.message }, 500);
  }
  return c.body(null, 204);
});
