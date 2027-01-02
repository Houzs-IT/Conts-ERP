// Restores a backup made by scripts/backup-dump.sh (the nightly .github/workflows/backup.yml) into a database
// you name explicitly, then checks every table has the row count it had when the backup was taken.
//
//   node scripts/restore-backup.mjs --file=<backup .sql.gz.enc> [--check-only]
//   node scripts/restore-backup.mjs --file=<backup .sql.gz.enc> --prompt [--replace]
//   node scripts/restore-backup.mjs --file=<backup .sql.gz.enc> --target-file=.dev.vars.restore [--replace]
//
// The target connection string comes from --prompt (typed or pasted, never shown), from RESTORE_DATABASE_URL in the
// --target-file, or from the RESTORE_DATABASE_URL environment variable. Never from DATABASE_URL, so the database the
// migrations go to is not picked up by accident. The passphrase comes from BACKUP_PASSPHRASE or is asked for.
// --check-only decrypts and lists the tables and row counts without touching any database.
// A backup holds the rental side (pos), the supply chain engine (scm, public) and the demo and kept-rows schemas;
// a backup from before 2027 holds pos and public.pos_migrations only, and restores as it always did.
// A target that already has tables in those schemas is refused unless --replace is given (it drops them first).
// The restore is one transaction, all or nothing. A database allows only so many locks in one transaction; when the
// backup does not fit, nothing is touched and the script says so. --stepwise then does the same in many small
// transactions (a failure part-way leaves the target half restored: run it again with --replace).
// After the data is in, every table, sequence, function and schema gets the owner and the grants it had: the dump
// carries neither, the backup's access lines do. Roles that are missing are created without a password.
// Production (project cweomoenhsjvsxfsmiiw) is refused unless --confirm-production="restore over production cweomoenhsjvsxfsmiiw".
// Prints table names and counts only, never data; with --quiet (the monthly drill, whose log is public) no counts
// either, only how many tables were compared and the names of those that differ. See docs/DR-RUNBOOK.md.
import { readFileSync } from 'node:fs';
import { pbkdf2Sync, createDecipheriv } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import postgres from 'postgres';

const PRODUCTION_REF = 'cweomoenhsjvsxfsmiiw';
const PRODUCTION_PHRASE = `restore over production ${PRODUCTION_REF}`;
const arg = (name) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const flag = (name) => process.argv.includes(`--${name}`);
const stop = (msg) => { console.error(msg); process.exit(1); };

/* ----------------------------- hidden input ----------------------------- */
let piped = null;
async function pipedLine() {
  if (!piped) { let t = ''; for await (const c of process.stdin) t += c; piped = t.split(/\r?\n/); }
  return piped.shift() ?? '';
}
function askHidden(question) {
  return new Promise((resolve, reject) => {
    const { stdin, stdout } = process;
    if (!stdin.isTTY) { stdout.write(question + '\n'); pipedLine().then(resolve, reject); return; }
    stdout.write(question);
    stdin.setRawMode(true); stdin.resume(); stdin.setEncoding('utf8');
    let value = '';
    const done = (fn) => { stdin.setRawMode(false); stdin.pause(); stdin.removeListener('data', onData); stdout.write('\n'); fn(); };
    const onData = (chunk) => {
      for (const ch of chunk) {
        if (ch === '\r' || ch === '\n') return done(() => resolve(value));
        if (ch === '\u0003') return done(() => reject(new Error('Cancelled. Nothing was restored.')));
        if (ch === '\u007f' || ch === '\b') value = value.slice(0, -1);
        else if (ch >= ' ') value += ch;
      }
    };
    stdin.on('data', onData);
  });
}

/* ------------------------------- the file ------------------------------- */
const file = arg('file');
if (!file) stop('Name the backup file: --file=<path to conts-erp-....sql.gz.enc>. Nothing was restored.');
let blob;
try { blob = readFileSync(file); } catch { stop(`Cannot read ${file}. Nothing was restored.`); }
if (blob.subarray(0, 8).toString('latin1') !== 'Salted__') stop(`${file} is not a backup made by scripts/backup-dump.sh. Nothing was restored.`);

