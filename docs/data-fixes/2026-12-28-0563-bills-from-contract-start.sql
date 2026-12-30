-- APPLIED to production on 28 Dec 2026 (23:28 Malaysian time) as migration 0563_bills_from_contract_start
-- (migrate-production.yml, --only=0563_bills_from_contract_start, the dry run first), after #2156 was merged. Kept here, not in
-- migrations-pg: a one-off change of production rows; public.pos_migrations keeps its row. The run ended green: 10 bills of 6
-- units and their 10 owner lines went to the month the unit's contract starts. Checked the same evening (read only): nothing
-- else in those rows changed, and the bills' entries in the ledger stayed in the bills' own month.
-- 0563_bills_from_contract_start: a utility bill entered for a month before its unit's contract is deducted from the
-- month the contract starts, and so are its owner lines (chew agreed on 28 Dec 2026, on two new units seen on the Unit
-- report of the month before their contract).
--
-- Why: a new unit's first bills are for the months before its contract, or run into it. They were put in the month each
-- bill is for. An owner's first statement is the one for the month the contract starts, so the owner's share of a bill put
-- in a month before it was on none of them, and its owner lines put the unit on the Unit report of a month before it was
-- ours. With this change the bills entered from now on go to the month the contract starts by themselves
-- (src/lib/deductMonth.ts fromContract); this moves the ones entered before.
--
-- What it moves, by the same rule, as production is when it runs:
--   - a utility bill deducted from November 2026 on (the months before were paid outside the system), in a month none of
--     the unit's contracts has a day in, where one starts later: it is deducted in the month that contract starts. It is
--     marked as moved (rolled), so a later change of its date does not put it back; its statement line does not call it a
--     late bill (functions/_lib/ownerStatement.ts isLate).
--   - its owner lines (O2), dated the first day of the month it was deducted in: the first day of the new month.
-- Nothing else changes: the bill's own month, amount, words, period and payment request stay. The ledger books a bill in
-- its own month, so the books and the P&L stay as they are.
--
-- On production at 23:10 on 28 Dec 2026 (read only): 10 bills and 10 owner lines of 6 units, all from November to
-- December; none on a statement, no lock on any of the units, no final December for their owners.
--
-- It stops, changing nothing, if one of these bills or lines is on a final statement or kept by a lock, if the month it
-- would go to is final for the owner or locked on the unit, or if an owner line is not open, or not dated as above.
-- An empty database, or one with nothing left to move, is left alone. The notices give counts only.
--
-- REVERSAL: the history keeps each row as it was (source 'data fix 0563'):
--   update pos.expenses e set deduct_month = l.before_state::jsonb ->> 'deduct_month', rolled = false from pos.audit_log l
--     where l.source = 'data fix 0563' and l.action = 'expenses.update' and l.entity_id = e.id;
--   update pos.owner_adjustments a set occurred_on = l.before_state::jsonb ->> 'occurred_on' from pos.audit_log l
--     where l.source = 'data fix 0563' and l.action = 'owner_adjustments.update' and l.entity_id = a.id;
--
-- APPLY: production through the GitHub workflow "Apply migrations to production" with
--   only=0563_bills_from_contract_start, the dry run first, after the change is merged.
set local search_path = pos;
set local lock_timeout = '5s';
set local app.via = 'data fix 0563';

create temp table b0563 on commit drop as
select e.id, e.unit_id, u.owner_id, e.deduct_month as was, x.goes_to
from expenses e join units u on u.id = e.unit_id
cross join lateral (select min(left(c.starts_on, 7)) as goes_to from owner_contracts c
  where c.unit_id = e.unit_id and left(c.starts_on, 7) > e.deduct_month) x
where e.category in ('electricity', 'water', 'internet', 'sewerage') and e.deduct_month >= '2026-11'
  and x.goes_to is not null
  and not exists (select 1 from owner_contracts c where c.unit_id = e.unit_id and left(c.starts_on, 7) <= e.deduct_month
    and (c.ends_on is null or left(c.ends_on, 7) >= e.deduct_month));

create temp table l0563 on commit drop as
select a.id, a.unit_id, a.owner_id, a.state, a.statement_id, a.occurred_on, b.was, b.goes_to
from owner_adjustments a join b0563 b on b.id = a.expense_id;

do $$
declare
  n int;
  n_bills int;
  n_units int;
  n_lines int;
begin
  select count(*), count(distinct unit_id) into n_bills, n_units from b0563;
  select count(*) into n_lines from l0563;
  if n_bills = 0 then
    raise notice '0563: no bill to move (an empty database, or already done)';
    return;
  end if;

  select count(*) into n from b0563 b
  where exists (select 1 from statement_lines l join owner_statements s on s.id = l.statement_id
      where l.expense_id = b.id and s.state in ('finalised', 'sent', 'paid'))
    or exists (select 1 from owner_report_locks k where k.unit_id = b.unit_id and k.stage = 'utilities' and k.month in (b.was, b.goes_to))
    or exists (select 1 from owner_statements s where s.owner_id = b.owner_id and s.period_start = b.goes_to || '-01'
      and s.state in ('finalised', 'sent', 'paid'));
  if n > 0 then
    raise exception '0563: % of the % bills are on a final statement, locked, or would go to a closed month', n, n_bills;
  end if;

  select count(*) into n from l0563 l
  where l.state <> 'open' or l.occurred_on <> l.was || '-01'
    or exists (select 1 from owner_statements s where s.id = l.statement_id and s.state in ('finalised', 'sent', 'paid'))
    or exists (select 1 from owner_report_locks k where k.unit_id = l.unit_id and k.stage = 'o2' and k.month in (l.was, l.goes_to))
    or exists (select 1 from owner_statements s where s.owner_id = l.owner_id and s.period_start = l.goes_to || '-01'
      and s.state in ('finalised', 'sent', 'paid'));
  if n > 0 then
    raise exception '0563: % of the % owner lines are not open and dated as checked, or would go to a closed month', n, n_lines;
  end if;

  update expenses e set deduct_month = b.goes_to, rolled = true from b0563 b where e.id = b.id;
  update owner_adjustments a set occurred_on = l.goes_to || '-01',
    updated_at = to_char(clock_timestamp() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
  from l0563 l where a.id = l.id;

  -- The expenses trigger leaves them there: no month they go to is locked.
  select count(*) into n from b0563 b join expenses e on e.id = b.id where e.deduct_month <> b.goes_to or not e.rolled;
  if n > 0 then
    raise exception '0563: % of the % bills are not in the month their contract starts after the update', n, n_bills;
  end if;

  raise notice '0563: % bills of % units and % owner lines go to the month the contract starts', n_bills, n_units, n_lines;
end
$$;
