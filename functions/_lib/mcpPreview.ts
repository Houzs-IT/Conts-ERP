/**
 * The AI Connector's dry run (owner, 16 Dec 2026: "for bulk and whole-run actions, show exactly which records will
 * change and how, without writing"). A catalog entry with `preview` (mcpCatalog.ts PREVIEWED) runs its OWN route, as the person, inside one
 * database transaction that is always rolled back: the route's permission and company checks, its validation and its
 * whole computation run for real, and what it wrote is read back before the rollback. Nothing it does survives.
 *
 *   what is read back  every table the run wrote, from the transaction's own statistics (pg_stat_xact_user_tables),
 *                      and in each every row it inserted or updated (the transaction's id, xmin), next to that row as
 *                      it is outside the run (its "before"; mcpPreview withStoredBefore). Never another person's write.
 *                      Secrets are masked as in the audit trail. The ERP's own bookkeeping (session, trail, running
 *                      numbers, in-app notices) is left out. A run that deletes any row is refused (owner rule).
 *   nothing leaves     while it runs: fetch() refuses (a call to the engine, Channex, email, WhatsApp, the IT Hub), and
 *                      every binding but the transaction is replaced by one that refuses (storage, queues, the database
 *                      pool: a write on a connection of its own would escape the rollback). A route that needs one of
 *                      them cannot be previewed, and its proposal is refused: never run blind.
 *   the same at approval  approval works the plan out again (rolled back) and refuses it as stale unless it is the plan
 *                      the person saw; then the one real run is kept only when it writes exactly the rows and values
 *                      that check just wrote, else it is rolled back too (mcpChange.ts runChange).
 *
 * The plan is compared in a normal form (planKey): ids the run made itself and the times it stamped are replaced by
 * placeholders, so the same work twice gives the same key.
 */
import { columnRm } from './mcpMoney';
import { fieldLabel, idEnding, tableWord, valueWords } from './mcpWords';
import { type Env, all, transaction } from './db';
import { maskSecrets } from './auditMask';
import { isDeleteAction } from './mcpCatalog';
// @ts-expect-error -- node:async_hooks comes from the nodejs_compat flag (wrangler.toml); the project has no @types/node.
import { AsyncLocalStorage as ALS } from 'node:async_hooks';

type Obj = Record<string, unknown>;

/** One record a run changes: its table, its id, insert or update, the fields before and after. */
export interface PlanChange { table: string; id: string; action: string; before: Obj | null; after: Obj | null }
export type DryRunResult =
  | { ok: true; status: number; answer: unknown; changes: PlanChange[]; committed?: boolean; key?: string }
  /** `cannot`: the dry run itself could not be done (not the route saying no). */
  | { ok: false; status: number; message: string; cannot?: true };

/** The most records a plan may list: more cannot be checked one by one on an approval card. */
export const MAX_PLAN_CHANGES = 200;
/** The most characters a plan may take on the card, every value in full. */
export const MAX_PLAN_CHARS = 60_000;
export const PREVIEW_OUTSIDE = 'It needs another system or a file store while it runs (the engine, a channel, email, storage), so it cannot be shown before it runs. Do it in the ERP.';

/** `tried`: what the run reached for outside it (refused). Even when the route carries on after a refusal (a best-effort
 *  notice), the real run would reach it, so the preview is refused. */
interface DryStore { on: true; tried: string[]; open: boolean }
const dryScope: { run<R>(s: DryStore, fn: () => R): R; getStore(): DryStore | undefined } = new ALS();
/** Whether this code runs inside a dry run. */
export const inDryRun = (): boolean => dryScope.getStore()?.on === true;

class OutsideDuringDryRun extends Error { constructor(what: string) { super(`dry run: ${what} refused`); dryScope.getStore()?.tried.push(what); } }

let guarded = false;
/** fetch() refuses inside a dry run (every other request goes on as before: the scope is per async context). */
export function installFetchGuard(): void {
  if (guarded) return;
  guarded = true;
  const real = globalThis.fetch;
  globalThis.fetch = ((...args: Parameters<typeof fetch>) => {
    if (inDryRun()) return Promise.reject(new OutsideDuringDryRun('fetch'));
    return real(...args);
  }) as typeof fetch;
}

