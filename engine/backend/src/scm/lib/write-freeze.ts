import type { Context, Next } from 'hono';
import { getSupabaseService } from '../../db/supabase';
import { activeCompanyId } from './companyScope';
import { SCM_AREAS, areaForPath, areaLabel } from './scm-areas';
import { OPEN_TOKENS, ALL_TOKENS } from './app-config-tokens';

const FREEZE_TTL_MS = 30_000;
const FREEZE_KEY = 'scm.write_freeze';

export type FreezeScope = 'off' | 'all' | number[];

export interface FreezeValue {
  scope: FreezeScope;
  open: readonly string[];
  unknown: readonly string[];
  malformed: boolean;
}

type FreezeState = { value: FreezeValue; message: string | null };
let cached: { at: number; state: FreezeState } | null = null;

export function resetWriteFreezeCache(): void { cached = null; }

export function primeWriteFreezeCache(raw: string | null | undefined, description?: string | null): void {
  cached = { at: Date.now(), state: { value: parseFreezeValue(raw), message: description ?? null } };
}

const dedupe = <T>(xs: T[]): T[] => [...new Set(xs)];
const split = (s: string): string[] => s.split(',').map((t) => t.trim()).filter((t) => t.length > 0);

export function parseFreezeValue(raw: string | null | undefined): FreezeValue {
  const v = String(raw ?? '').trim().toLowerCase();
  if (OPEN_TOKENS.has(v)) return { scope: 'off', open: [], unknown: [], malformed: false };

  const dash = v.indexOf('-');
  const head = (dash === -1 ? v : v.slice(0, dash)).trim();
  const tail = dash === -1 ? '' : v.slice(dash + 1).trim();

  let scope: FreezeScope;
  let malformed = false;
  if (ALL_TOKENS.has(head)) {
    scope = 'all';
  } else {
    const tokens = split(head);
    const ids = tokens.filter((t) => /^\d+$/.test(t)).map(Number);
    if (tokens.length > 0 && ids.length === tokens.length) {
      scope = dedupe(ids);
    } else {
      scope = 'all';
      malformed = true;
    }
  }

  const open: string[] = [];
  const unknown: string[] = [];
  for (const token of split(tail)) {
    const key = token.startsWith('scm.') ? token : `scm.${token}`;
    if (SCM_AREAS.has(key)) { if (!open.includes(key)) open.push(key); }
    else if (!unknown.includes(token)) unknown.push(token);
  }

  if (malformed) return { scope, open: [], unknown: dedupe([...unknown, ...open]), malformed: true };
  return { scope, open, unknown, malformed: false };
}

export function isFrozen(v: FreezeValue, companyId: number | undefined, area: string | null): boolean {
  if (v.scope === 'off') return false;
  if (v.scope !== 'all') {
    if (companyId == null || !v.scope.includes(companyId)) return false;
  }
  /* The exception applies only WITHIN the frozen scope — a company that is not
     in `scope` returned above and never consults `open`, so a lift cannot leak
     into a company the value never froze. */
  if (area != null && v.open.includes(area)) return false;
  return true;
}

async function fetchFreezeRow(sb: unknown): Promise<{ value?: string; description?: string } | null> {
  const { data, error } = await (sb as {
    from(t: string): {
      select(cols: string): {
        eq(col: string, val: string): {
          maybeSingle(): Promise<{
            data: { value?: string; description?: string } | null;
            error?: { message?: string } | null;
          }>;
        };
      };
    };
  }).from('app_config').select('value, description').eq('key', FREEZE_KEY).maybeSingle();
  if (error) throw new Error(error.message ?? 'app_config read failed');
  return data;
}

export async function readFreezeUncached(sb: unknown): Promise<FreezeState> {
  const data = await fetchFreezeRow(sb);
  return { value: parseFreezeValue(data?.value), message: data?.description ?? null };
}

async function readFreeze(makeSb: () => unknown): Promise<FreezeState> {
  const now = Date.now();
  if (cached && now - cached.at < FREEZE_TTL_MS) return cached.state;
  try {
    const data = await fetchFreezeRow(makeSb());
    const state: FreezeState = { value: parseFreezeValue(data?.value), message: data?.description ?? null };
    cached = { at: now, state };
    return state;
  } catch {
    const state: FreezeState = {
      value: { scope: 'off', open: [], unknown: [], malformed: false },
      message: null,
    };
    cached = { at: now, state };
    return state;
  }
}

export const BYPASS_PERMS = ['*', 'scm.admin'] as const;

type PermCarrier = { permissions?: string[]; permissions_set?: Set<string> } | undefined;
const grants = (u: PermCarrier): boolean =>
  !!u && BYPASS_PERMS.some((p) => u.permissions_set?.has(p) || u.permissions?.includes(p));

/**
 * Does this caller hold a freeze bypass?
 *
 * READS BOTH IDENTITIES ON PURPOSE. This middleware is mounted at
 * `scm.use('/*')`, which runs BEFORE each sub-router's own `supabaseAuth` — so
 * `houzsUser` (set by that middleware) is NOT populated yet, and the intact
 * Houzs AuthUser is still sitting in `user`. AFTER supabaseAuth the reverse is
 * true: `user` has been replaced by the pinned scm.staff system identity, which
 * carries no permissions, and `houzsUser` is the real caller. Checking both
 * makes the bypass correct at either point instead of silently granting nobody
 * if the mount order ever changes again — which is exactly the bug this
 * replaces (see BUG-HISTORY.md, 2026-08-11).
 *
 * The god-tier POSITION path is covered without a special case: hydrateAuthUser
 * (services/auth.ts) PUSHES '*' into permissions/permissions_set for a Super
 * Admin / Owner position, so those accounts arrive holding the wildcard. There
 * is deliberately no `is_owner` flag — no identity in this codebase carries one.
 */
export function callerBypasses(c: Context): boolean {
  return grants(c.get('houzsUser') as PermCarrier)
    || grants(c.get('user') as unknown as PermCarrier);
}

export function scmWriteFreeze() {
  return async (c: Context, next: Next) => {
    const method = c.req.method.toUpperCase();
    if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return next();

    const { value, message } = await readFreeze(() => getSupabaseService(c.env));
    if (value.scope === 'off') return next();

    const area = areaForPath(c.req.path);
    if (!isFrozen(value, activeCompanyId(c), area)) return next();

    if (callerBypasses(c)) return next();

    const staged = value.open.length > 0;
    const text = freezeMessage(message, area, staged);
    return c.json(
      staged
        ? { error: 'write_frozen', reason: text, message: text, area: area ?? null }
        : { error: 'write_frozen', reason: text, message: text },
      503,
    );
  };
}

const DEFAULT_FROZEN_MESSAGE =
  'Saving is paused while the AutoCount data is brought across. '
  + 'Nothing is broken and retrying will not help. '
  + 'Editing reopens after the cutover — ask IT if something must change today.';

const OPERATOR_MESSAGE_MAX = 200;

export function freezeMessage(
  description: string | null | undefined,
  area?: string | null,
  staged?: boolean,
): string {
  const v = String(description ?? '').trim();
  if (v.length > 0 && v.length < OPERATOR_MESSAGE_MAX) return v;
  if (staged && area) {
    const sentence =
      `Saving ${areaLabel(area)} is still paused while the AutoCount data is brought across. `
      + 'Other areas have reopened. Retrying will not help — ask IT if this must change today.';
    if (sentence.length < OPERATOR_MESSAGE_MAX) return sentence;
  }
  return DEFAULT_FROZEN_MESSAGE;
}