const pass = process.env.BACKUP_PASSPHRASE ?? await askHidden('Backup passphrase (nothing will show), then Enter: ').catch((e) => stop(e.message));
// openssl enc -aes-256-cbc -pbkdf2 -iter 200000 -md sha256: 8-byte salt after "Salted__", key and IV from PBKDF2.
let sqlBytes;
try {
  const salt = blob.subarray(8, 16);
  const kiv = pbkdf2Sync(pass, salt, 200000, 48, 'sha256');
  const d = createDecipheriv('aes-256-cbc', kiv.subarray(0, 32), kiv.subarray(32));
  sqlBytes = gunzipSync(Buffer.concat([d.update(blob.subarray(16)), d.final()]));
} catch { stop('The passphrase is wrong, or the file is damaged. Nothing was restored.'); }

// The lines scripts/backup-dump.sh writes after the dump. The text is kept as bytes and read in pieces, so a backup
// larger than one JavaScript string still restores.
const END = '-- PostgreSQL database dump complete';
const endAt = sqlBytes.lastIndexOf(END);
const trailer = (endAt < 0 ? sqlBytes : sqlBytes.subarray(endAt)).toString('utf8');
const header = sqlBytes.subarray(0, 4096).toString('utf8');
const expected = new Map([...trailer.matchAll(/^-- rowcount (\S+) (\d+)$/gm)].map((m) => [m[1], Number(m[2])]));
if (!expected.size) stop('The backup has no row counts in it, so it cannot be checked. Nothing was restored.');
const taken = header.match(/^-- Conts ERP (?:Property OS )?backup, (\S+)\./m)?.[1] ?? 'unknown time';
const whole = /^-- schemas (.+)$/m.exec(trailer);
const schemas = whole ? whole[1].trim().split(' ') : ['pos'];
const extensions = [...trailer.matchAll(/^-- extension (\S+) (\S+)$/gm)].map((m) => ({ name: m[1], schema: m[2] }));
const owners = [...trailer.matchAll(/^-- access owner (.+)$/gm)].map((m) => m[1]);
const grants = [...trailer.matchAll(/^-- access grant (.+)$/gm)].map((m) => m[1]);
const pgMajor = header.match(/^-- Dumped from database version (\d+)/m)?.[1] ?? 'unknown';
const total = [...expected.values()].reduce((a, b) => a + b, 0);
const quiet = flag('quiet');
console.log(quiet
  ? `Backup taken ${taken}: ${expected.size} tables in ${schemas.join(', ')}. postgres-major=${pgMajor}`
  : `Backup taken ${taken} from PostgreSQL ${pgMajor}: ${expected.size} tables in ${schemas.join(', ')}, ${total.toLocaleString('en-MY')} rows.`);

if (flag('check-only')) {
  if (!quiet) for (const [t, n] of [...expected].sort()) console.log(`  ${t.padEnd(40)} ${String(n).padStart(9)}`);
  console.log('Decrypted and read correctly. No database was touched.');
  process.exit(0);
}

/* ------------------------------ the target ------------------------------ */
let url;
if (flag('prompt')) url = (await askHidden('Paste the TARGET database connection string (nothing will show), then Enter: ').catch((e) => stop(e.message))).trim();
else if (arg('target-file')) {
  let vars = '';
  try { vars = readFileSync(arg('target-file'), 'utf8'); } catch { stop(`Cannot read ${arg('target-file')}. Nothing was restored.`); }
  url = vars.match(/^RESTORE_DATABASE_URL="?([^"\r\n]+)"?/m)?.[1];
} else url = process.env.RESTORE_DATABASE_URL;
if (!url) stop('No target given. Use --prompt, --target-file=<file with RESTORE_DATABASE_URL="...">, or set RESTORE_DATABASE_URL. Nothing was restored.');