/** A binding that refuses whatever is asked of it. */
const refusing = (name: string): unknown => new Proxy(function () { /* never called */ }, {
  get: (_t, k) => { if (k === 'then' || typeof k === 'symbol') return undefined; throw new OutsideDuringDryRun(`${name}.${String(k)}`); },
  apply: () => { throw new OutsideDuringDryRun(name); },
});

/** The transaction as the route sees it: open only until the route answers. Work the middleware starts after that
 *  (its every-15-minutes sweep, the Channex flush) is not part of the action, and must not land in the plan or touch
 *  the transaction once it is rolled back, so its statements are refused (it carries on as it does after any failure). */
const gated = (sql: NonNullable<Env['TX']>, store: DryStore) => new Proxy(sql, {
  get(t, k, r) {
    const v = Reflect.get(t, k, r);
    if (k !== 'unsafe' || typeof v !== 'function') return v;
    return (...a: unknown[]) => {
      if (!store.open) throw new Error('dry run: answered, closed');
      // TRUNCATE empties a table without counting a deleted row (pg_stat_xact_user_tables): refused outright.
      if (/\btruncate\b/i.test(String(a[0] ?? ''))) throw new OutsideDuringDryRun('TRUNCATE');
      return (v as (...x: unknown[]) => unknown).apply(t, a);
    };
  },
});

/** The env a dry run gives the route: the transaction, plain settings, and every other binding refusing. */
export function guardEnv(tx: Env, store: DryStore = { on: true, tried: [], open: true }): Env {
  const out: Obj = {};
  for (const [k, v] of Object.entries(tx as unknown as Obj)) {
    out[k] = k === 'TX' ? gated(v as NonNullable<Env['TX']>, store) : v === null || typeof v !== 'object' && typeof v !== 'function' ? v : refusing(k);
  }
  return out as unknown as Env;
}

class Rollback extends Error {
  readonly result: DryRunResult;
  constructor(result: DryRunResult) { super('dry run: rolled back'); this.result = result; }
}

/** The transaction's own id, as xmin shows it on the rows it wrote. */
const MINE = `xmin::text = (pg_current_xact_id()::text::bigint % 4294967296)::text`;
const SAFE_TABLE = /^[a-z_][a-z0-9_]{0,62}$/;
/** Tables of the ERP's own bookkeeping that any request touches (its session, the trail, the idempotency record, the
 *  connector's own rows, running numbers, in-app notices): not part of what an action changes. */
const BOOKKEEPING = /^(audit_log|idempotency_keys|user_sessions|login_events|mcp_[a-z_]+|booking_ref_counters|document_counters|user_notifications)$/;
/** Tables whose rows are sent out of the company once committed (emails and WhatsApp, Channex updates, guest
 *  messages, any outbox or queue): a run that adds or changes one cannot be previewed, in any status. */
const OUTWARD = /^(notification_log|channex_outbox|messages|[a-z_]*(outbox|queue)[a-z_]*)$/;
export const PREVIEW_SENDS = 'It queues something to be sent outside the company (an email, a WhatsApp, a channel update or a guest message), so it cannot be shown before it runs. Do it in the ERP.';
export const PREVIEW_OTHER_SCHEMA = 'It writes outside the ERP\'s own tables, which the preview cannot list. Do it in the ERP.';

type Run = { ok: true; status: number; answer: unknown; raw: PlanChange[] } | { ok: false; status: number; message: string; cannot?: true };
const COULD_NOT = { ok: false as const, cannot: true as const, status: 500, message: 'The preview could not be worked out. Do it in the ERP.' };

/** One run of `call` in a transaction: what it wrote (whole rows, by the transaction's id), kept only when `keep`
 *  says so of what it wrote; rolled back otherwise. Nothing else is read while the transaction is open. */
