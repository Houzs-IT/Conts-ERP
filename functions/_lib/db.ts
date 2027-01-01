/** Postgres helpers (Supabase, schema `pos`, reached through Hyperdrive). Money is
 *  integer sen everywhere — never a float. Call sites still write `?` placeholders;
 *  they are numbered ($1, $2, …) here so the rest of the API needed no rewrite. */
import postgres from 'postgres';
import { maskSecrets } from './auditMask';
import { ReadMeter } from './readMeter';
import { inReview, reviewSql, sideKey } from './reviewSide';
// @ts-expect-error -- node:async_hooks comes from the nodejs_compat flag (wrangler.toml); the project has no @types/node.
import { AsyncLocalStorage as ALS } from 'node:async_hooks';

export interface Env {
  HYPERDRIVE: { connectionString: string };
  SESSION_SECRET: string;
  /** R2 bucket for photos and documents (theconts-media / theconts-media-staging). Optional in the
   *  type since local dev without the binding still needs upload endpoints to fail cleanly (501). */
  MEDIA?: R2Bucket;
  /** The maintenance switch (systemUpgrade.ts): this system's name at the IT Hub, and the emergency opening. Without the name it does nothing. */
  SYSTEM_UPGRADE_CODE?: string;
  SYSTEM_UPGRADE_FORCE_OPEN_UNTIL?: string;
  /** Channex channel-manager API key. Set on the preview environment only while we test against their staging demo property — see TODO.md. */
  CHANNEX_API_KEY?: string;
  /** Shared secret Channex sends back as X-Channex-Webhook-Secret on every webhook call, so we can tell a real Channex call from anyone else who finds the URL. */
  CHANNEX_WEBHOOK_SECRET?: string;
  /** Channex server (wrangler.toml var): https://staging.channex.io on preview, https://app.channex.io on production. */
  CHANNEX_BASE_URL?: string;
  /** Houzs Connect guest-messaging push (functions/_lib/connect.ts). CONNECT_WEBHOOK_URL is the Connect
   *  server (defaults to https://chat.houzscentury.com in code if unset); CONNECT_WEBHOOK_KEY is the shared
   *  x-connect-key secret Nico provides. With the KEY unset the whole feature is inert — nothing is sent.
   *  CONNECT_AUTOMATIONS (optional) lists the automation names operators may pick (JSON array or comma-
   *  separated); empty means the UI offers a free-text name. */
  CONNECT_WEBHOOK_URL?: string;
  CONNECT_WEBHOOK_KEY?: string;
  CONNECT_AUTOMATIONS?: string;
  /** HostPlatform External API (functions/_lib/hostplatform.ts): its server (wrangler.toml var) and our access token
   *  (secret). HostPlatform has no test server for us, so both point at the live one; with either unset nothing is pulled. */
  HOSTPLATFORM_BASE_URL?: string;
  HOSTPLATFORM_ACCESS_TOKEN?: string;
  /** Secret HostPlatform sends in the x-hostplatform-secret header on every webhook call (functions/api/integrations/hostplatform-webhook.ts). Unset: the webhook refuses every call. */
  HOSTPLATFORM_WEBHOOK_SECRET?: string;
  /** The supply chain engine (engine/): its server, its site, and the secret the two servers share for
   *  signing people in. Supply chain uses the built-in screens wherever these are not all set. */
  SCM_ENGINE_API?: string;
  SCM_ENGINE_SITE?: string;
  SCM_ENGINE_SSO_SECRET?: string;
  /** The store review copy of the engine (engine/backend/src/review). Only a reviewer request is given these, under the
   *  three names above (functions/_lib/reviewSide.ts reviewEngine); unset, the reviewer has no supply chain. */
  REVIEW_SCM_ENGINE_API?: string;
  REVIEW_SCM_ENGINE_SITE?: string;
  REVIEW_SCM_ENGINE_SSO_SECRET?: string;
  /** The cron worker's key for the engine's email retries (engineMailOutbox in cronJobs.ts); the same value is the
   *  engine's CONTS_CRON_SECRET. Unset: failed Mail Center emails are not retried. */
  CONTS_CRON_SECRET?: string;
  /** IT Support (functions/_lib/itHub.ts): the Houzs IT Hub's address and Conts's key for it. IT requests are kept
   *  there, not here. With either unset the IT Support screen says it is not connected. */
  IT_HUB_URL?: string;
  IT_HUB_API_KEY?: string;
  /** Houzs Connect (the company chat) sends this as a Bearer token to POST /api/connect/verify-login when Conts staff
   *  sign in there; the same value is CONTS_LOGIN_KEY on the houzs-connect Worker. Unset: no Conts account can sign in to Connect. */
  CONNECT_LOGIN_KEY?: string;
  /** Where Houzs Connect is told that a password changed or an account ended (functions/_lib/connectNotify.ts). Unset:
   *  https://chat.houzscentury.com. */
  CONNECT_BASE_URL?: string;
  /** The site's own built files (Pages binds this itself); read for /version.json by the IT Hub health report. */
  ASSETS?: Fetcher;
  /** The website's address, for the cron worker (it has no request to read it from): it asks the website there
   *  to send the IT Hub its health report. Set in wrangler.cron.toml. */
  APP_ORIGIN?: string;
  /** "staging" on the preview environment only: lets management view the system as another account
   *  (functions/api/auth/view-as.ts). Never set on production. */
  VIEW_AS?: string;
  /** Encrypts each person's two-step sign-in secret at rest (functions/_lib/twoFactor.ts). Without it, setting up
   *  two-step sign-in is refused with a plain message; signing in with a password still works. */
  TOTP_ENC_KEY?: string;
  /** Anthropic API key for AI draft replies to reviews (functions/_lib/aiDraft.ts), a Pages secret. Unset: the
   *  Draft reply button says AI drafting is not set up. Same name as the engine's own key; set separately. */
  ANTHROPIC_API_KEY?: string;
  /** Local checks only: a pretend AI service instead of Anthropic's (scripts/api-checks/messages-ai-draft.mjs). */
  ANTHROPIC_BASE_URL?: string;
  /** Local dev only (.dev.vars): local Hyperdrive drops search_path from the connection string. */
  DB_SEARCH_PATH?: string;
  /** Set only on the copy of env that transaction() hands its callback: every query through that copy runs on the
   *  transaction's one connection. Never set in wrangler. */
  TX?: postgres.TransactionSql;
  /** Store-reviewer mode (functions/_lib/review.ts): the Hyperdrive config of the confined review login (production
   *  only). Unbound, the reserved reviewer sign-ins are refused and nothing else differs. */
  REVIEW_HYPERDRIVE?: { connectionString: string };
  /** Set only on the env review.ts builds for a reviewer request. Never set in wrangler. */
  REVIEW?: true;
}