const ref = url.match(/postgres\.([a-z0-9]{20})\b/)?.[1] ?? url.match(/db\.([a-z0-9]{20})\.supabase\.co/)?.[1] ?? null;
const shown = ref ?? url.replace(/\/\/[^@]*@/, '//***@');
console.log(`Target database: ${shown}`);
if (url.includes(PRODUCTION_REF) && arg('confirm-production') !== PRODUCTION_PHRASE) {
  stop(`That is PRODUCTION. Restoring replaces live data. If that is really what you want, add --confirm-production="${PRODUCTION_PHRASE}". Nothing was restored.`);
}

const local = /@(localhost|127\.0\.0\.1)[:/]/.test(url);
let sql;
try { sql = postgres(url, { max: 1, prepare: false, ssl: local ? false : 'require', onnotice: () => {} }); }
catch { stop('The target is not a valid connection string. Nothing was restored.'); }

const ident = (name) => `"${name.replace(/"/g, '""')}"`;
const [{ n: existing }] = await sql`select count(*)::int as n from pg_tables where schemaname in ${sql(schemas)}`;
if (existing > 0 && !flag('replace')) {
  await sql.end();
  stop(`The target already has ${existing} tables in ${schemas.join(', ')}. Add --replace to drop them and restore the backup in their place. Nothing was restored.`);
}

// The dump in pieces of up to 200 objects. pg_dump starts each table, index and table's rows with a comment block
// ("-- Name: ...; Type: ...; Schema: ...; Owner: ..."), and a piece is only ever cut at one: the same three dashes
// inside a stored text are not that block. psql-only lines (\restrict and \unrestrict from newer pg_dump) mean
// nothing to a plain SQL connection, and schema public is already there.
function* pieces() {
  const mark = Buffer.from('\n--\n-- ');
  const block = /^(?:Data for )?Name: [^\n]*; Type: [^\n]*; Schema: [^\n]*; Owner: [^\n]*\n--\n\n/;
  let start = 0, objects = 0;
  for (let at = 0; start < sqlBytes.length;) {
    const next = sqlBytes.indexOf(mark, at + 1);
    at = next < 0 ? sqlBytes.length : next;
    if (at < sqlBytes.length) {
      if (!block.test(sqlBytes.subarray(at + mark.length, at + mark.length + 600).toString('utf8'))) continue;
      if (++objects < 200 && at - start < (8 << 20)) continue;
    }
    yield sqlBytes.subarray(start, at).toString('utf8').split('\n')
      .filter((l) => !l.startsWith('\\') && l !== 'CREATE SCHEMA public;' && !l.startsWith('COMMENT ON SCHEMA public '))
      .join('\n');
    start = at; objects = 0;
  }
}
const named = (line) => / TO ("(?:[^"]|"")+"|\S+)$/.exec(line)?.[1] ?? null;
const roles = whole
  ? [...new Set([...owners, ...grants].map(named).filter((r) => r && r !== 'PUBLIC').map((r) => r.replace(/^"|"$/g, '').replace(/""/g, '"')))]
  : ['pos_app'];
const LOGIN = ['pos_app', 'scm_engine'];

// One transaction (all or nothing) holds a lock on every table, index and sequence it drops or makes, and a database
// allows only so many. When the backup does not fit, nothing is touched and --stepwise is offered instead.
const RELATIONS = `select (count(*) + 2 * count(nullif(c.reltoastrelid, 0)))::int as n from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where c.relkind in ('r', 'p', 'i', 'I', 'S', 'v', 'm') and n.nspname in (${schemas.map((s) => "'" + s.replace(/'/g, "''") + "'").join(', ')})`;
const stepwise = flag('stepwise');
const making = Number(/^-- relations (\d+)$/m.exec(trailer)?.[1] ?? 0);
if (!stepwise && making) {
  const [{ room }] = await sql`select (current_setting('max_locks_per_transaction')::int
    * (current_setting('max_connections')::int + current_setting('max_prepared_transactions')::int)) as room`;
  const [{ n: dropping }] = existing > 0 ? await sql.unsafe(RELATIONS) : [{ n: 0 }];
  if ((making + dropping) * 1.25 > room) {
    await sql.end();
    stop(`This restore takes about ${making + dropping} locks in one transaction and the target allows ${room}. Either raise max_locks_per_transaction on the target, or add --stepwise: the same restore in many small transactions, so a failure part-way leaves the target half restored (run it again with --replace). Nothing was restored.`);
  }
}