async function runOnce(env: Env, call: (env: Env) => Promise<Response>, keep: (raw: PlanChange[]) => Promise<boolean>): Promise<Run & { kept?: boolean }> {
  installFetchGuard();
  try {
    return await transaction<Run & { kept?: boolean }>(env, async tx => {
      // The counts as the transaction starts: some databases (PGlite, a single session) keep counting across
      // transactions, so what this run did is the difference.
      const stat = (sql: Env) => all<{ t: string; ins: number; upd: number; del: number; mine: boolean }>(sql,
        `SELECT relname AS t, n_tup_ins::int AS ins, n_tup_upd::int AS upd, n_tup_del::int AS del, (schemaname = current_schema()) AS mine FROM pg_stat_xact_user_tables`);
      const base = new Map((await stat(tx)).map(r => [`${r.mine}|${r.t}`, r]));
      let res: Response;
      const store: DryStore = { on: true, tried: [], open: true };
      try {
        res = await dryScope.run(store, () => call(guardEnv(tx, store)));
        store.open = false;
      } catch (e) {
        store.open = false;
        throw new Rollback(e instanceof OutsideDuringDryRun ? { ok: false, cannot: true, status: 409, message: PREVIEW_OUTSIDE } : COULD_NOT);
      }
      const answer = await res.json().catch(() => null);
      if (store.tried.length) throw new Rollback({ ok: false, cannot: true, status: 409, message: PREVIEW_OUTSIDE });
      if (!res.ok) {
        const msg = (answer as { error?: { message?: string } } | null)?.error?.message;
        throw new Rollback({ ok: false, status: res.status, message: typeof msg === 'string' && msg ? msg : `The ERP answered ${res.status}.` });
      }
      // Every table the run wrote, from the transaction's own statistics; then each row it wrote there (xmin).
      // Every schema: a write anywhere but the ERP's own tables is refused, as is any send queued, and a delete in
      // any table (the ERP's bookkeeping included) shows as one.
      const touched = (await stat(tx)).map(r => {
        const b = base.get(`${r.mine}|${r.t}`);
        return { t: r.t, mine: r.mine, del: r.del - (b?.del ?? 0), any: r.ins + r.upd + r.del - (b ? b.ins + b.upd + b.del : 0) };
      }).filter(r => r.any > 0).sort((x, y) => x.t.localeCompare(y.t));
      if (touched.some(x => !x.mine)) throw new Rollback({ ok: false, cannot: true, status: 409, message: PREVIEW_OTHER_SCHEMA });
      if (touched.some(x => OUTWARD.test(x.t))) throw new Rollback({ ok: false, cannot: true, status: 409, message: PREVIEW_SENDS });
      const raw: PlanChange[] = [];
      for (const { t, del } of touched) {
        if (del > 0) raw.push({ table: t, id: `${del} row(s)`, action: `${t}.delete`, before: null, after: null });
        if (BOOKKEEPING.test(t) || !SAFE_TABLE.test(t)) continue;
        const wrote = await all<Obj>(tx, `SELECT * FROM "${t}" WHERE ${MINE}`);
        // The table was written but none of its rows can be found: the list would be short, so there is no list.
        if (!wrote.length && !del) throw new Rollback(COULD_NOT);
        // A settings table is keyed by `key`, not `id`.
        for (const n of wrote) raw.push({ table: t, id: String(n.id ?? n.key ?? '?'), action: `${t}.write`, before: null, after: maskSecrets(n) });
      }
      if (await keep(raw)) return { ok: true, status: res.status, answer, raw, kept: true };
      throw new Rollback({ ok: true, status: res.status, answer, changes: raw } as DryRunResult);
    });
  } catch (e) {
    if (e instanceof Rollback) {
      const r = e.result;
      return r.ok ? { ok: true, status: r.status, answer: r.answer, raw: r.changes, kept: false } : r;
    }
    console.error('AI Connector dry run failed', e);
    return COULD_NOT;
  }
}

/** The rows a run wrote, as one plan independent of the ids it made: a row that existed before is an update, any
 *  other a new record (new#n), with its whole row. Two runs that do the same thing have the same key. */
const sameWork = (raw: PlanChange[], existing: Set<string>): Promise<string> =>
  planKey(raw.map(c => (c.action.endsWith('.write') ? { ...c, action: `${c.table}.${existing.has(`${c.table}|${c.id}`) ? 'update' : 'insert'}` } : c)));