// count(*) and sum() come back from Postgres as strings (int8 / numeric). The API
// and the UI treat them as numbers, so parse them here once.
const types = {
  number: { to: 20, from: [20, 1700], serialize: (x: unknown) => String(x), parse: (x: string) => Number(x) },
};

const numbered = (sql: string) => { let i = 0; return sql.replace(/\?/g, () => `$${++i}`); };

/** Connections one request's client may hold open at once. Production reaches Supabase through its session pooler,
 *  which admits 15 clients in all (log: "EMAXCONNSESSION max clients reached in session mode - max clients are
 *  limited to pool_size: 15", 11 Oct 2026). Each statement used to open and close its own connection, about 20 for
 *  one unit page. One connection per request is enough: postgres.js sends a request's statements down it back to back
 *  without waiting for each answer, but only statements with no values: with prepare: false one that carries a value
 *  (a `?`) is described first, which costs two waits, and holds back every statement after it until it is answered
 *  (Oct 2026, about 30 ms each from the office to Supabase). Fewer such statements is what makes a page faster.
 *  Measured against a 15-client Postgres with ten people opening unit pages at once,
 *  1 gave a 45 ms median and 60-95 ms slowest; 2 and 3 were no faster in the middle and ran over the limit, so their
 *  slowest pages waited 0.4-1.7 s on the retry below. */
const PER_REQUEST = 1;

const open = (env: Env, max: number) => {
  keepSides(env);
  const url = env.HYPERDRIVE.connectionString;
  return postgres(url, { max, prepare: false, fetch_types: false, types,
    // A reviewer's request gives up on a database that does not answer (review.ts); staff keep the default.
    ...(env.REVIEW ? { connect_timeout: 8 } : {}),
    connection: env.DB_SEARCH_PATH ? { options: `-c search_path=${env.DB_SEARCH_PATH}` } : {} });
};

/** A reviewer's work never runs on the real database, whatever env it was handed (functions/_lib/review.ts). */
function keepSides(env: Env) {
  if (inReview() && !env.REVIEW) throw new Error('A review request may not use the real database.');
}

