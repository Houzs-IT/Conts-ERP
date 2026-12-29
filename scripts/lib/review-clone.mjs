// The store review copy's structure and grants (scripts/review-setup.mjs): schema `review` built from the structure of
// schema `pos` as it stands, with no rows, and the login `pos_review` that can reach nothing else. Every function
// takes a postgres.js transaction.
import { createHash, createHmac, pbkdf2Sync, randomBytes } from 'node:crypto';

export const SCHEMA = 'review';
export const ROLE = 'pos_review';
export const MARK = 'conts-store-review-copy';

/** Schemas holding the company's data: the review login may not even enter them. */
export const APP_SCHEMAS = ['pos', 'demo', 'demo_pos', 'scm', 'backup'];
/** The most connections the login may hold at once, so that whoever knocks on the reviewer's address cannot take the
 *  ones real staff need. A request holds one (two while it saves in a transaction); a screen asks a handful at once. */
export const CONNECTION_LIMIT = 10;

/** Every schema that is not the database's own nor `home`, as the database lists them now. A schema holding nothing but
 *  an extension's objects is not one of them: an extension's functions read nothing of the company's. */
export async function outsideSchemas(tx, home) {
  const rows = await tx`
    select n.nspname as name from pg_namespace n
    where n.nspname !~ '^pg_' and n.nspname not in ('information_schema', ${home})
      and not (
        exists (select 1 from pg_extension x where x.extnamespace = n.oid)
        and not exists (select 1 from pg_class c where c.relnamespace = n.oid and c.relkind in ('r', 'p', 'v', 'm', 'f', 'S')
          and not exists (select 1 from pg_depend d where d.classid = 'pg_class'::regclass and d.objid = c.oid and d.deptype = 'e'))
        and not exists (select 1 from pg_proc p where p.pronamespace = n.oid
          and not exists (select 1 from pg_depend d where d.classid = 'pg_proc'::regclass and d.objid = p.oid and d.deptype = 'e')))`;
  return rows.map((r) => r.name);
}

/** Whether a piece of SQL text names one of `schemas`: qualified, quoted or in a search_path. For function bodies,
 *  which the database keeps as text; everything else is asked of pg_depend. */
export function namesSchema(text, schemas) {
  if (!schemas.length) return false;
  const any = schemas.map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
  return new RegExp(`(?<![\\w.])"?(?:${any})"?\\s*\\.\\s*[a-z_"]|search_path[^\\n]*\\b(?:${any})\\b`, 'i').test(text);
}

/** What the objects of `home` depend on in another schema, by the database's own record (views through their rewrite
 *  rules, defaults, triggers, constraints, indexes, types): [{ what, needs }]. */
export const reaches = (tx, home) => tx`
  with mine (cls, obj, what) as (
    select 'pg_class'::regclass, c.oid, c.relname::text from pg_class c where c.relnamespace = to_regnamespace(${home})
    union all select 'pg_proc'::regclass, p.oid, p.proname::text from pg_proc p where p.pronamespace = to_regnamespace(${home})
    union all select 'pg_rewrite'::regclass, w.oid, c.relname::text from pg_rewrite w join pg_class c on c.oid = w.ev_class where c.relnamespace = to_regnamespace(${home})
    union all select 'pg_trigger'::regclass, t.oid, t.tgname::text from pg_trigger t join pg_class c on c.oid = t.tgrelid
      where c.relnamespace = to_regnamespace(${home}) and not t.tgisinternal
    union all select 'pg_attrdef'::regclass, a.oid, c.relname::text from pg_attrdef a join pg_class c on c.oid = a.adrelid where c.relnamespace = to_regnamespace(${home})
    union all select 'pg_constraint'::regclass, k.oid, k.conname::text from pg_constraint k where k.connamespace = to_regnamespace(${home}))
  select distinct m.what, i.identity as needs
  from mine m join pg_depend d on d.classid = m.cls and d.objid = m.obj
    cross join lateral pg_identify_object(d.refclassid, d.refobjid, 0) i
  where i.schema is not null and i.schema <> ${home} and i.schema <> 'information_schema' and i.schema !~ '^pg_'
    and not exists (select 1 from pg_depend e where e.classid = d.refclassid and e.objid = d.refobjid and e.deptype = 'e')
  order by 1, 2`;