/**
 * Runs `call` (the route, as the person, with the env it is given) inside a transaction that is rolled back, and
 * answers what it changes, each record next to its stored copy (read after the rollback, on a connection of its own).
 *
 * With `commitKey` (the approval): that dry run first, refused as stale (`committed: false`) unless its plan has the
 * key the person saw and deletes nothing; then the one real run, kept only when it wrote exactly what the dry run
 * just wrote (the same rows, the same values), else rolled back as stale. A route that fails, or that reaches
 * outside, answers ok: false with why, and nothing is kept.
 */
export async function dryRun(env: Env, call: (env: Env) => Promise<Response>, commitKey?: string): Promise<DryRunResult> {
  const first = await runOnce(env, call, async () => false);
  if (!first.ok) return first;
  const shown = await withStoredBefore(env, first.raw);
  if (!commitKey) return { ok: true, status: first.status, answer: first.answer, changes: shown, key: await planKey(shown) };
  if (planDeletes(shown) || (await planKey(shown)) !== commitKey) return { ok: true, status: first.status, answer: first.answer, changes: shown, committed: false };
  const existing = new Set(shown.filter(c => c.action.endsWith('.update')).map(c => `${c.table}|${c.id}`));
  // Rows the run rewrote with no change are not on the card but are part of what it writes: count them as existing.
  for (const c of first.raw) if (c.action.endsWith('.write') && !shown.some(x => x.table === c.table && x.id === c.id && x.action.endsWith('.insert'))) existing.add(`${c.table}|${c.id}`);
  const want = await sameWork(first.raw, existing);
  const real = await runOnce(env, call, async raw => !raw.some(c => c.action.endsWith('.delete')) && (await sameWork(raw, existing)) === want);
  if (!real.ok) return real;
  return { ok: true, status: real.status, answer: real.answer, changes: shown, committed: real.kept === true };
}

/** For the rows a run wrote: each row's stored copy (null: new), so the card shows before and after. Read after the
 *  run's transaction has ended, never while it is open (a database that serves one session at a time would wait). */
export async function withStoredBefore(env: Env, changes: PlanChange[]): Promise<PlanChange[]> {
  // One read per table (a handful), every record of it at once.
  const ids = new Map<string, string[]>();
  const byKey = new Set(changes.filter(c => c.after && c.after.id === undefined && c.after.key !== undefined).map(c => c.table));
  for (const c of changes) if (c.action.endsWith('.write') && SAFE_TABLE.test(c.table) && c.id !== '?') ids.set(c.table, [...(ids.get(c.table) ?? []), c.id]);
  const stored = new Map<string, Obj>();
  for (const [t, list] of ids) {
    const rows = await all<Obj>(env, `SELECT * FROM "${t}" WHERE ${byKey.has(t) ? 'key' : 'id'}::text IN (SELECT jsonb_array_elements_text(?::text::jsonb))`, JSON.stringify(list)).catch(() => [] as Obj[]);
    for (const r of rows) stored.set(`${t}|${String(r.id ?? r.key)}`, maskSecrets(r));
  }
  const out: PlanChange[] = [];
  for (const c of changes) {
    // A row with no id or key of its own stays a plain "write": it is never called new without knowing.
    if (!c.action.endsWith('.write') || !c.after || c.id === '?') { out.push(c); continue; }
    const was = stored.get(`${c.table}|${c.id}`);
    if (!was) { out.push({ ...c, action: `${c.table}.insert`, before: null }); continue; }
    const b: Obj = {}, a: Obj = {};
    for (const [k, v] of Object.entries(c.after)) if (JSON.stringify(was[k]) !== JSON.stringify(v)) { b[k] = was[k] ?? null; a[k] = v; }
    if (Object.keys(a).length) out.push({ ...c, action: `${c.table}.update`, before: b, after: a });
  }
  return out;
}

/* ---------- the plan's normal form ---------- */

const STAMP_KEY = /(^|_)(created|updated|generated|issued|queued|occurred|run|sent|locked|unlocked|finalised|finalized|paid|decided|approved|done|started|ended|last)_?at$|At$/;
const UUIDISH = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The plan with the ids the run made (records it inserted) as new#1, new#2 in the order they were made, and the times
 *  it stamped as "(when it runs)": the same work twice gives the same plan. */