/** The pooler refuses a connection that would exceed its client limit before any statement is sent, so retrying
 *  that refusal cannot run anything twice. Any other error is thrown as it is. */
// Supabase's pooler says EMAXCONNSESSION; Postgres itself says "too many clients" / "remaining connection slots are reserved".
export const poolFull = (e: unknown) => /EMAXCONNSESSION|max clients reached|too many clients|remaining connection slots/i.test(e instanceof Error ? e.message : String(e));

/** The database could not be reached, or dropped the connection, before answering: the pool full (above), a refused,
 *  reset or timed-out connection (postgres.js CONNECT_TIMEOUT / CONNECTION_*, the socket's ECONN*), Hyperdrive or the
 *  Worker's socket giving up, or Postgres starting up or shutting down (SQLSTATE class 08, 57P01-57P03). A read that
 *  meets one is worth asking again a moment later, so the API answers it as busy (503). A real SQL error (a bad column,
 *  a constraint, a timeout on a slow query) is none of these and stays a fault. */
const CONNECTION_CODES = new Set(['CONNECT_TIMEOUT', 'CONNECTION_CLOSED', 'CONNECTION_ENDED', 'CONNECTION_DESTROYED', 'ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'EPIPE', 'ENOTFOUND', 'EAI_AGAIN', '57P01', '57P02', '57P03']);
const CONNECTION_TEXT = /Network connection lost|connection attempt failed|connection (?:terminated|refused|reset|closed)|failed to connect|could not connect|Hyperdrive|socket hang up|write CONNECTION_CLOSED/i;
export function transientDb(e: unknown): boolean {
  if (poolFull(e) || /too many connections for role/i.test(e instanceof Error ? e.message : String(e))) return true;
  const code = String((e as { code?: unknown } | null)?.code ?? '');
  if (CONNECTION_CODES.has(code) || /^08[0-9A-Z]{3}$/.test(code)) return true;
  return CONNECTION_TEXT.test(e instanceof Error ? e.message : String(e));
}

async function retryPoolFull<T>(work: () => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await work();
    } catch (e) {
      // The store reviewer's login has a small connection limit (scripts/lib/review-clone.mjs): answer busy at once.
      if (!poolFull(e) || attempt >= (inReview() ? 1 : 5)) throw e;
      await new Promise(r => setTimeout(r, 100 * 2 ** attempt + Math.random() * 100));
    }
  }
}

/** A client of its own, closed when `work` ends: for code outside a request (the scheduled worker), background work
 *  that outlives its request's client, and transactions. */
async function onOwnConnection<T>(work: (db: postgres.Sql) => Promise<T>, env: Env): Promise<T> {
  return retryPoolFull(async () => {
    const db = open(env, 1);
    try {
      return await work(db);
    } finally {
      await db.end({ timeout: 0 });
    }
  });
}

/** One client per request, opened on its first statement and closed once the response is ready. A Worker may not use a socket opened by another request, so a client is
 *  never shared across requests: each request gets its own store through `withRequestDb` (functions/api/_middleware.ts). */
interface RequestDb { db?: postgres.Sql; demoDb?: postgres.Sql; closed: boolean; reads: ReadMeter }
interface Store<T> { run<R>(store: T, fn: () => R): R; getStore(): T | undefined }
const requestDb: Store<RequestDb> = new ALS();

export async function withRequestDb<T>(fn: () => Promise<T>, waitUntil: (p: Promise<unknown>) => void): Promise<T> {
  const store: RequestDb = { closed: false, reads: new ReadMeter() };
  try {
    return await requestDb.run(store, fn);
  } finally {
    // Marked closed first, so a statement from work queued with waitUntil that starts later opens its own client;
    // one already running on this client is let finish (up to 10 s) before the sockets close.
    store.closed = true;
    const db = store.db, ddb = store.demoDb;
    store.db = undefined;
    store.demoDb = undefined;
    if (db) waitUntil(db.end({ timeout: 10 }).catch(() => {}));
    if (ddb) waitUntil(ddb.end({ timeout: 10 }).catch(() => {}));
  }
}

/** Work that runs after the response (waitUntil): one client of its own for all of it, closed when it ends. Without
 *  this, work still going when its request's client has closed opened and closed a client for every statement it made
 *  (onOwnConnection above): about ten connects in a row for one turnover sweep or Channex flush. Never throws. */
export function afterResponse(waitUntil: (p: Promise<unknown>) => void, work: () => Promise<unknown>): Promise<void> {
  const done = withRequestDb(work, waitUntil).then(() => {}, e => console.error('background work failed', e));
  waitUntil(done);
  return done;
}

