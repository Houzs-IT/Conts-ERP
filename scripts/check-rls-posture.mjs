// Who can reach which tables in the Supabase database: row-level security, the public API roles, views, login roles.
// Read-only: one SELECT over the Postgres catalogue. It reads no business rows and changes nothing.
//
//   node scripts/check-rls-posture.mjs --new-key="$HOME/.conts-db-access.pem"
//       make a key pair: the private key goes to that file (keep it out of any checkout), the public key is printed
//   DATABASE_URL=... REPORT_KEY=<public key> node scripts/check-rls-posture.mjs     check, print the report sealed
//   gh run view <run id> --log | node scripts/check-rls-posture.mjs --open=<file>   read a sealed report
//   DATABASE_URL=... node scripts/check-rls-posture.mjs --plain                     check, print it (own machine only)
//
// This repository is public, so its Actions logs are too: there the report is only ever printed sealed to REPORT_KEY.
// Every answer exits 0, because the report is the result. Exit 1 means there is no report: the database could not be
// reached or read, the key or connection string is missing or wrong, or there was nothing to judge (see nothingChecked).
import { createCipheriv, createDecipheriv, createPrivateKey, createPublicKey, diffieHellman, generateKeyPairSync, hkdfSync, randomBytes } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { gunzipSync, gzipSync } from 'node:zlib';
import { pathToFileURL } from 'node:url';

const MARK = 'SEALED-REPORT:';
const der = (key) => key.export({ type: 'spki', format: 'der' });
const readKey = (text) => createPublicKey({ key: Buffer.from(text, 'base64'), type: 'spki', format: 'der' });
const secret = (privateKey, publicKey, salt) => Buffer.from(hkdfSync('sha256', diffieHellman({ privateKey, publicKey }), salt, 'conts-db-access-report', 32));

/** Only the holder of the private key can read the result (X25519, HKDF, AES-256-GCM). */
export function seal(text, publicKeyText) {
  const once = generateKeyPairSync('x25519');
  const from = der(once.publicKey), iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', secret(once.privateKey, readKey(publicKeyText), from), iv);
  const body = Buffer.concat([cipher.update(gzipSync(text)), cipher.final()]);
  return MARK + [from, iv, cipher.getAuthTag(), body].map((b) => b.toString('base64')).join('.');
}

/** Opens every report in `log` (a saved Actions log is fine) that was sealed to this key. */
export function open(log, privateKeyPem) {
  const found = [...log.matchAll(new RegExp(`${MARK}([A-Za-z0-9+/=]+(?:\\.[A-Za-z0-9+/=]+){3})`, 'g'))];
  if (!found.length) throw new Error('There is no sealed report in that text.');
  const key = createPrivateKey(privateKeyPem);
  const opened = found.flatMap((m) => {
    const [from, iv, tag, body] = m[1].split('.').map((s) => Buffer.from(s, 'base64'));
    try {
      const cipher = createDecipheriv('aes-256-gcm', secret(key, readKey(from.toString('base64')), from), iv);
      cipher.setAuthTag(tag);
      return [gunzipSync(Buffer.concat([cipher.update(body), cipher.final()])).toString('utf8')];
    } catch { return []; }
  });
  if (!opened.length) throw new Error('This private key opens none of the sealed reports in that text.');
  return opened.join('\n');
}

const API_ROLES = ['anon', 'authenticated'];

/** Why a report proves nothing, or null. Every exposure count is taken over the public API roles, so without them (or
    without tables) the counts are all zero and would read as a clean database. */
export function nothingChecked(report) {
  const missing = API_ROLES.filter((r) => !report.api_roles_found?.includes(r));
  if (missing.length) return `Nothing was checked: this database has no role named ${missing.join(' or ')}, so nothing can be said about what is open to the public.`;
  if (!(report.relations_examined > 0)) return 'Nothing was checked: no tables or views of ours were found in this database.';
  return null;
}