const started = Date.now();
const unavailable = [];
async function prepare(tx) {
  await tx.unsafe('create schema if not exists public');
  // The roles the access lines name. A new one has no password: scripts/migrate-pg.mjs sets the two the apps sign in with.
  for (const r of roles) {
    await tx.unsafe(`do $$ begin
      if not exists (select 1 from pg_roles where rolname = ${"'" + r.replace(/'/g, "''") + "'"}) then create role ${ident(r)} ${LOGIN.includes(r) ? 'login' : 'nologin'}; end if;
      begin grant ${ident(r)} to current_user; exception when others then null; end;
    end $$`);
  }
  // With --schema, pg_dump leaves extensions out; the tables need them first. One that this server does not have is
  // passed over: if a table needed it, the restore stops at that table.
  for (const e of extensions) {
    await tx.unsafe(`create schema if not exists ${ident(e.schema)}`);
    await tx.unsafe(`do $$ begin create extension if not exists ${ident(e.name)} with schema ${ident(e.schema)};
      exception when others then null; end $$`);
    const [{ there }] = await tx`select exists (select 1 from pg_extension where extname = ${e.name}) as there`;
    if (!there) unavailable.push(e.name);
  }
}
async function access(tx) {
  await tx.unsafe(`select pg_catalog.set_config('search_path', '', true)`);
  if (whole) {
    // Access, exactly as the backup recorded it. First everything a new table may have been given by the database's
    // own defaults is taken away (while the restoring role still owns it all), then the owners, then the grants.
    const [{ others }] = await tx.unsafe(`select coalesce(string_agg(quote_ident(rolname), ', '), '') as others from pg_roles
      where rolname <> current_user and rolname in ('anon', 'authenticated', 'service_role', ${roles.map((r) => "'" + r.replace(/'/g, "''") + "'").join(', ')})`);
    const from = ['PUBLIC', others].filter(Boolean).join(', ');
    for (const s of schemas) {
      for (const kind of ['tables', 'sequences', 'routines']) await tx.unsafe(`revoke all on all ${kind} in schema ${ident(s)} from ${from}`);
      await tx.unsafe(`revoke all on schema ${ident(s)} from ${from}`);
    }
    for (let i = 0; i < owners.length; i += 200) await tx.unsafe(owners.slice(i, i + 200).join(';\n'));
    for (let i = 0; i < grants.length; i += 200) await tx.unsafe(grants.slice(i, i + 200).join(';\n'));
  } else {
    // A backup from before 2027 has no access lines; the app's role owns everything in pos, as migration 0001 set up.
    await tx.unsafe(`alter schema pos owner to pos_app`);
    await tx.unsafe(`do $$ declare r record; begin
      for r in select c.relname, c.relkind from pg_class c join pg_namespace n on n.oid = c.relnamespace
               where n.nspname = 'pos' and c.relkind in ('r', 'p', 'S', 'v', 'm')
                 -- a sequence that belongs to a column moves with its table
                 and not exists (select 1 from pg_depend d where d.objid = c.oid and d.deptype in ('a', 'i')) loop
        execute format('alter %s pos.%I owner to pos_app',
          case r.relkind when 'S' then 'sequence' when 'v' then 'view' when 'm' then 'materialized view' else 'table' end, r.relname);
      end loop; end $$`);
  }
  // Each app's role reads its own schema first (migrations 0001 and 0047); a role setting is not part of any dump.
  if (roles.includes('pos_app')) await tx.unsafe(`alter role pos_app set search_path = pos`);
  if (roles.includes('scm_engine')) await tx.unsafe(`alter role scm_engine set search_path = public, extensions`);
}
async function dropAll(tx) {
  for (const s of schemas) await tx.unsafe(`drop schema if exists ${ident(s)} cascade`);
  if (!whole) await tx.unsafe('drop table if exists public.pos_migrations');
  // Schema public comes back as every database has it: owned by the database's owner.
  await tx.unsafe(`create schema if not exists public;
    do $$ begin alter schema public owner to pg_database_owner; exception when others then null; end $$`);
}

