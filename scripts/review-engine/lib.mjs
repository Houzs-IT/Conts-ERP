// The engine store review copy's database: structure from this repository's migrations (never rows from anywhere),
// then the invented seed. Used by build.mjs (the manual build) and screens-check.mjs.
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import postgres from 'postgres';
import { splitSqlStatements } from '../../engine/backend/scripts/lib/split-sql.mjs';
import { pgSslMode } from '../../engine/backend/scripts/lib/pg-ssl-mode.mjs';
import { seed } from './seed.mjs';
import { OFFICE } from '../lib/review-seed.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
export const SCHEMAS = ['public', 'scm', 'pos'];
export const EXTENSION_SCHEMA = 'extensions';
/** The copy's database login; the review Worker refuses any other (engine/backend/src/review/proof.ts). */
export const REVIEW_LOGIN = 'review_app';
export const MARKER_TABLE = 'review_copy_marker';
/** Kept outside the rebuilt schemas: it says a database is ours to empty, also after a build that stopped half way. */
const OWNED = 'review_meta';
export const CONFIRM_PHRASE = 'REBUILD THE ENGINE REVIEW COPY';
/** The projects this build must never write to. */
const DENIED_REFS = ['cweomoenhsjvsxfsmiiw', 'ecgyrmblqfxvbfjlqkdq'];
/** The only rows taken from the migrations: fixed pick lists the screens and the seed lean on. Nothing else is copied. */
const BATCH = 200;
const LOOKUPS = ['scm.product_category_groups', 'scm.product_sub_categories', 'scm.product_uoms', 'public.project_flow_steps'];

export const isLoopback = (url) => { try { return ['127.0.0.1', 'localhost'].includes(new URL(url).hostname); } catch { return false; } };
export const open = (url) => postgres(url, { ssl: pgSslMode(url), prepare: false, max: 1, onnotice: () => {} });

/** Why this address may not be built into; null when it may. A hosted one must name the project that was declared. */
export function targetProblem(url, declaredRef) {
  let u;
  try { u = new URL(url); } catch { return 'the review database address is not an address'; }
  if (!/^postgres(ql)?:$/.test(u.protocol)) return 'the review database address is not a Postgres address';
  if (DENIED_REFS.some((ref) => decodeURIComponent(url).toLowerCase().includes(ref) || String(declaredRef ?? '').toLowerCase().includes(ref))) {
    return 'that is the live or the staging project';
  }
  // A query string can name another host or user than the ones checked here.
  if (u.search && !/^\?sslmode=require$/.test(u.search)) return 'the review database address may not carry settings';
  if (isLoopback(url)) return null;
  if (!/^[a-z0-9]{20}$/.test(declaredRef ?? '')) return 'name the review project (REVIEW_PROJECT_REF)';
  const user = decodeURIComponent(u.username).toLowerCase();
  const direct = u.hostname.toLowerCase() === `db.${declaredRef}.supabase.co`;
  const pooled = u.hostname.toLowerCase().endsWith('.pooler.supabase.com') && user.endsWith(`.${declaredRef}`);
  return direct || pooled ? null : 'the address is not the declared review project';
}

const onDatabase = (url, name) => { const u = new URL(url); u.pathname = `/${name}`; return u.href; };

/** Drops and creates a database of that name on the scratch server (this machine only). */
export async function freshDatabase(scratchUrl, name) {
  if (!isLoopback(scratchUrl)) throw new Error('the scratch server must be on this machine');
  if (!/^review_[a-z_]+$/.test(name)) throw new Error('a scratch database is named review_*');
  const admin = open(scratchUrl);
  try {
    await admin.unsafe(`drop database if exists ${name} with (force)`);
    await admin.unsafe(`create database ${name}`);
    // What a hosted project already has before anything is loaded.
    for (const role of ['anon', 'authenticated', 'service_role']) {
      await admin.unsafe(`do $$ begin if not exists (select 1 from pg_roles where rolname = '${role}') then create role ${role} nologin; end if; end $$`);
    }
  } finally {
    await admin.end({ timeout: 5 });
  }
  return onDatabase(scratchUrl, name);
}

/** Every column and function of the three schemas, one line each. */
const shape = async (db) => new Set((await db`
  select n.nspname || '.' || c.relname || '.' || a.attname || ' ' || c.relkind::text || ' ' || a.atttypid::regtype::text as line
    from pg_class c join pg_namespace n on n.oid = c.relnamespace join pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
   where n.nspname in ${db(SCHEMAS)} and c.relkind::text in ('r', 'p', 'v', 'm')
  union all select n.nspname || '.' || p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')'
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ${db(SCHEMAS)}`).map((r) => r.line.replaceAll('extensions.', '')));