/** A definition deparsed from `pos` (with an empty search_path, so every name is qualified), moved to `review`. */
export const moved = (text) => text.replace(/(?<![\w.])pos\./g, `${SCHEMA}.`).replace(/'pos'/g, `'${SCHEMA}'`);

/** What PostgreSQL itself stores for a password (SCRAM-SHA-256, RFC 5802). ASCII passwords only. */
export function scramVerifier(password, salt = randomBytes(16), rounds = 4096) {
  const salted = pbkdf2Sync(password, salt, rounds, 32, 'sha256');
  const key = (label) => createHmac('sha256', salted).update(label).digest();
  const stored = createHash('sha256').update(key('Client Key')).digest('base64');
  return `SCRAM-SHA-256$${rounds}:${salt.toString('base64')}$${stored}:${key('Server Key').toString('base64')}`;
}

const q = (name) => `"${name.replaceAll('"', '""')}"`;
const rel = (schema, name) => `${q(schema)}.${q(name)}`;

/** Drops the old copy, after making sure it is one this script made. */
export async function dropCopy(tx) {
  const [there] = await tx`select obj_description(oid, 'pg_namespace') as mark from pg_namespace where nspname = ${SCHEMA}`;
  if (there && there.mark !== MARK) throw new Error(`A schema called "${SCHEMA}" exists that this script did not make. Nothing was changed.`);
  if (there) await tx.unsafe(`drop schema ${SCHEMA} cascade`);
}

async function functions(tx, report) {
  const outside = await outsideSchemas(tx, 'pos');
  const rows = await tx`
    select p.proname as name, pg_get_functiondef(p.oid) as def, p.prosrc as src, p.prosecdef as definer, p.proretset as many,
      pg_get_function_arguments(p.oid) as args, pg_get_function_result(p.oid) as result, p.prokind as kind
    from pg_proc p where p.pronamespace = 'pos'::regnamespace order by p.proname`;
  for (const f of rows) {
    if (f.kind !== 'f') throw new Error(`pos.${f.name} is not a plain function: review-clone.mjs does not copy it yet.`);
    // The whole definition: body (either form), argument and return types, SET search_path.
    if (!namesSchema(f.def.replace(/(?<![\w.])pos\./g, ''), outside)) {
      // Runs as whoever calls it, never as its owner.
      await tx.unsafe(moved(f.def).replace(/\n SECURITY DEFINER\b/g, '').replace(/ SECURITY DEFINER\b/g, ''));
      continue;
    }
    if (f.result === 'trigger') throw new Error(`The trigger function pos.${f.name} reads outside schema pos: it cannot be copied safely.`);
    // It reaches another schema (the books, say): the copy answers with nothing.
    const body = f.result === 'void' || f.many ? 'begin return; end' : 'begin return null; end';
    await tx.unsafe(`create function ${rel(SCHEMA, f.name)}(${moved(f.args)}) returns ${moved(f.result)} language plpgsql as $stub$ ${body} $stub$`);
    report.stubs.push(`function ${f.name}`);
  }
}