export function normalPlan(changes: PlanChange[]): PlanChange[] {
  const made = new Map<string, string>();
  for (const c of changes) if (/\.insert$/.test(c.action) && !made.has(c.id)) made.set(c.id, `new#${made.size + 1}`);
  const fix = (v: unknown, key = ''): unknown => {
    if (typeof v === 'string') {
      if (made.has(v)) return made.get(v);
      if (STAMP_KEY.test(key) || (UUIDISH.test(v) && key === 'id')) return '(when it runs)';
      return v;
    }
    if (Array.isArray(v)) return v.map(x => fix(x, key));
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v as Obj).map(([k, x]) => [k, fix(x, k)]));
    return v;
  };
  return changes.map(c => ({ table: c.table, id: made.get(c.id) ?? c.id, action: c.action, before: fix(c.before) as Obj | null, after: fix(c.after) as Obj | null }));
}

const stable = (v: unknown): string => JSON.stringify(v, (_k, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x as Obj).sort(([a], [b]) => a.localeCompare(b))) : x));

/** SHA-256 (hex) of a plan's normal form: stored with the proposal, compared at approval. */
export async function planKey(changes: PlanChange[]): Promise<string> {
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(stable(normalPlan(changes)))));
  return [...bytes].map(b => b.toString(16).padStart(2, '0')).join('');
}

/** Null when a plan can be shown in full on the card; else why the proposal is refused. */
export function planRefusal(changes: PlanChange[]): string | null {
  if (!changes.length) return 'Nothing would change: there is nothing to do.';
  if (changes.length > MAX_PLAN_CHANGES) return `It would change ${changes.length} records, more than the ${MAX_PLAN_CHANGES} an approval can show one by one. Do it in smaller parts, or in the ERP.`;
  const size = stable(normalPlan(changes)).length;
  if (size > MAX_PLAN_CHARS) return `What it would change is too long to show in full (${size} characters). Do it in smaller parts, or in the ERP.`;
  return null;
}


/** The plan as the card's lines: one heading per record, then each field before -> after. */
export function planLines(changes: PlanChange[]): string[] {
  const lines: string[] = [];
  normalPlan(changes).forEach((c, i) => {
    const kind = c.action.split('.').pop();
    lines.push(`${i + 1}. ${tableWord(c.table)} ${idEnding(String(c.id))} (${kind === 'insert' ? 'new' : kind === 'delete' ? 'deleted' : kind === 'update' ? 'changed' : 'written'})`);
    const keys = [...new Set([...Object.keys(c.before ?? {}), ...Object.keys(c.after ?? {})])];
    for (const k of keys) lines.push(`   ${fieldLabel(k)}: ${c.before ? valueWords(k, columnRm(k, c.before[k])) : '(new)'} -> ${c.after ? valueWords(k, columnRm(k, c.after[k])) : '(deleted)'}`);
  });
  return lines;
}

/** Whether a plan deletes anything, a row or a soft delete (a changed record marked deleted, as the fence reads a
 *  body: mcpCatalog isDeleteAction): the AI Connector never deletes (owner rule, 15 Dec 2026). */
export const planDeletes = (changes: PlanChange[]): boolean =>
  changes.some(c => /\.delete$/.test(c.action) || (/\.update$/.test(c.action) && isDeleteAction(c.after)));

/** The plan as the approval page's rows: one per field, named by its record, now and after, in words. */
export function planFields(changes: PlanChange[]): { field: string; now: unknown; after: unknown }[] {
  return normalPlan(changes).flatMap(c => {
    const isNew = /\.insert$/.test(c.action);
    return [...new Set([...Object.keys(c.before ?? {}), ...Object.keys(c.after ?? {})])].map(k => ({
      field: `${tableWord(c.table)} ${idEnding(String(c.id))}: ${fieldLabel(k)}`,
      now: isNew ? '(new record)' : c.before ? valueWords(k, columnRm(k, c.before[k]) ?? null) : '(not shown)',
      after: c.after ? valueWords(k, columnRm(k, c.after[k]) ?? null) : '(deleted)',
    }));
  });
}