/** The role `pos_app` has search_path = pos, so table names stay unqualified. In Demo mode each statement runs in a
 *  transaction of its own that puts demo_pos ahead of pos (SET LOCAL, which a pooled connection allows), so the same
 *  SQL reads real plus demo rows and writes only into the demo store (migration 0203). */
async function send<T>(env: Env, sql: string, args: unknown[]): Promise<T[]> {
  keepSides(env);
  if (env.REVIEW) sql = reviewSql(sql);
  const demo = inDemo();
  if (demo) sql = await demoSql(env, sql);
  if (env.TX) return (await env.TX.unsafe(numbered(sql), args as never[])) as unknown as T[];
  const who = stampFor(sql);
  const store = requestDb.getStore();
  if (!store || store.closed) {
    return onOwnConnection(async db => (demo ? demoStatement<T>(db, sql, args, who) : plainStatement<T>(db, sql, args, who)), env);
  }
  if (demo) {
    const ddb = store.demoDb ??= open(env, PER_REQUEST);
    return retryPoolFull(() => demoStatement<T>(ddb, sql, args, who));
  }
  const db = store.db ??= open(env, PER_REQUEST);
  return retryPoolFull(() => plainStatement<T>(db, sql, args, who));
}

async function query<T>(env: Env, sql: string, args: unknown[]): Promise<T[]> {
  const rows = await send<T>(env, sql, args);
  requestDb.getStore()?.reads.add(sql, rows);
  return rows;
}
/** What the current request has read so far; undefined outside a request. */
export const requestReads = (): ReadMeter | undefined => requestDb.getStore()?.reads;

/* ------------------------------------------------------------------ *
 * Who is acting (migration 0473, the audit trail). The session middleware runs each signed-in request through
 * runAsActor(). A statement that writes is then sent in a transaction of its own that first sets app.actor_id,
 * app.actor_label and app.on_behalf_of (set_config local to that transaction, so a pooled connection never carries
 * them to another request), the two sent together as in Demo mode. The row trigger pos.audit_row_change() reads them;
 * a write with none set (Channex, HostPlatform, the scheduled worker) is recorded as System.
 * ------------------------------------------------------------------ */
/** `via`: 'ai_connector' for a write the AI Connector makes after the person confirmed it (the session middleware sets
 *  it); the audit rows of that write carry it as their source (audit() below, and app.via for migration 0475's trigger). */
export interface Actor { id: string; label: string; onBehalfOf?: string | null; via?: 'ai_connector' | 'import' }
const actorScope: Store<Actor> = new ALS();

/** The signed-in person this request (or work it started) acts as, or null for system work. */
export const currentActor = (): Actor | null => actorScope.getStore() ?? null;

/** Runs `fn` as `actor`: every write it makes is stamped with them. Only the session middleware calls this. */
export const runAsActor = <T>(actor: Actor, fn: () => Promise<T>): Promise<T> => actorScope.run(actor, fn);

/** Runs `fn` as a channel / OTA import or sync (live test, 14 Dec 2026: an imported reservation had no history): every
 *  row it writes is recorded with source 'import', by the person who ran it, or by System when nobody did (a webhook,
 *  the scheduled worker). An empty actor id is System to the trigger (migration 0475). */
export const runAsImport = <T>(fn: () => Promise<T>): Promise<T> => {
  const by = currentActor();
  return actorScope.run({ id: by?.id ?? '', label: by?.label ?? 'System', onBehalfOf: by?.onBehalfOf ?? null, via: 'import' }, fn);
};

/** A statement that may change rows (a plain read never needs the stamp, and is not slowed by it). */
const WRITES = /\b(insert|update|delete|merge)\b/i;
const stampFor = (sql: string): Actor | null => { const a = currentActor(); return a && WRITES.test(sql) ? a : null; };
const STAMP_SQL = `select set_config('app.actor_id', $1, true), set_config('app.actor_label', $2, true), set_config('app.on_behalf_of', $3, true), set_config('app.via', $4, true)`;
const stampArgs = (a: Actor) => [a.id, a.label.slice(0, 200), (a.onBehalfOf ?? '').slice(0, 300), a.via ?? ''];

async function plainStatement<T>(db: postgres.Sql, sql: string, args: unknown[], who: Actor | null): Promise<T[]> {
  if (!who) return (await db.unsafe(numbered(sql), args as never[])) as unknown as T[];
  const [, rows] = await db.begin(tx => [tx.unsafe(STAMP_SQL, stampArgs(who) as never[]), tx.unsafe(numbered(sql), args as never[])]);
  return rows as unknown as T[];
}

