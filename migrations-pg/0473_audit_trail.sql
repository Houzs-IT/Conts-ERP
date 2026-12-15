-- 0473_audit_trail: who, when and what changed (before and after) for every change in the areas the owner named
-- (owner, 13 Dec 2026: "for every action: who did it, when, and what changed (before and after)"): reservations,
-- payments received, cleaning jobs, maintenance, owner statements, payouts, plus the costs on a statement, owners and
-- their bank accounts, user accounts and permissions.
--
--   audit_log.on_behalf_of     the real person behind the account that acted, when the system knows it (today: the
--                              staging account switcher's signed-in person). Empty otherwise.
--   pos.audit_secret_key(k)    whether a field holds a password, PIN, token, secret, bank / card number or IC / passport
--                              number: the same rule as functions/_lib/auditMask.ts.
--   pos.audit_mask(j)          j with every such field's value replaced by "***", at any depth.
--   pos.audit_row_change()     AFTER INSERT / UPDATE / DELETE on each table below: one audit_log row, source 'row',
--                              action '<table>.insert|update|delete', on the record its page shows (a payment, a
--                              cleaner on a job or a statement line goes on its reservation, job or statement), with
--                              the changed columns before and after, masked BEFORE the row is written. The actor is the
--                              person the API set for that statement's transaction (app.actor_id, app.actor_label,
--                              app.on_behalf_of: set_config local to it, functions/_lib/db.ts runAsActor); with none set
--                              (Channex, HostPlatform, the scheduled worker) it is System, source 'system'. Any failure
--                              is a warning and the change goes on. Demo store copies of the trigger (demo.sync) do
--                              nothing: only the pos tables are recorded.
--   audit_log is append-only: UPDATE, DELETE and TRUNCATE of pos.audit_log are refused (the demo store's copy is not),
--                              and its actor_id no longer points at users (a deleted person's rows keep their id).
--
-- APPLY: production through the GitHub workflow "Apply migrations to production", dry run first, then only=0473.
--   The code works before and after: until it is applied there are no row-level entries and on_behalf_of is not
--   written. Each table is taken only if it exists.
-- REVERSAL (revert the code first, or leave it: it checks for the column):
--   drop trigger audit_row on pos.<table> and on demo.<table>, for each table in the list at the end;
--   drop trigger audit_log_append_only on pos.audit_log; drop trigger audit_log_no_truncate on pos.audit_log;
--   (and the same two on demo.audit_log, where demo.sync copied them)
--   drop function pos.audit_row_change(); drop function pos.audit_log_append_only();
--   drop function pos.audit_mask(jsonb); drop function pos.audit_secret_key(text);
--   alter table pos.audit_log add constraint audit_log_actor_id_fkey foreign key (actor_id) references pos.users(id)
--     on delete set null not valid;   -- not valid: rows of people deleted since keep their id
--   select demo.drop_views(); alter table pos.audit_log drop column on_behalf_of; select demo.sync();
-- GRANTS: none - a new column keeps the table's grants; the functions run as the caller (pos_app owns audit_log).
set local search_path = pos;
set local lock_timeout = '5s';

alter table audit_log add column if not exists on_behalf_of text;
-- Deleting a person (hr.ts, an owner's login) set their audit rows' actor_id to null through this key, which an
-- append-only trail cannot allow, and which lost who did it. The id now stays; actor_label always had the name.
alter table audit_log drop constraint if exists audit_log_actor_id_fkey;

create or replace function pos.audit_secret_key(k text) returns boolean language sql immutable as $$
  select lower(regexp_replace(k, '[^a-zA-Z0-9]', '', 'g'))
    ~ '(password|passcode|passwd|secret|token|apikey|privatekey|backupcode|cvv|iban|hash$|pin$|pincode|^bankaccount$|bankaccountnumber|^accountnumber$|cardnumber|^cardno$|icnumber|^icno$|nric|passportnumber|passportno)'
$$;

create or replace function pos.audit_mask(j jsonb) returns jsonb language plpgsql immutable as $$
declare
  k text; v jsonb; out jsonb := '{}'::jsonb;
begin
  if j is null then return null; end if;
  if jsonb_typeof(j) = 'array' then
    return coalesce((select jsonb_agg(pos.audit_mask(e) order by i) from jsonb_array_elements(j) with ordinality x(e, i)), '[]'::jsonb);
  end if;
  if jsonb_typeof(j) <> 'object' then return j; end if;
  for k, v in select key, value from jsonb_each(j) loop
    out := out || jsonb_build_object(k, case when pos.audit_secret_key(k) and v <> 'null'::jsonb then '"***"'::jsonb else pos.audit_mask(v) end);
  end loop;
  return out;
end $$;

-- tg_argv[0]: the record the history belongs to (its audit entity_table); tg_argv[1]: the column holding its id.
create or replace function pos.audit_row_change() returns trigger language plpgsql as $$
declare
  o jsonb; n jsonb; b jsonb := '{}'::jsonb; a jsonb := '{}'::jsonb; k text;
  actor text := nullif(current_setting('app.actor_id', true), '');
  quiet constant text[] := array['updated_at', 'last_login_at', 'failed_attempts', 'locked_until', 'totp_last_step'];
begin
  if tg_table_schema <> 'pos' then return null; end if;
  begin
    if tg_op <> 'INSERT' then o := to_jsonb(old); end if;
    if tg_op <> 'DELETE' then n := to_jsonb(new); end if;
    if tg_op = 'UPDATE' then
      for k in select jsonb_object_keys(n) loop
        if not (k = any(quiet)) and (o -> k) is distinct from (n -> k) then
          b := b || jsonb_build_object(k, o -> k);
          a := a || jsonb_build_object(k, n -> k);
        end if;
      end loop;
      if a = '{}'::jsonb then return null; end if;
    elsif tg_op = 'INSERT' then
      a := n - quiet;
    else
      b := o - quiet;
    end if;
    insert into pos.audit_log (actor_id, actor_label, action, entity_table, entity_id, before_state, after_state, source, occurred_at, on_behalf_of)
    values (
      actor,
      case when actor is null then 'System' else coalesce(nullif(current_setting('app.actor_label', true), ''), 'Unknown') end,
      tg_table_name || '.' || lower(tg_op),
      tg_argv[0],
      coalesce(coalesce(n, o) ->> tg_argv[1], '?'),
      case when b = '{}'::jsonb then null else pos.audit_mask(b)::text end,
      case when a = '{}'::jsonb then null else pos.audit_mask(a)::text end,
      case when actor is null then 'system' else 'row' end,
      to_char(clock_timestamp() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      nullif(current_setting('app.on_behalf_of', true), ''));
  exception when others then
    raise warning 'audit_row_change: %.% % not recorded: %', tg_table_schema, tg_table_name, tg_op, sqlerrm;
  end;
  return null;
end $$;

create or replace function pos.audit_log_append_only() returns trigger language plpgsql as $$
begin
  if tg_table_schema <> 'pos' then return case when tg_op = 'DELETE' then old else new end; end if;
  raise exception 'audit_log is append-only: % is not allowed', tg_op using errcode = 'insufficient_privilege';
end $$;

drop trigger if exists audit_log_append_only on audit_log;
create trigger audit_log_append_only before update or delete on audit_log for each row execute function pos.audit_log_append_only();
drop trigger if exists audit_log_no_truncate on audit_log;
create trigger audit_log_no_truncate before truncate on audit_log for each statement execute function pos.audit_log_append_only();

do $$
declare t record;
begin
  for t in select * from (values
    ('reservations', 'reservations', 'id'),
    ('guests', 'guests', 'id'),
    ('booking_payments', 'reservations', 'reservation_id'),
    ('issued_documents', 'issued_documents', 'id'),
    ('tasks', 'tasks', 'id'),
    ('task_cleaners', 'tasks', 'task_id'),
    ('maintenance_issues', 'maintenance_issues', 'id'),
    ('maintenance_windows', 'maintenance_issues', 'issue_id'),
    ('owner_statements', 'owner_statements', 'id'),
    ('statement_lines', 'owner_statements', 'statement_id'),
    ('statement_units', 'owner_statements', 'statement_id'),
    ('owner_adjustments', 'owner_adjustments', 'id'),
    ('payouts', 'payouts', 'id'),
    ('expenses', 'expenses', 'id'),
    ('owners', 'owners', 'id'),
    ('owner_bank_accounts', 'owners', 'owner_id'),
    ('users', 'users', 'id'),
    ('role_access', 'role_access', 'role'),
    ('access_rules', 'access_rules', 'scope_id'),
    ('person_category_access', 'users', 'user_id'),
    ('department_category_access', 'departments', 'department_id')
  ) v(tbl, entity, idcol) loop
    if to_regclass(format('pos.%I', t.tbl)) is not null then
      execute format('drop trigger if exists audit_row on pos.%I', t.tbl);
      execute format('create trigger audit_row after insert or update or delete on pos.%I for each row execute function pos.audit_row_change(%L, %L)', t.tbl, t.entity, t.idcol);
    end if;
  end loop;
end $$;

-- Demo mode mirrors every pos column (0203): its views take on_behalf_of.
select demo.sync();