async function tables(tx, report) {
  const rows = await tx`select c.relname as name, c.relkind as kind from pg_class c where c.relnamespace = 'pos'::regnamespace and c.relkind in ('r', 'p', 'f', 'm') order by 1`;
  const odd = rows.filter((r) => r.kind !== 'r');
  if (odd.length) throw new Error(`Not plain tables: ${odd.map((r) => r.name).join(', ')}. review-clone.mjs does not copy these yet.`);
  const sequences = await tx`
    select s.sequencename as name, s.data_type::text as type, s.increment_by::text as step, s.min_value::text as min, s.max_value::text as max, s.start_value::text as start
    from pg_sequences s where s.schemaname = 'pos'
      and not exists (select 1 from pg_depend d where d.objid = format('pos.%I', s.sequencename)::regclass and d.deptype = 'i')`;
  for (const s of sequences) {
    await tx.unsafe(`create sequence ${rel(SCHEMA, s.name)} as ${s.type} increment ${s.step} minvalue ${s.min} maxvalue ${s.max} start ${s.start}`);
  }
  for (const t of rows) {
    await tx.unsafe(`create table ${rel(SCHEMA, t.name)} (like ${rel('pos', t.name)} including defaults including identity including generated including storage)`);
    // Whatever the database does to new tables by default: the copy's rows are the copy's login's to read.
    await tx.unsafe(`alter table ${rel(SCHEMA, t.name)} disable row level security`);
  }
  const defaults = await tx`
    select c.relname as table, a.attname as column, pg_get_expr(d.adbin, d.adrelid) as expr
    from pg_attrdef d join pg_class c on c.oid = d.adrelid join pg_attribute a on a.attrelid = d.adrelid and a.attnum = d.adnum
    where c.relnamespace = 'pos'::regnamespace and c.relkind = 'r' and a.attgenerated = ''`;
  for (const d of defaults) {
    if (moved(d.expr) !== d.expr) await tx.unsafe(`alter table ${rel(SCHEMA, d.table)} alter column ${q(d.column)} set default ${moved(d.expr)}`);
  }
  // Constraints and indexes keep their names (the app reads a clash's constraint name, and ON CONFLICT needs them).
  const constraints = await tx`
    select c.relname as table, k.conname as name, k.contype as type, pg_get_constraintdef(k.oid) as def, fn.nspname as target
    from pg_constraint k join pg_class c on c.oid = k.conrelid
    left join pg_class f on f.oid = k.confrelid left join pg_namespace fn on fn.oid = f.relnamespace
    where c.relnamespace = 'pos'::regnamespace and c.relkind = 'r' and k.contype in ('p', 'u', 'c', 'x', 'f')
    order by (k.contype = 'f'), c.relname, k.conname`;
  const indexes = await tx`
    select pg_get_indexdef(i.indexrelid) as def from pg_index i join pg_class c on c.oid = i.indrelid
    where c.relnamespace = 'pos'::regnamespace and c.relkind = 'r'
      and not exists (select 1 from pg_constraint k where k.conindid = i.indexrelid and k.contype in ('p', 'u', 'x'))`;
  const add = (k) => tx.unsafe(`alter table ${rel(SCHEMA, k.table)} add constraint ${q(k.name)} ${moved(k.def)}`);
  for (const k of constraints.filter((k) => k.type !== 'f')) await add(k);
  for (const i of indexes) await tx.unsafe(moved(i.def));
  for (const k of constraints.filter((k) => k.type === 'f')) {
    if (k.target !== 'pos') { report.skipped.push(`foreign key ${k.table}.${k.name} (points outside pos)`); continue; }
    await add(k);
  }
}

async function views(tx, report) {
  let left = await tx`select c.oid::int as oid, c.relname as name, pg_get_viewdef(c.oid) as def from pg_class c where c.relnamespace = 'pos'::regnamespace and c.relkind = 'v' order by 1`;
  const beyond = new Set((await reaches(tx, 'pos')).map((r) => r.what));
  while (left.length) {
    const later = [];
    for (const v of left) {
      if (beyond.has(v.name)) {
        const cols = await tx`select a.attname as name, format_type(a.atttypid, a.atttypmod) as type from pg_attribute a where a.attrelid = ${v.oid} and a.attnum > 0 order by a.attnum`;
        await tx.unsafe(`create view ${rel(SCHEMA, v.name)} as select ${cols.map((c) => `null::${moved(c.type)} as ${q(c.name)}`).join(', ')} where false`);
        report.stubs.push(`view ${v.name}`);
        continue;
      }
      // A view over another view waits for it.
      try { await tx.savepoint((sp) => sp.unsafe(`create view ${rel(SCHEMA, v.name)} as ${moved(v.def)}`)); }
      catch (e) { if (e.code !== '42P01') throw e; later.push(v); }
    }
    if (later.length === left.length) throw new Error(`Views that could not be copied: ${later.map((v) => v.name).join(', ')}`);
    left = later;
  }
}

async function triggers(tx) {
  const rows = await tx`
    select pg_get_triggerdef(t.oid) as def from pg_trigger t join pg_class c on c.oid = t.tgrelid
    where c.relnamespace = 'pos'::regnamespace and not t.tgisinternal order by t.tgname`;
  for (const t of rows) await tx.unsafe(moved(t.def));
}

/** Tables outside pos that the app reads: an empty table of the same shape. */
async function outsideStubs(tx, report) {
  const [there] = await tx`select to_regclass('public.renovation_brands') is not null as ok`;
  if (!there.ok) return;
  await tx.unsafe(`create table ${SCHEMA}.renovation_brands (like public.renovation_brands)`);
  report.stubs.push('table renovation_brands (empty)');
}