/** Applies every migration to a scratch database and reads its structure back out. Carries no rows. */
export async function buildStructure(scratchUrl, pgDump = 'pg_dump') {
  const url = await freshDatabase(scratchUrl, 'review_structure');
  const db = open(url);
  try {
    await db`create schema if not exists extensions`;
    // The three settings the script reads are all given here, so nothing comes from a local vars file.
    execFileSync(process.execPath, [path.join(ROOT, 'scripts/migrate-pg.mjs')], {
      cwd: ROOT, stdio: ['ignore', 'ignore', 'pipe'], env: { ...process.env, DATABASE_URL: url, POS_APP_PASSWORD: '', SCM_ENGINE_PASSWORD: '' },
    });
    const dump = execFileSync(pgDump, ['--schema-only', '--no-owner', '--no-privileges', '--no-comments', ...SCHEMAS.map((s) => `--schema=${s}`), url],
      { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
    const extensions = (await db`select e.extname from pg_extension e join pg_namespace n on n.oid = e.extnamespace
      where n.nspname = ${EXTENSION_SCHEMA} order by 1`).map((r) => r.extname);
    const lookups = [];
    for (const table of LOOKUPS) lookups.push({ table, rows: (await db`select to_jsonb(t) as row from ${db(table)} t`).map((r) => r.row) });
    return { statements: statementsOf(dump), extensions, shape: await shape(db), lookups };
  } finally {
    await db.end({ timeout: 5 });
  }
}

/** The dump as statements: no psql commands, and the schemas themselves are made by the load. */
export function statementsOf(dump) {
  const text = dump.replace(/^\\(un)?restrict .*$/gm, '').replace(/^CREATE SCHEMA (public|scm|pos);$/gm, '');
  return splitSqlStatements(text);
}

/** Stops unless the database is empty or one an earlier run of this build marked as its own. */
async function preflight(db) {
  const [state] = await db`select to_regclass(${`${OWNED}.copy`}) is not null as ours,
    (select count(*)::int from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname in ${db(SCHEMAS)}) as objects,
    (select count(*)::int from pg_extension e join pg_namespace n on n.oid = e.extnamespace where n.nspname in ${db(SCHEMAS)}) as strays`;
  if (!state.ours && state.objects) throw new Error('the review database already holds tables that this build did not make');
  if (state.strays) throw new Error('an extension sits in a schema the rebuild drops');
}

/** The same questions asked without writing anything. */
export async function checkTarget(url) {
  const db = open(url);
  try {
    await db.begin('read only', (tx) => preflight(tx));
  } finally {
    await db.end({ timeout: 5 });
  }
}

/** Drops what the last build left, a few relations to a transaction: a whole schema at once runs out of locks. */
async function empty(db) {
  await db.unsafe(`create schema if not exists ${OWNED}`);
  await db.unsafe(`create table if not exists ${OWNED}.copy (made_at timestamptz not null default now())`);
  await db.unsafe(`revoke all on schema ${OWNED} from public`);
  await db.unsafe(`drop table if exists public.${MARKER_TABLE}`);
  for (const [kind, what] of [['v', 'view'], ['m', 'materialized view'], ['r', 'table']]) {
    for (;;) {
      const names = await db`select format('%I.%I', n.nspname, c.relname) as name from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where n.nspname in ${db(SCHEMAS)} and c.relkind::text = ${kind} and not c.relispartition limit 40`;
      if (!names.length) break;
      await db.unsafe(`drop ${what} if exists ${names.map((r) => r.name).join(', ')} cascade`);
    }
  }
  for (const s of SCHEMAS) await db.unsafe(`drop schema if exists ${s} cascade`);
  for (const s of [...SCHEMAS, EXTENSION_SCHEMA]) await db.unsafe(`create schema if not exists ${s}`);
}

/** The review login and what it, and the REST API's service role, may touch. Nothing for anon or signed-in users. */
async function grant(tx, password) {
  const [login] = await tx`select 1 from pg_roles where rolname = ${REVIEW_LOGIN}`;
  if (!login && !password) throw new Error('the review login does not exist yet: give it a password (REVIEW_APP_PASSWORD)');
  if (password && !/^[A-Za-z0-9_-]{24,}$/.test(password)) throw new Error('REVIEW_APP_PASSWORD: 24 or more letters, digits, - or _');
  if (!login) await tx.unsafe(`create role ${REVIEW_LOGIN} login password '${password}'`);
  else if (password) await tx.unsafe(`alter role ${REVIEW_LOGIN} login password '${password}'`);
  await tx.unsafe(`alter role ${REVIEW_LOGIN} set search_path = public, ${EXTENSION_SCHEMA}`);
  const all = SCHEMAS.join(', ');
  await tx.unsafe(`
    revoke all on schema ${all} from public, anon, authenticated;
    revoke all on all tables in schema ${all} from anon, authenticated;
    revoke all on all sequences in schema ${all} from anon, authenticated;
    revoke all on all functions in schema ${all} from public, anon, authenticated;
    grant usage on schema ${all}, ${EXTENSION_SCHEMA} to ${REVIEW_LOGIN}, service_role;
    grant all on all tables in schema ${all} to ${REVIEW_LOGIN}, service_role;
    grant all on all sequences in schema ${all} to ${REVIEW_LOGIN}, service_role;
    grant execute on all functions in schema ${all} to ${REVIEW_LOGIN}, service_role`);
  // Row security stays on where the migrations turned it on; the review login gets its own policy there.
  const guarded = await tx`select format('%I.%I', n.nspname, c.relname) as name from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname in ${tx(SCHEMAS)} and c.relkind::text in ('r', 'p') and c.relrowsecurity`;
  if (guarded.length) await tx.unsafe(guarded.map(({ name }) => `create policy review_copy on ${name} to ${REVIEW_LOGIN} using (true) with check (true)`).join(';\n'));
}

/** Empties the target, loads the structure, fills it, and reads it back on a fresh connection. */
export async function buildCopy({ url, structure, today, password = null }) {
  const db = open(url);
  let written;
  try {
    await preflight(db);
    await empty(db);
    for (const name of structure.extensions) await db.unsafe(`create extension if not exists "${name}" with schema ${EXTENSION_SCHEMA}`);
    // Many statements to a message: one at a time, each waiting for its answer, takes longer than the job may run when
    // the database is far away. The line break ends a trailing comment before the semicolon.
    for (let i = 0; i < structure.statements.length; i += BATCH) {
      const batch = structure.statements.slice(i, i + BATCH).join('\n;\n');
      await db.begin((tx) => tx.unsafe(`set local statement_timeout = 0; set local check_function_bodies = false;\n${batch}`));
    }
    // Seed, grants and marker together: a build that stops before this leaves no marker, and the Worker stays shut.
    written = await db.begin(async (tx) => {
      await tx.unsafe(`set local statement_timeout = 0; set local row_security = on; set local search_path = public, ${EXTENSION_SCHEMA}`);
      const tables = await seed(tx, today, structure.lookups);
      await grant(tx, password);
      const views = await tx`select format('%I.%I', schemaname, matviewname) as name from pg_matviews where schemaname in ${tx(SCHEMAS)}`;
      for (const { name } of views) await tx.unsafe(`refresh materialized view ${name}`);
      await tx.unsafe(`create table public.${MARKER_TABLE} (id uuid primary key default gen_random_uuid())`);
      await tx.unsafe(`insert into public.${MARKER_TABLE} default values`);
      await tx.unsafe(`grant select on public.${MARKER_TABLE} to ${REVIEW_LOGIN}, service_role`);
      await tx.unsafe("notify pgrst, 'reload schema'");
      return tables;
    });
  } finally {
    await db.end({ timeout: 5 });
  }
  const wrong = await verify(url, structure, written);
  if (wrong.length) throw new Error(`built, but the read-back is wrong: ${wrong.join(' | ')}`);
}

/** Has the hosted REST API serve the schemas the engine reads, without the dashboard: Supabase's in-database setting,
 *  which overrides the dashboard's "Exposed schemas" (undo: alter role authenticator reset pgrst.db_schemas). Returns
 *  false where there is no such role or the admin login may not set it. */
export async function exposeSchemas(url) {
  const db = open(url);
  try {
    await db.unsafe("alter role authenticator set pgrst.db_schemas = 'public, scm'");
    await db.unsafe("notify pgrst, 'reload config'");
    await db.unsafe("notify pgrst, 'reload schema'");
    return true;
  } catch {
    return false;
  } finally {
    await db.end({ timeout: 5 });
  }
}

/** What the database says now, as a list of what is wrong with it. */
async function verify(url, structure, written) {
  const db = open(url);
  const wrong = [];
  try {
    const have = await shape(db);
    const missing = [...structure.shape].filter((line) => !have.has(line));
    if (missing.length) wrong.push(`${missing.length} column(s) or function(s) are missing, first: ${missing.slice(0, 3).join('; ')}`);
    // One question for every table: the names are the seed's own.
    const empties = await db.unsafe(written.map((t) => `select '${t}' as name where not exists (select 1 from ${t})`).join(' union all '));
    for (const { name } of empties) wrong.push(`${name} is empty`);
    // The stock list adds up movements and the stock card adds up lots: they must say the same.
    const [stock] = await db`select count(*)::int as n from (
        select item_code, warehouse_id, sum(qty) as q from scm.inventory_balances group by 1, 2 having sum(qty) <> 0) b
      full join (select item_code, warehouse_id, sum(qty_remaining) as q from scm.inventory_lots group by 1, 2 having sum(qty_remaining) <> 0) l
        using (item_code, warehouse_id)
      where b.q is distinct from l.q`;
    if (stock.n) wrong.push(`${stock.n} stock figure(s) differ between the list and the stock card`);
    const [mark] = await db`select count(*)::int as n from public.review_copy_marker`;
    if (mark.n !== 1) wrong.push('the marker is not exactly one row');
    const [reviewer] = await db`select count(*)::int as n from pos.users where id = ${OFFICE.id} and lower(email) = ${OFFICE.email}`;
    if (reviewer.n !== 1) wrong.push('the reviewer is not on the staff list');
    const [rights] = await db`select has_table_privilege(${REVIEW_LOGIN}, 'public.users', 'select') as app,
      has_table_privilege('service_role', 'public.conts_staff', 'select') as rest,
      has_schema_privilege('anon', 'public', 'usage') as anon`;
    if (!rights.app || !rights.rest || rights.anon) wrong.push('the rights on the copy are not the intended ones');
  } finally {
    await db.end({ timeout: 5 });
  }
  return wrong;
}