// Only the error's code and first line are shown: the rest can quote a row.
const why = (e) => `${e.code ?? 'error'}: ${String(e.message).split('\n')[0]}`;
if (!stepwise) {
  try {
    await sql.begin(async (tx) => {
      if (existing > 0) await dropAll(tx);
      await prepare(tx);
      for (const piece of pieces()) await tx.unsafe(piece);
      await access(tx);
    });
  } catch (e) {
    await sql.end();
    stop(`The restore failed (${why(e)}). It was one transaction, so the target is as it was. Nothing was restored.`);
  }
} else {
  try {
    // A few relations to a transaction: a whole schema at once is what runs out of locks.
    for (;;) {
      const some = await sql`select n.nspname as s, c.relname as t, c.relkind::text as k from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where n.nspname in ${sql(schemas)} and c.relkind::text in ('r', 'p', 'v', 'm', 'S') and not c.relispartition
          and not exists (select 1 from pg_depend d where d.classid = 'pg_class'::regclass and d.objid = c.oid and d.deptype in ('a', 'i', 'e'))
        order by (c.relkind::text in ('r', 'p')) limit 40`;
      if (!some.length) break;
      await sql.begin(async (tx) => {
        for (const r of some) {
          const kind = { S: 'sequence', v: 'view', m: 'materialized view' }[r.k] ?? 'table';
          await tx.unsafe(`drop ${kind} if exists ${ident(r.s)}.${ident(r.t)} cascade`);
        }
      });
    }
    await sql.begin(dropAll);
    await sql.begin(prepare);
    // A piece sent on its own is one transaction of its own.
    for (const piece of pieces()) await sql.unsafe(piece);
    for (const s of ['search_path', 'row_security', 'check_function_bodies', 'client_min_messages', 'statement_timeout', 'lock_timeout', 'idle_in_transaction_session_timeout', 'xmloption']) await sql.unsafe(`reset ${s}`);
    await sql.begin(access);
  } catch (e) {
    await sql.end();
    stop(`The restore stopped part-way (${why(e)}). The target is HALF RESTORED: run it again with --replace. Do not use it as it is.`);
  }
}
console.log(`Restored in ${((Date.now() - started) / 1000).toFixed(1)} s. Checking row counts...`);
if (unavailable.length) console.log(`Extensions this server does not have, passed over: ${unavailable.join(', ')}.`);

let bad = 0;
for (const [t, n] of [...expected].sort()) {
  const [schema, table] = [t.slice(0, t.indexOf('.')), t.slice(t.indexOf('.') + 1)];
  const c = await sql.unsafe(`select count(*)::int as c from ${ident(schema)}.${ident(table)}`).then((r) => r[0].c, () => null);
  const ok = c === n;
  if (!ok) bad++;
  if (quiet) { if (!ok) console.log(`  DIFF ${t}`); }
  else console.log(`  ${ok ? 'ok  ' : 'DIFF'} ${t.padEnd(40)} backup ${String(n).padStart(9)}  restored ${String(c ?? 'missing').padStart(9)}`);
}
await sql.end();
if (bad) stop(`\n${bad} of ${expected.size} tables do not match. Do not rely on this restore.`);
console.log(`\nAll ${expected.size} tables match${quiet ? '' : ` (${total.toLocaleString('en-MY')} rows)`}. ${whole ? 'Owners and grants are as the backup recorded them' : 'pos_app owns schema pos'}; set the apps' passwords with node scripts/migrate-pg.mjs (POS_APP_PASSWORD, SCM_ENGINE_PASSWORD) if this is a new database.`);