/** The copy's own table, which pos does not have: where it keeps what an outside service would have kept for the real
 *  screens (claims, meetings, IT requests; functions/_lib/reviewStore.ts). */
async function standIn(tx) {
  await tx.unsafe(`create table ${SCHEMA}.stand_in (kind text not null, id text not null, owner_id text, data jsonb not null,
    created_at timestamptz not null default now(), primary key (kind, id))`);
}

/** The reserved sign-ins stay as the owner set them, whatever a reviewer presses (their own password, PIN, email,
 *  role or removal). The rest of their row (failed tries, last sign-in) changes as usual. */
async function guardReviewers(tx) {
  await tx.unsafe(`create function ${SCHEMA}.keep_review_sign_in() returns trigger language plpgsql as $f$
    begin
      if current_user <> '${ROLE}' then return coalesce(new, old); end if;
      if tg_op = 'DELETE' then return null; end if;
      new.email := old.email; new.password_hash := old.password_hash; new.employee_id := old.employee_id;
      new.role := old.role; new.is_active := old.is_active; new.must_change_password := old.must_change_password;
      new.totp_enabled_at := old.totp_enabled_at; new.totp_secret := old.totp_secret;
      return new;
    end $f$`);
  await tx.unsafe(`create trigger keep_review_sign_in before update or delete on ${SCHEMA}.users for each row
    when (old.id like 'review-login-%') execute function ${SCHEMA}.keep_review_sign_in()`);
}

/** Builds the empty copy. Run inside a transaction; returns what was stubbed or skipped. */
export async function buildCopy(tx) {
  const report = { stubs: [], skipped: [] };
  const [pos] = await tx`select to_regnamespace('pos') is not null as ok`;
  if (!pos.ok) throw new Error('This database has no schema "pos". Nothing was changed.');
  await dropCopy(tx);
  await tx.unsafe(`create schema ${SCHEMA}`);
  await tx.unsafe(`comment on schema ${SCHEMA} is '${MARK}'`);
  await tx.unsafe(`revoke all on schema ${SCHEMA} from public`);
  await tx.unsafe(`set local search_path = ''`);
  await tx.unsafe('set local check_function_bodies = off');
  await functions(tx, report);
  await tables(tx, report);
  await views(tx, report);
  await triggers(tx);
  await outsideStubs(tx, report);
  await standIn(tx);
  await guardReviewers(tx);
  return report;
}

/** The login and its rights: rows in `review` only. `password` null leaves it as it is. */
export async function grantCopy(tx, password) {
  const [role] = await tx`select 1 as ok from pg_roles where rolname = ${ROLE}`;
  if (!role) await tx.unsafe(`create role ${ROLE} login noinherit`);
  await tx.unsafe(`alter role ${ROLE} connection limit ${CONNECTION_LIMIT}`);
  await tx.unsafe(`alter role ${ROLE} set search_path = ${SCHEMA}`);
  await tx.unsafe(`alter role ${ROLE} set statement_timeout = '20s'`);
  // The verifier, not the password, goes in the statement (and so in any database log).
  if (password) await tx.unsafe(`alter role ${ROLE} password '${scramVerifier(password)}'`);
  await tx.unsafe(`grant usage on schema ${SCHEMA} to ${ROLE}`);
  await tx.unsafe(`grant select, insert, update, delete on all tables in schema ${SCHEMA} to ${ROLE}`);
  await tx.unsafe(`grant usage, select, update on all sequences in schema ${SCHEMA} to ${ROLE}`);
}

/** Everything that would let the review side reach anything else. An empty `problems` is the condition for keeping
 *  the copy; `notes` are worth a look and reach no company rows. Read from the catalogue, so it sees rights granted
 *  to PUBLIC too. */