// Supabase's own schemas are counted apart: we do not manage their access.
export const POSTURE_SQL = `
with managed(name) as (values ('auth'), ('storage'), ('realtime'), ('_realtime'), ('vault'), ('extensions'), ('graphql'), ('graphql_public'),
    ('pgbouncer'), ('supabase_functions'), ('supabase_migrations'), ('net'), ('cron'), ('pgsodium'), ('pgsodium_masks'), ('_analytics'), ('_supavisor')),
api as (select oid, rolname from pg_roles where rolname in ('anon', 'authenticated')),
rel as (
  select c.oid, n.oid as nsp, n.nspname as schema, c.relname as name, c.relkind as kind, c.relowner as owner, c.relrowsecurity as rls, c.relforcerowsecurity as forced,
    n.nspname in (select name from managed) as managed,
    coalesce((select o.option_value::boolean from pg_options_to_table(c.reloptions) o where o.option_name = 'security_invoker'), false) as invoker
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where c.relkind in ('r', 'p', 'v', 'm') and n.nspname <> 'information_schema' and n.nspname !~ '^pg_'
    and not exists (select 1 from pg_depend d where d.classid = 'pg_class'::regclass and d.objid = c.oid and d.deptype = 'e')
),
access as (
  select r.oid, a.rolname as role, has_schema_privilege(a.oid, r.nsp, 'USAGE') as enters,
    has_any_column_privilege(a.oid, r.oid, 'SELECT') as reads,
    has_any_column_privilege(a.oid, r.oid, 'INSERT') or has_any_column_privilege(a.oid, r.oid, 'UPDATE') or has_table_privilege(a.oid, r.oid, 'DELETE') as writes
  from rel r cross join api a
),
item as (
  select r.*, r.schema || '.' || r.name as label,
    coalesce((select bool_or(x.reads) from access x where x.oid = r.oid), false) as granted_read,
    coalesce((select bool_or(x.writes) from access x where x.oid = r.oid), false) as granted_write,
    coalesce((select bool_or(x.reads and x.enters) from access x where x.oid = r.oid), false) as open_read,
    coalesce((select bool_or(x.writes and x.enters) from access x where x.oid = r.oid), false) as open_write,
    coalesce((select bool_or(x.reads and x.enters) from access x where x.oid = r.oid and x.role = 'anon'), false) as anon_read,
    coalesce((select bool_or(x.writes and x.enters) from access x where x.oid = r.oid and x.role = 'anon'), false) as anon_write
  from rel r
),
tab as (select * from item where kind in ('r', 'p')),
vw as (select * from item where kind = 'v'),
fn as (
  select p.oid, n.nspname || '.' || p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')' as label
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where p.prosecdef and p.prorettype <> 'trigger'::regtype and n.nspname not in (select name from managed) and n.nspname <> 'information_schema' and n.nspname !~ '^pg_'
    and exists (select 1 from api a where has_schema_privilege(a.oid, n.oid, 'USAGE') and has_function_privilege(a.oid, p.oid, 'EXECUTE'))
),
logins as (
  select r.oid, r.rolname, r.rolsuper, r.rolbypassrls, r.rolvaliduntil, r.rolconnlimit, r.rolsuper or r.rolbypassrls as bypasses from pg_roles r where r.rolcanlogin
)
select json_build_object(
  'checked', json_build_object('database', current_database(), 'as_role', current_user, 'at', now(), 'server', version()),
  'api_roles_found', (select json_agg(rolname order by rolname) from api),
  'relations_examined', (select count(*) from rel where not managed),
  'tables', (select json_build_object(
    'total', count(*), 'rls_off', count(*) filter (where not rls),
    'rls_off_granted_select', count(*) filter (where not rls and granted_read),
    'rls_off_granted_write', count(*) filter (where not rls and granted_write),
    'rls_off_reachable_select', count(*) filter (where not rls and open_read),
    'rls_off_reachable_write', count(*) filter (where not rls and open_write),
    'rls_off_reachable_select_anon', count(*) filter (where not rls and anon_read),
    'rls_off_reachable_write_anon', count(*) filter (where not rls and anon_write),
    'rls_off_names', json_agg(label order by label) filter (where not rls),
    'rls_off_reachable_names', json_agg(label order by label) filter (where not rls and (open_read or open_write))) from tab where not managed),
  'tables_by_schema', (select json_agg(s order by s.schema) from (select schema, count(*) as tables, count(*) filter (where not rls) as rls_off,
    count(*) filter (where not rls and (open_read or open_write)) as rls_off_reachable from tab where not managed group by schema) s),
  'supabase_own_tables', (select json_build_object('total', count(*), 'rls_off_reachable', count(*) filter (where not rls and (open_read or open_write)),
    'rls_off_reachable_names', json_agg(label order by label) filter (where not rls and (open_read or open_write))) from tab where managed),
  'policies_for_public_api_roles', (select json_agg(json_build_object('table', t.label, 'policy', p.polname, 'command', p.polcmd, 'using', pg_get_expr(p.polqual, p.polrelid)) order by t.label, p.polname)
    from pg_policy p join tab t on t.oid = p.polrelid where not t.managed and (0 = any(p.polroles) or exists (select 1 from api a where a.oid = any(p.polroles)))),
  'views', (select json_build_object(
    'total', count(*), 'run_as_owner', count(*) filter (where not invoker),
    'run_as_owner_reachable', count(*) filter (where not invoker and (open_read or open_write)),
    'run_as_owner_reachable_anon', count(*) filter (where not invoker and (anon_read or anon_write)),
    'run_as_owner_reachable_names', json_agg(label order by label) filter (where not invoker and (open_read or open_write))) from vw where not managed),
  'materialized_views_reachable', (select json_agg(label order by label) from item where kind = 'm' and not managed and open_read),
  'owner_run_functions_callable', (select json_agg(label order by label) from fn),
  'schemas_public_api_roles_may_enter', (select json_agg(json_build_object('role', a.rolname, 'schema', n.nspname) order by a.rolname, n.nspname)
    from api a cross join pg_namespace n where n.nspname <> 'information_schema' and n.nspname !~ '^pg_' and n.nspname not in (select name from managed) and has_schema_privilege(a.oid, n.oid, 'USAGE')),
  'schemas_served_by_the_data_api', (select json_agg(c) from pg_db_role_setting s join pg_roles r on r.oid = s.setrole cross join unnest(s.setconfig) c where r.rolname = 'authenticator' and c like 'pgrst.db_schemas=%'),
  'login_roles', (select json_agg(json_build_object(
    'role', l.rolname, 'superuser', l.rolsuper, 'bypasses_rls', l.bypasses,
    -- Is the login in use, and what holds on to it: enough to decide whether it can be narrowed or removed.
    'password_expires', l.rolvaliduntil, 'password_expired', coalesce(l.rolvaliduntil < now(), false), 'connection_limit', l.rolconnlimit,
    'open_connections', (select count(*) from pg_stat_activity s where s.usesysid = l.oid),
    'latest_connection_started', (select max(s.backend_start) from pg_stat_activity s where s.usesysid = l.oid),
    'members', (select json_agg(g.rolname order by g.rolname) from pg_auth_members m join pg_roles g on g.oid = m.member where m.roleid = l.oid),
    'objects_owned', (select count(*) from pg_shdepend d where d.refclassid = 'pg_authid'::regclass and d.refobjid = l.oid and d.deptype = 'o'),
    'other_dependencies', (select count(*) from pg_shdepend d where d.refclassid = 'pg_authid'::regclass and d.refobjid = l.oid and d.deptype <> 'o'),
    'member_of', (select json_agg(g.rolname order by g.rolname) from pg_auth_members m join pg_roles g on g.oid = m.roleid where m.member = l.oid),
    'may_switch_to_a_bypassing_role', exists (select 1 from pg_roles g where g.oid <> l.oid and (g.rolsuper or g.rolbypassrls) and pg_has_role(l.oid, g.oid, 'MEMBER')),
    'owns_tables', (select count(*) from tab t where not t.managed and t.owner = l.oid),
    -- Turning RLS on for these without a policy would make this role read zero rows, with no error.
    'would_read_nothing_if_rls_were_turned_on', (select count(*) from tab t where not l.bypasses and not t.managed and not t.rls and has_schema_privilege(l.oid, t.nsp, 'USAGE')
      and has_any_column_privilege(l.oid, t.oid, 'SELECT') and not pg_has_role(l.oid, t.owner, 'USAGE')),
    -- RLS is on already, no policy names this role and it is not the owner: it reads zero rows today.
    'reads_nothing_today', (select json_agg(t.label order by t.label) from tab t where not l.bypasses and not t.managed and t.rls and has_schema_privilege(l.oid, t.nsp, 'USAGE')
      and has_any_column_privilege(l.oid, t.oid, 'SELECT') and (t.forced or not pg_has_role(l.oid, t.owner, 'USAGE'))
      and not exists (select 1 from pg_policy p where p.polrelid = t.oid and p.polcmd in ('r', '*') and (0 = any(p.polroles) or exists (select 1 from unnest(p.polroles) x where x <> 0 and pg_has_role(l.oid, x, 'USAGE')))))
  ) order by l.rolname) from logins l)
) as report`;

