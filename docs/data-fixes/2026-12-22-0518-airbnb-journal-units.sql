-- APPLIED to production on 22 Dec 2026 (17:28 Malaysian time) as migration 0518_airbnb_journal_units
-- (migrate-production.yml, --only=0518, the dry run first, which had it as the only one pending), after #1868 was
-- merged and Property OS had published it. Kept here, not in migrations-pg: a one-off change of production rows;
-- public.pos_migrations keeps its row. The run ended green: "0518: 820 line(s) given their unit, 2 moved guest(s) split
-- into two lines; 0 booking line(s) left without a unit". Checked the same day: every entry still adds up, no Airbnb
-- booking line without its unit, every unit named is one the system holds.
-- 0518_airbnb_journal_units: the Airbnb payout entries already in the books (source ABNB) get the unit on each booking's
-- line, as the system writes it from now on (functions/_lib/airbnbJournal.ts, functions/api/airbnb-recon/journal.ts
-- unitSharesOf). Finance, 21 Dec 2026: the payout entries are made by the system "with units", so the books can be read
-- unit by unit, from 1 November 2026 (October's are in AutoCount's books, which name their units already); the owner,
-- 22 Dec 2026, asked to build the Airbnb part first ("可以先做这一part 吗？").
--
-- Why: the entries made so far came from the reconciliation's button before a line could carry a unit. Each booking's
-- line names its booking in its description ("<what>: <confirmation code> · <guest>"); the code finds the reservation
-- (external_ref, as the reconciliation reads it: any channel but blocks and owner stays), and the reservation its unit.
--
-- What changes, lines of posted ABNB entries not reversed that have no unit yet, company 1 only:
--   1. A line whose booking is on one unit, its guest not moved: unit_id = that unit. Counted reservations (confirmed,
--      checked in or out) decide; a booking with none counted (cancelled, paid anyway) takes its reservations' unit.
--   2. A line whose guest moved part-way (pos.reservation_unit_moves, the move day inside the stay, as unitMoves.ts counts
--      it): the line keeps the nights before the move, with the unit left; a new line of the same entry, account, side,
--      description, party, project, department and sub-department takes the nights after, with the unit moved to. The
--      money is shared by nights as the owner statement shares a moved stay: the first part rounded to the sen, the second
--      the rest. A part that rounds to nothing makes no line: the whole stays on the other unit.
--   No amount moves between accounts; no entry's date, number, total or posting changes.
-- Left without a unit: the bank line, a line with no booking (a rebate), a code the system does not hold, and a booking
-- on more than one unit with no move recorded (finance sees those on the Airbnb reconciliation).
--
-- BACKUP: every line it touched is listed in backup.abnb_line_units_0518 (kind tagged, kept or added; a kept line with
-- its debit and credit before).
-- It stops, and nothing changes, when an entry it touched no longer adds up afterwards, or a line it would split is
-- charged to an owner (scm.ledger_owner_charges). On an empty database it does nothing. A one-off change of production
-- rows: once applied it moves to docs/data-fixes.
--
-- APPLY: production through the GitHub workflow "Apply migrations to production" with only=0518, dry run first, once the
-- code of the same change is live (so an entry made by hand meanwhile is caught too).
-- REVERSAL, in one transaction:
--   delete from scm.journal_entry_lines where id in (select line_id from backup.abnb_line_units_0518 where kind = 'added');
--   update scm.journal_entry_lines l set unit_id = null, debit_sen = coalesce(b.debit_before, l.debit_sen),
--          credit_sen = coalesce(b.credit_before, l.credit_sen)
--     from backup.abnb_line_units_0518 b where b.line_id = l.id and b.kind in ('tagged', 'kept');
--   drop table backup.abnb_line_units_0518;
set local search_path = scm, public, extensions;
set local lock_timeout = '5s';

do $$
declare
  co constant bigint := 1;
  tagged int;
  kept int;
  added int;
  left_out int;
  bad int;