export async function audit(tx) {
  const problems = [], notes = [];
  const [r] = await tx`select rolsuper, rolbypassrls, rolcreaterole, rolcreatedb, rolreplication,
    (select count(*)::int from pg_auth_members m where m.member = r.oid) as member_of from pg_roles r where rolname = ${ROLE}`;
  if (!r) return { problems: [`the login ${ROLE} does not exist`], notes };
  for (const k of ['rolsuper', 'rolbypassrls', 'rolcreaterole', 'rolcreatedb', 'rolreplication']) if (r[k]) problems.push(`${ROLE} has ${k}`);
  if (r.member_of) problems.push(`${ROLE} is a member of another role`);
  const schemas = await tx`
    select nspname as name, has_schema_privilege(${ROLE}, oid, 'USAGE') as usage, has_schema_privilege(${ROLE}, oid, 'CREATE') as creates
    from pg_namespace where nspname !~ '^pg_' and nspname <> 'information_schema'`;
  for (const s of schemas) {
    if (s.creates) problems.push(`${ROLE} may create objects in schema ${s.name}`);
    if (!s.usage || s.name === SCHEMA) continue;
    (APP_SCHEMAS.includes(s.name) ? problems : notes).push(`${ROLE} may enter schema ${s.name}`);
  }
  const fromExtension = (classid, oid) => tx`select exists (select 1 from pg_depend d where d.classid = ${classid}::regclass and d.objid = ${oid}::oid and d.deptype = 'e') as yes`;
  const relations = await tx`
    select c.oid::int as oid, n.nspname || '.' || c.relname as name
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname !~ '^pg_' and n.nspname not in ('information_schema', ${SCHEMA}) and has_schema_privilege(${ROLE}, n.oid, 'USAGE')
      and case when c.relkind = 'S' then has_sequence_privilege(${ROLE}, c.oid, 'USAGE, SELECT, UPDATE')
        when c.relkind in ('r', 'p', 'v', 'm', 'f') then has_table_privilege(${ROLE}, c.oid, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE')
          or has_any_column_privilege(${ROLE}, c.oid, 'SELECT, INSERT, UPDATE') else false end`;
  for (const t of relations) {
    const [e] = await fromExtension('pg_class', t.oid);
    (e.yes ? notes : problems).push(`${ROLE} has rights on ${t.name}`);
  }
  const definers = await tx`
    select p.oid::int as oid, n.nspname as schema, n.nspname || '.' || p.proname as name
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where p.prosecdef and p.prorettype not in ('trigger'::regtype, 'event_trigger'::regtype) and n.nspname !~ '^pg_' and n.nspname <> 'information_schema'
      and has_schema_privilege(${ROLE}, n.oid, 'USAGE') and has_function_privilege(${ROLE}, p.oid, 'EXECUTE')`;
  for (const f of definers) {
    const [e] = await fromExtension('pg_proc', f.oid);
    (e.yes ? notes : problems).push(`${ROLE} may run ${f.name}, which runs as its owner`);
  }
  // Nothing in the copy may reach another schema: what the database records it depends on, then what its function
  // bodies (kept as text) name.
  await tx.unsafe(`set local search_path = ''`);
  for (const r of await reaches(tx, SCHEMA)) problems.push(`${SCHEMA} ${r.what} depends on ${r.needs}`);
  const outside = await outsideSchemas(tx, SCHEMA);
  const texts = await tx`
    select p.proname::text as name, pg_get_functiondef(p.oid) as def, p.prosecdef as definer
    from pg_proc p where p.pronamespace = to_regnamespace(${SCHEMA})`;
  for (const f of texts) {
    if (f.definer) problems.push(`${SCHEMA} function ${f.name} runs as its owner`);
    if (namesSchema(f.def.replaceAll(`${SCHEMA}.`, ''), outside)) problems.push(`${SCHEMA} function ${f.name} names another schema`);
  }
  return { problems, notes };
}

/** Columns the real tables have that the copy lacks (or the other way): the copy is from before a migration. */
export async function drift(sql) {
  return sql`
    with cols as (
      select n.nspname as s, c.relname as t, a.attname as c, format_type(a.atttypid, a.atttypmod) as type
      from pg_attribute a join pg_class c on c.oid = a.attrelid join pg_namespace n on n.oid = c.relnamespace
      where n.nspname in ('pos', ${SCHEMA}) and c.relkind in ('r', 'v') and a.attnum > 0 and not a.attisdropped and c.relname not in ('renovation_brands', 'stand_in'))
    select coalesce(p.t, r.t) as table, coalesce(p.c, r.c) as column, case when r.c is null then 'missing in the copy' when p.c is null then 'gone from pos' else 'type differs' end as what
    from (select * from cols where s = 'pos') p full join (select * from cols where s = ${SCHEMA}) r on r.t = p.t and r.c = p.c
    where p.c is null or r.c is null or replace(p.type, 'pos.', '') <> replace(r.type, 'review.', '')
    order by 1, 2`;
}
