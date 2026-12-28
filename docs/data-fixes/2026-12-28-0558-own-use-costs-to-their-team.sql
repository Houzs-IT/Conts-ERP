-- APPLIED to production on 28 Dec 2026 (17:33 Malaysian time) as migration 0558_own_use_costs_to_their_team
-- (migrate-production.yml, --only=0558_own_use_costs_to_their_team, the dry run first), after #2144 was merged and 0557
-- applied. Kept here, not in migrations-pg: a one-off change of production rows; public.pos_migrations keeps its row. The
-- run ended green: 4 units set; 239 ledger lines of these units moved in 83 entries, with 18 lines beside them and 2 of
-- vouchers that pay their bills. Checked the same evening (read only): every account's total, every line's amount and the
-- money accounts are as they were, each entry's departments balance, and what was there before is in backup.own_use_0558.
-- 0558_own_use_costs_to_their_team: what the showrooms and warehouses cost, booked on Rental until now, goes to the team
-- that uses each (chew agreed on it, 22 Dec 2026). What is booked from now on goes there by itself (engine: acc/rules.ts
-- usersTags, conts/own-use.ts).
--
-- What changes, company 1 only:
--   1. Four units (Property OS), picked by what each is; each gets a history line, as the Units page writes one:
--        the two showrooms The Conts uses where no guest stays: Used by Inhouse Reno;
--        the warehouse with nobody named: Used by Dream Crafter;
--        the showroom The Conts uses where guests stay: a rental again.
--   2. The ledger. Every posted line that names a showroom or warehouse a renovation team uses, and is on Rental with no
--      team or on Rental (general), goes to Renovation and that team: in AutoCount's entries, and in those the engine makes
--      by the same rule (vouchers, bills, money received, petty cash, utility bills, the owners' O2 and bills). What stands
--      against it goes to Renovation too, so each entry's departments still balance: the bank's or the creditor's line of the
--      same amount in its entry, and both lines of a voucher that pays only such bills.
--      A line on a team somebody chose stays, and so does a manual journal, which is booked as it is typed.
-- Only whose a line is changes. No amount, account, day, unit or document does, and no line is added or taken away, so the
-- company's figures, the balance sheet and the bank reconciliation stay as they are: Rental's costs go down, Renovation's up.
--
-- It stops, and nothing changes, when the units a renovation team then uses are not the five agreed on, or when an entry's
-- departments would no longer balance as they do. What was there before is in backup.own_use_0558, and it refuses to run when
-- that is there. On an empty database it does nothing.
--
-- REVERSAL, in one transaction (revert the code first):
--   update scm.journal_entry_lines l set department = b.old ->> 'department', sub_department_id = (b.old ->> 'team')::uuid
--     from backup.own_use_0558 b where b.what = 'ledger line' and l.id::text = b.row_id;
--   update pos.units u set purpose = b.old ->> 'purpose', used_by = b.old ->> 'usedBy'
--     from backup.own_use_0558 b where b.what = 'unit' and u.id = b.row_id;
--   drop table backup.own_use_0558;
--
-- APPLY: after 0557, whose view it reads; production through the GitHub workflow "Apply migrations to production" with
--   only=0558_own_use_costs_to_their_team, the dry run first.
set local search_path = scm, public, extensions;
set local lock_timeout = '5s';

do $$
declare
  co constant bigint := 1;
  -- The units the renovation teams use, as agreed: id and Used by of each.
  agreed constant text := '288674fe5d052f7ba36bb1e2c706d4e0';
  stamp constant text := to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
  is_now text;
  units_set int;
  its int;
  beside int;
  paying int;
  n int;
begin
  if to_regclass('backup.own_use_0558') is not null then
    raise exception '0558: backup.own_use_0558 is there already: it ran before. Nothing changed.';
  end if;
  if not exists (select 1 from journal_entries j where j.company_id = co) then
    raise notice '0558: no entries (an empty database): nothing to do';
    return;
  end if;
  create schema if not exists backup;
  create table backup.own_use_0558 (
    row_id text primary key, what text not null check (what in ('unit', 'ledger line')), old jsonb not null
  );

  -- 1. The units.
  create temp table k0558_unit on commit drop as
  select u.id, u.purpose as old_purpose, u.used_by as old_used_by, case when g.guests then 'rental' else u.purpose end as purpose,
         case when g.guests then u.used_by when u.used_by is null then 'dream_crafter' else 'inhouse_reno' end as used_by
    from pos.units u
    cross join lateral (select exists (
      select 1 from pos.reservations r where r.unit_id = u.id and r.channel in ('airbnb', 'booking_com', 'direct')
         and r.state in ('confirmed', 'checked_in', 'checked_out') and r.check_out >= '2026-12-01') as guests) g
   where (u.purpose = 'showroom' and u.used_by = 'the_conts') or (u.purpose = 'warehouse' and u.used_by is null);
  get diagnostics units_set = row_count;
  insert into backup.own_use_0558
  select k.id, 'unit', jsonb_build_object('purpose', k.old_purpose, 'usedBy', k.old_used_by) from k0558_unit k;
  update pos.units u set purpose = k.purpose, used_by = k.used_by, updated_at = stamp from k0558_unit k where u.id = k.id;
  insert into pos.audit_log (actor_id, actor_label, action, entity_table, entity_id, before_state, after_state, source, occurred_at)
  select null, 'Data fix 0558', 'unit.update', 'units', k.id, c.before::text, c.after::text, 'system', stamp
    from k0558_unit k
    cross join lateral (select
      case when k.purpose <> k.old_purpose then jsonb_build_object('purpose', k.old_purpose) else jsonb_build_object('usedBy', k.old_used_by) end as before,
      case when k.purpose <> k.old_purpose then jsonb_build_object('purpose', k.purpose) else jsonb_build_object('usedBy', k.used_by) end as after) c;
  select md5(string_agg(u.id || ' ' || u.used_by, ',' order by u.id collate "C")) into is_now
    from public.conts_own_use_units u where u.used_by in ('inhouse_reno', 'dream_crafter');
  if is_now is distinct from agreed then
    raise exception '0558: the units the renovation teams use are not the five agreed on (%). Nothing changed.', is_now;
  end if;

  -- 2. Their lines, and the line that stands against them.
  create temp table k0558_line on commit drop as
  select l.id, l.journal_entry_id as je, (l.debit_sen - l.credit_sen)::bigint as sen, t.id as team
    from public.conts_own_use_units u
    join acc_sub_departments t on t.company_id = co and t.fixed_key = case u.used_by when 'inhouse_reno' then 'theconts' when 'dream_crafter' then 'dreamcrafter' end
    join journal_entry_lines l on l.unit_id = u.id and l.department = 'rental'
    join journal_entries j on j.id = l.journal_entry_id
   where j.company_id = co and j.posted and regexp_replace(j.source_type, '_REVERSAL$', '') in ('ACJ', 'PV', 'API', 'RCT', 'CLM', 'UTA', 'OWB', 'OWO')
     and (l.sub_department_id is null or l.sub_department_id = (select g.id from acc_sub_departments g where g.company_id = co and g.fixed_key = 'rental_general'));
  get diagnostics its = row_count;
  insert into k0558_line
  select o.id, m.je, (o.debit_sen - o.credit_sen)::bigint, null
    from (select k.je, sum(k.sen) as sen from k0558_line k group by k.je having sum(k.sen) <> 0) m
    join journal_entry_lines o on o.journal_entry_id = m.je and o.debit_sen - o.credit_sen = -m.sen
     and o.department = 'rental' and o.unit_id is null and o.sub_department_id is null;
  get diagnostics beside = row_count;

  -- The vouchers that pay such a bill without naming its unit. One that pays anything else too would have to be split.
  create temp table k0558_paying on commit drop as
  select j.id as je, bool_and(b.whole is true) as whole
    from payment_vouchers v
    join pv_allocations a on a.pv_id = v.id
    left join lateral (
      select bool_and(k.id is not null) as whole, count(k.id) as moved
        from ap_invoices i
        join journal_entries bj on bj.company_id = co and bj.source_type = 'API' and bj.source_doc_no = i.invoice_number and bj.posted and not coalesce(bj.reversed, false)
        join journal_entry_lines bl on bl.journal_entry_id = bj.id
        left join k0558_line k on k.id = bl.id
       where i.id = a.ap_invoice_id) b on true
    join journal_entries j on j.company_id = co and j.source_type = 'PV' and j.source_doc_no = v.pv_number and j.posted and not coalesce(j.reversed, false)
   where v.company_id = co and exists (select 1 from journal_entry_lines c where c.journal_entry_id = j.id and c.account_code = '400-0000' and c.department = 'rental' and c.unit_id is null)
   group by j.id having bool_or(b.moved > 0);
  if exists (select 1 from k0558_paying p where not p.whole) then
    raise exception '0558: a voucher pays one of these bills together with others. Nothing changed.';
  end if;
  insert into k0558_line
  select o.id, p.je, (o.debit_sen - o.credit_sen)::bigint, null
    from k0558_paying p
    join journal_entry_lines o on o.journal_entry_id = p.je and o.department = 'rental' and o.unit_id is null and o.sub_department_id is null;
  get diagnostics paying = row_count;

  -- No entry's departments balance less well than they do.
  select count(*) into n from (
    select (select sum(abs(d.sen)) from (
              select sum(l.debit_sen - l.credit_sen) as sen from journal_entry_lines l
               where l.journal_entry_id = e.je group by l.department) d) as was,
           (select sum(abs(d.sen)) from (
              select sum(l.debit_sen - l.credit_sen) as sen from journal_entry_lines l left join k0558_line k on k.id = l.id
               where l.journal_entry_id = e.je group by case when k.id is null then l.department else 'supply' end) d) as would_be
      from (select distinct k.je from k0558_line k) e) c
   where c.would_be > c.was;
  if n > 0 then
    raise exception '0558: the departments of % entries would no longer balance. Nothing changed.', n;
  end if;

  insert into backup.own_use_0558
  select l.id::text, 'ledger line', jsonb_build_object('department', l.department, 'team', l.sub_department_id)
    from journal_entry_lines l join k0558_line k on k.id = l.id;
  update journal_entry_lines l set department = 'supply', sub_department_id = k.team from k0558_line k where l.id = k.id;
  raise notice '0558: % units set; % ledger lines of these units moved in % entries, with % lines beside them and % of vouchers that pay their bills',
    units_set, its, (select count(distinct k.je) from k0558_line k), beside, paying;
end $$;