begin
  if to_regclass('pos.reservations') is null or to_regclass('scm.journal_entry_lines') is null then
    raise notice '0518: no ledger or no reservations here: nothing to do';
    return;
  end if;
  if to_regclass('backup.abnb_line_units_0518') is not null then
    raise exception '0518: backup.abnb_line_units_0518 is there already: it ran before. Nothing changed.';
  end if;

  -- The booking lines of the Airbnb payout entries that name no unit, with the code their description names.
  create temp table abnb_lines on commit drop as
  select l.id as line_id, l.journal_entry_id, l.debit_sen, l.credit_sen,
         upper(substring(l.notes from ': (HM[A-Za-z0-9]{8})')) as code
  from scm.journal_entry_lines l
  join scm.journal_entries e on e.id = l.journal_entry_id
  where e.company_id = co and e.source_type = 'ABNB' and e.posted and not coalesce(e.reversed, false)
    and e.reversed_by_je is null and l.unit_id is null
    and substring(l.notes from ': (HM[A-Za-z0-9]{8})') is not null;

  if not exists (select 1 from abnb_lines) then
    raise notice '0518: no Airbnb payout line without a unit: nothing to do';
    return;
  end if;

  -- Each code's reservations: the counted ones, or all of them when none is counted.
  create temp table abnb_res on commit drop as
  with res as (
    select upper(trim(r.external_ref)) as code, r.id, r.unit_id::text as unit_id, r.check_in::date as ci, r.check_out::date as co_day,
           r.state in ('confirmed', 'checked_in', 'checked_out') as counted
    from pos.reservations r
    where r.channel not in ('maintenance_block', 'owner_stay') and nullif(trim(r.external_ref), '') is not null
      and upper(trim(r.external_ref)) in (select distinct code from abnb_lines)
  )
  select r.* from res r
  where r.counted or not exists (select 1 from res x where x.code = r.code and x.counted);

  -- One row per code: its one unit, or its move (only a booking of one reservation whose guest moved is split).
  create temp table abnb_code on commit drop as
  select c.code,
         (select count(distinct x.unit_id) from abnb_res x where x.code = c.code) as units,
         (select min(x.unit_id) from abnb_res x where x.code = c.code) as unit_id,
         mv.from_unit_id::text as from_unit, mv.to_unit_id::text as to_unit,
         (mv.moved_on::date - one.ci) as nights_from, (one.co_day - mv.moved_on::date) as nights_to
  from (select distinct code from abnb_lines) c
  left join lateral (select x.* from abnb_res x where x.code = c.code and (select count(*) from abnb_res y where y.code = c.code) = 1) one on true
  left join pos.reservation_unit_moves mv
    on mv.reservation_id = one.id and mv.moved_on::date > one.ci and mv.moved_on::date < one.co_day;

  -- Any other reservation of a code with a move inside its stay: that code is left alone (counted below).
  delete from abnb_code c where c.from_unit is null and exists (
    select 1 from abnb_res x join pos.reservation_unit_moves mv on mv.reservation_id = x.id
    where x.code = c.code and mv.moved_on::date > x.ci and mv.moved_on::date < x.co_day);

  -- The split of each moved line: the first part rounded to the sen (as Math.round), the second the rest.
  create temp table abnb_split on commit drop as
  select a.line_id, a.journal_entry_id, a.debit_sen, a.credit_sen, c.from_unit, c.to_unit,
         floor((a.credit_sen - a.debit_sen)::numeric * c.nights_from / (c.nights_from + c.nights_to) + 0.5)::bigint as first_part,
         (a.credit_sen - a.debit_sen)::bigint as whole
  from abnb_lines a join abnb_code c on c.code = a.code
  where c.from_unit is not null and c.nights_from > 0 and c.nights_to > 0;

  bad := 0;
  if to_regclass('scm.ledger_owner_charges') is not null then
    select count(*) into bad from abnb_split s join scm.ledger_owner_charges o on o.line_id = s.line_id;
  end if;
  if bad > 0 then
    raise exception '0518: % line(s) to split are charged to an owner. Nothing changed.', bad;
  end if;

  create schema if not exists backup;
  create table backup.abnb_line_units_0518 (
    line_id uuid primary key, kind text not null check (kind in ('tagged', 'kept', 'added')), unit_id text not null,
    debit_before integer, credit_before integer
  );

  -- 1. One unit, no move.
  with t as (
    update scm.journal_entry_lines l set unit_id = c.unit_id
    from abnb_lines a join abnb_code c on c.code = a.code
    where l.id = a.line_id and c.from_unit is null and c.units = 1 and c.unit_id is not null
    returning l.id, l.unit_id
  )
  insert into backup.abnb_line_units_0518 (line_id, kind, unit_id) select id, 'tagged', unit_id from t;
  get diagnostics tagged = row_count;

  -- 2. A moved guest. A part that rounds to nothing: the line goes whole to the other unit.
  with t as (
    update scm.journal_entry_lines l set unit_id = case when s.first_part = 0 then s.to_unit else s.from_unit end
    from abnb_split s
    where l.id = s.line_id and (s.first_part = 0 or s.first_part = s.whole)
    returning l.id, l.unit_id
  )
  insert into backup.abnb_line_units_0518 (line_id, kind, unit_id) select id, 'tagged', unit_id from t;
  get diagnostics left_out = row_count;
  tagged := tagged + left_out;

  insert into backup.abnb_line_units_0518 (line_id, kind, unit_id, debit_before, credit_before)
  select s.line_id, 'kept', s.from_unit, s.debit_sen, s.credit_sen from abnb_split s
  where s.first_part <> 0 and s.first_part <> s.whole;
  get diagnostics kept = row_count;

  with fresh as (
    insert into scm.journal_entry_lines (journal_entry_id, line_no, account_code, debit_sen, credit_sen, party_type, party_code,
                                         party_name, notes, company_id, project_id, department, unit_id, sub_department_id)
    select l.journal_entry_id,
           (select max(x.line_no) from scm.journal_entry_lines x where x.journal_entry_id = l.journal_entry_id)
             + row_number() over (partition by l.journal_entry_id order by l.line_no),
           l.account_code, greatest(-(s.whole - s.first_part), 0), greatest(s.whole - s.first_part, 0), l.party_type, l.party_code,
           l.party_name, l.notes, l.company_id, l.project_id, l.department, s.to_unit, l.sub_department_id
    from abnb_split s join scm.journal_entry_lines l on l.id = s.line_id
    where s.first_part <> 0 and s.first_part <> s.whole
    returning id, unit_id
  )
  insert into backup.abnb_line_units_0518 (line_id, kind, unit_id) select id, 'added', unit_id from fresh;
  get diagnostics added = row_count;

  update scm.journal_entry_lines l
     set unit_id = s.from_unit, debit_sen = greatest(-s.first_part, 0), credit_sen = greatest(s.first_part, 0)
  from abnb_split s
  where l.id = s.line_id and s.first_part <> 0 and s.first_part <> s.whole;

  -- Every entry it touched still adds up.
  select count(*) into bad from (
    select l.journal_entry_id from scm.journal_entry_lines l
    where l.journal_entry_id in (
      select l2.journal_entry_id from scm.journal_entry_lines l2 join backup.abnb_line_units_0518 b on b.line_id = l2.id)
    group by l.journal_entry_id having sum(l.debit_sen) <> sum(l.credit_sen)
  ) x;
  if bad > 0 then
    raise exception '0518: % entr(y/ies) would no longer add up. Nothing changed.', bad;
  end if;

  select count(*) into left_out from abnb_lines a
  where not exists (select 1 from backup.abnb_line_units_0518 b where b.line_id = a.line_id);
  raise notice '0518: % line(s) given their unit, % moved guest(s) split into two lines; % booking line(s) left without a unit',
    tagged, added, left_out;
end $$;
