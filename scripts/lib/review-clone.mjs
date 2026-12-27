// The store review copy's structure and grants (scripts/review-setup.mjs): schema `review` built from the structure of
// schema `pos` as it stands, with no rows, and the login `pos_review` that can reach nothing else. Every function
// takes a postgres.js transaction.
export const SCHEMA = 'review';
export const ROLE = 'pos_review';
export const MARK = 'conts-store-review-copy';

/** Schemas holding the company's data: the review login may not even enter them. */
export const APP_SCHEMAS = ['pos', 'demo', 'demo_pos', 'scm', 'backup'];
const OUTSIDE = /\b(pos|demo|demo_pos|scm|backup|public|auth|storage|vault)\.[a-z_"]/i;

/** A definition deparsed from `pos` (with an empty search_path, so every name is qualified), moved to `review`. */
export const moved = (text) => text.replace(/(?<![\w.])pos\./g, `${SCHEMA}.`).replace(/'pos'/g, `'${SCHEMA}'`);

const q = (name) => `"${name.replaceAll('"', '""')}"`;
const rel = (schema, name) => `${q(schema)}.${q(name)}`;

/** Drops the old copy, after making sure it is one this script made. */
export async function dropCopy(tx) {
  const [there] = await tx`select obj_description(oid, 'pg_namespace') as mark from pg_namespace where nspname = ${SCHEMA}`;
  if (there && there.mark !== MARK) throw new Error(`A schema called "${SCHEMA}" exists that this script did not make. Nothing was changed.`);
  if (there) await tx.unsafe(`drop schema ${SCHEMA} cascade`);
}

async function functions(tx, report) {
  const rows = await tx`
    select p.proname as name, pg_get_functiondef(p.oid) as def, p.prosrc as src, p.prosecdef as definer, p.proretset as many,
      pg_get_function_arguments(p.oid) as args, pg_get_function_result(p.oid) as result, p.prokind as kind
    from pg_proc p where p.pronamespace = 'pos'::regnamespace order by p.proname`;
  for (const f of rows) {
    if (f.kind !== 'f') throw new Error(`pos.${f.name} is not a plain function: review-clone.mjs does not copy it yet.`);
    if (!OUTSIDE.test(f.src.replace(/(?<![\w.])pos\./g, ''))) {
      // Runs as whoever calls it, never as its owner.
      await tx.unsafe(moved(f.def).replace(/\n SECURITY DEFINER\b/g, '').replace(/ SECURITY DEFINER\b/g, ''));
      continue;
    }
    if (f.result === 'trigger') throw new Error(`The trigger function pos.${f.name} reads outside schema pos: it cannot be copied safely.`);
    // It reads the books (another system's tables): the copy answers with nothing.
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
  while (left.length) {
    const later = [];
    for (const v of left) {
      if (OUTSIDE.test(v.def.replace(/(?<![\w.])pos\./g, ''))) {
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
  await guardReviewers(tx);
  return report;
}

/** The login and its rights: rows in `review` only. `password` null leaves it as it is. */
export async function grantCopy(tx, password) {
  const [role] = await tx`select 1 as ok from pg_roles where rolname = ${ROLE}`;
  if (!role) await tx.unsafe(`create role ${ROLE} login noinherit`);
  await tx.unsafe(`alter role ${ROLE} set search_path = ${SCHEMA}`);
  await tx.unsafe(`alter role ${ROLE} set statement_timeout = '20s'`);
  if (password) await tx.unsafe(`alter role ${ROLE} password '${password.replaceAll("'", "''")}'`);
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
  // Nothing in the copy may name the real tables: triggers, functions, views, defaults and foreign keys included.
  await tx.unsafe(`set local search_path = ''`);
  const texts = await tx`
    select 'function ' || p.proname as what, p.prosrc || ' ' || coalesce(array_to_string(p.proconfig, ' '), '') as text, p.prosecdef as definer
      from pg_proc p where p.pronamespace = ${SCHEMA}::regnamespace
    union all select 'view ' || c.relname, pg_get_viewdef(c.oid), false from pg_class c where c.relnamespace = ${SCHEMA}::regnamespace and c.relkind = 'v'
    union all select 'trigger ' || t.tgname, pg_get_triggerdef(t.oid), false from pg_trigger t join pg_class c on c.oid = t.tgrelid
      where c.relnamespace = ${SCHEMA}::regnamespace and not t.tgisinternal
    union all select 'default on ' || c.relname, pg_get_expr(d.adbin, d.adrelid), false from pg_attrdef d join pg_class c on c.oid = d.adrelid where c.relnamespace = ${SCHEMA}::regnamespace
    union all select 'constraint ' || k.conname, pg_get_constraintdef(k.oid), false from pg_constraint k where k.connamespace = ${SCHEMA}::regnamespace
    union all select 'index ' || c.relname, pg_get_indexdef(c.oid), false from pg_class c where c.relnamespace = ${SCHEMA}::regnamespace and c.relkind = 'i'`;
  for (const t of texts) {
    if (t.definer) problems.push(`${SCHEMA} ${t.what} runs as its owner`);
    if (OUTSIDE.test(t.text) || /search_path=.*\bpos\b/.test(t.text)) problems.push(`${SCHEMA} ${t.what} names another schema`);
  }
  return { problems, notes };
}

/** Columns the real tables have that the copy lacks (or the other way): the copy is from before a migration. */
export async function drift(sql) {
  return sql`
    with cols as (
      select n.nspname as s, c.relname as t, a.attname as c, format_type(a.atttypid, a.atttypmod) as type
      from pg_attribute a join pg_class c on c.oid = a.attrelid join pg_namespace n on n.oid = c.relnamespace
      where n.nspname in ('pos', ${SCHEMA}) and c.relkind in ('r', 'v') and a.attnum > 0 and not a.attisdropped and c.relname <> 'renovation_brands')
    select coalesce(p.t, r.t) as table, coalesce(p.c, r.c) as column, case when r.c is null then 'missing in the copy' when p.c is null then 'gone from pos' else 'type differs' end as what
    from (select * from cols where s = 'pos') p full join (select * from cols where s = ${SCHEMA}) r on r.t = p.t and r.c = p.c
    where p.c is null or r.c is null or replace(p.type, 'pos.', '') <> replace(r.type, 'review.', '')
    order by 1, 2`;
}