/* ------------------------------------------------------------------ *
 * Demo mode (migration 0203). A request the session middleware runs through runDemo() reads and writes demo_pos:
 * real rows live plus the demo store, every change landing in the store. Which requests do is written in the
 * middleware (DEMO_LIVE, DEMO_REFUSED), never chosen by a screen.
 * ------------------------------------------------------------------ */
const DEMO_PATH = 'demo_pos, pos';
const demoScope: Store<{ demo: true }> = new ALS();

/** Whether this request (or work it started) is in Demo mode. */
export const inDemo = (): boolean => demoScope.getStore()?.demo === true;

/** Runs `fn` in Demo mode: every statement it makes is demo, and every id it makes with crypto.randomUUID starts
 *  demo-. Only the session middleware calls this. */
export const runDemo = <T>(fn: () => Promise<T>): Promise<T> => demoScope.run({ demo: true }, fn);

/** Ids made in Demo mode start demo-: easy to tell apart, and 0199's rule on the money and channel tables
 *  (pos.refuse_demo_ids) would refuse one that ever reached them. */
const plainUuid = crypto.randomUUID.bind(crypto);
try {
  Object.defineProperty(crypto, 'randomUUID', {
    configurable: true, writable: true,
    value: () => (inDemo() ? `demo-${plainUuid()}` : plainUuid()) as ReturnType<Crypto['randomUUID']>,
  });
} catch { /* a runtime that refuses keeps plain ids; the overlay still keeps every Demo mode write out of pos */ }

/** Tables Demo mode reads live and never writes (demo.live_only() in migration 0203). */
const DEMO_LIVE_ONLY = new Set(['payouts', 'user_sessions', 'password_reset_tokens', 'user_backup_codes', 'login_events']);
/** Running numbers: Demo mode copies the real ones into the store before its first upsert, so a demo booking or
 *  document number carries on from the real one instead of starting again at 1. */
const DEMO_SEED_FIRST = new Set(['booking_ref_counters', 'document_counters']);

/** The two things a view cannot do: lock rows (FOR UPDATE over a UNION) and be an ON CONFLICT target (it has no
 *  unique index). In Demo mode the lock is dropped and an upsert goes straight into the table's demo store, which
 *  carries the pos table's unique indexes. A key only the real table has is then written as a new demo row that
 *  stands in for the real one. */
async function demoSql(env: Env, sql: string): Promise<string> {
  let out = sql.replace(/\s+FOR\s+(?:NO\s+KEY\s+)?(?:UPDATE|SHARE)(?:\s+OF\s+[a-z_]\w*(?:\s*,\s*[a-z_]\w*)*)?(?:\s+(?:NOWAIT|SKIP\s+LOCKED))?/gi, '');
  if (/\bON\s+CONFLICT\b/i.test(out)) {
    const seed: string[] = [];
    out = out.replace(/\bINSERT\s+INTO\s+([a-z_][a-z0-9_]*)\b(?!\s*\.)/gi, (m, t: string) => {
      const name = t.toLowerCase();
      if (name === 'demo' || DEMO_LIVE_ONLY.has(name)) return m;
      if (DEMO_SEED_FIRST.has(name)) seed.push(name);
      return `INSERT INTO demo.${name}`;
    });
    for (const t of seed) await query(env, 'SELECT demo.shadow_all(?) AS x', [t]);
  }
  return out;
}

/** One Demo mode statement in a transaction of its own: demo_pos first on the search path, then the statement, the
 *  two sent together. */
async function demoStatement<T>(db: postgres.Sql, sql: string, args: unknown[], who: Actor | null = null): Promise<T[]> {
  const out = await db.begin(tx => [
    tx.unsafe(`set local search_path = ${DEMO_PATH}`),
    ...(who ? [tx.unsafe(STAMP_SQL, stampArgs(who) as never[])] : []),
    tx.unsafe(numbered(sql), args as never[]),
  ]);
  return out[out.length - 1] as unknown as T[];
}

/** Runs `fn` in one database transaction: every all/one/run/audit given the env it receives commits together, or
 *  none of them does if it throws. Used where a money action and its approval must land as one. It takes a connection
 *  of its own rather than one of the request's: a statement inside `fn` that was given the outer env would otherwise
 *  wait for the very connection the transaction holds. In Demo mode the transaction reads and writes demo_pos. */