async function main() {
  const arg = (name) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
  if (arg('new-key')) {
    const pair = generateKeyPairSync('x25519');
    writeFileSync(arg('new-key'), pair.privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600, flag: 'wx' });
    console.log(der(pair.publicKey).toString('base64'));
    return;
  }
  if (arg('open')) { console.log(open(readFileSync(0, 'utf8'), readFileSync(arg('open'), 'utf8'))); return; }

  const plain = process.argv.includes('--plain');
  if (plain && process.env.GITHUB_ACTIONS) throw new Error('--plain is refused here: these logs are public.');
  const key = process.env.REPORT_KEY ?? '';
  if (!plain) { try { seal('', key); } catch { throw new Error('REPORT_KEY is not a public key made with --new-key. Nothing was checked.'); } }
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is not set. Nothing was checked.');

  const { default: postgres } = await import('postgres');
  let sql;
  // The driver's own message for a bad address can carry the whole connection string.
  try { sql = postgres(url, { max: 1, prepare: false, connect_timeout: 30, ssl: /localhost|127\.0\.0\.1/.test(url) ? false : 'require', onnotice: () => {} }); }
  catch { throw new Error('DATABASE_URL is not a valid connection string. Nothing was checked.'); }
  let report;
  try { [{ report }] = await sql.unsafe(POSTURE_SQL); }
  catch (e) { throw new Error(plain ? e.message : `The database could not be reached or read (${e.code ?? 'no code'}).`); }
  finally { await sql.end({ timeout: 5 }); }
  const nothing = nothingChecked(report);
  if (nothing) throw new Error(nothing);
  // Every Supabase database is called "postgres": the project ref in the address is what tells them apart.
  const project = url.match(/postgres\.([a-z0-9]{20})\b/)?.[1] ?? url.match(/db\.([a-z0-9]{20})\.supabase\.co/)?.[1] ?? 'not a Supabase address';
  report.checked = { target: process.env.CHECK_TARGET || 'not given', project, ...report.checked };
  const text = JSON.stringify(report, null, 1);
  if (plain) console.log(text);
  else console.log(`Checked. The report is sealed: read it with --open and the private key.\n${seal(text, key)}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => { console.error(process.env.GITHUB_ACTIONS ? `::error::${e.message}` : e.message); process.exitCode = 1; });
}