export async function transaction<T>(env: Env, fn: (tx: Env) => Promise<T>): Promise<T> {
  if (env.TX) return fn(env);
  const demo = inDemo();
  const who = currentActor();
  return onOwnConnection(async db => (await db.begin(async sql => {
    if (demo) await sql.unsafe(`set local search_path = ${DEMO_PATH}`);
    if (who) await sql.unsafe(STAMP_SQL, stampArgs(who) as never[]);
    return fn({ ...env, TX: sql });
  })) as T, env);
}

export async function all<T = Record<string, unknown>>(env: Env, sql: string, ...args: unknown[]) {
  return query<T>(env, sql, args);
}

export async function one<T = Record<string, unknown>>(env: Env, sql: string, ...args: unknown[]) {
  return (await query<T>(env, sql, args))[0] ?? null;
}

export async function run(env: Env, sql: string, ...args: unknown[]) {
  await query(env, sql, args);
}

export function json(data: unknown, status = 200, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', ...headers },
  });
}

/** The error envelope every endpoint uses — see api.md. `message` is user-safe. */
export function fail(code: string, message: string, status = 400, fields?: Record<string, string>) {
  return json({ error: { code, message, ...(fields ? { fields } : {}) } }, status);
}

export function nowIso() { return new Date().toISOString(); }

/** Today's date in Kuala Lumpur, yyyy-mm-dd. The Worker's clock is UTC, so nowIso().slice(0, 10) is yesterday until 08:00. */
export function mytToday() { return new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10); }

/** A unique-number clash (Postgres 23505 on a ..._number_key / ..._no_key constraint): two documents picked the same
 *  next number at the same moment. The caller takes the next number and tries again. */
export function isNumberClash(e: unknown) {
  const x = e as { code?: string; constraint_name?: string } | null;
  return x?.code === '23505' && /_(?:number|no)_key$/.test(x.constraint_name ?? '');
}

/** Audit is not optional on financial or destructive actions — see schema.sql. Secret-shaped values are masked before
 *  the row is written (auditMask.ts), and the real person behind the account (runAsActor's onBehalfOf) is kept when
 *  the database has migration 0473. Outside a transaction a failed audit row is logged and the action goes on; inside
 *  one (a money action and its record, transaction() above) it fails the whole, as before. */
export async function audit(env: Env, e: {
  actorId: string | null; actorLabel: string; action: string;
  entityTable: string; entityId: string;
  before?: unknown; after?: unknown; source?: string; onBehalfOf?: string | null;
}) {
  const actor = currentActor();
  const behalf = e.onBehalfOf ?? (actor && actor.id === e.actorId ? actor.onBehalfOf ?? null : null);
  const values = [e.actorId, e.actorLabel, e.action, e.entityTable, e.entityId,
    e.before ? JSON.stringify(maskSecrets(e.before)) : null,
    e.after ? JSON.stringify(maskSecrets(e.after)) : null,
    e.source ?? (actor?.via === 'import' ? 'import' : actor && actor.id === e.actorId && actor.via ? actor.via : 'web'), nowIso()];
  try {
    if (behalf && await auditBehalfReady(env)) {
      await run(env,
        `INSERT INTO audit_log (actor_id, actor_label, action, entity_table, entity_id, before_state, after_state, source, occurred_at, on_behalf_of)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, ...values, behalf.slice(0, 300));
    } else {
      await run(env,
        `INSERT INTO audit_log (actor_id, actor_label, action, entity_table, entity_id, before_state, after_state, source, occurred_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`, ...values);
    }
  } catch (err) {
    if (env.TX) throw err;
    console.error('Audit row not recorded', e.action, e.entityTable, e.entityId, err);
  }
}

/** Migration 0473's audit_log.on_behalf_of, looked up once per isolate (again after a minute while it is missing). */
const behalfSeen: { real?: boolean | number; review?: boolean | number } = {};
async function auditBehalfReady(env: Env): Promise<boolean> {
  const side = sideKey(env), seen = behalfSeen[side];
  if (seen === true) return true;
  if (typeof seen === 'number' && Date.now() - seen < 60_000) return false;
  const row = await one<{ n: number }>(env, `SELECT count(*) AS n FROM information_schema.columns WHERE table_schema = 'pos' AND table_name = 'audit_log' AND column_name = 'on_behalf_of'`);
  const found = Number(row?.n ?? 0) > 0;
  behalfSeen[side] = found ? true : Date.now();
  return found;
}
