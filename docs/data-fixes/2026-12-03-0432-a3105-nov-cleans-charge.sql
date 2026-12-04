-- APPLIED to production on 3 Dec 2026 as migration 0432 (migrate-production.yml, --only=0432). Kept here, not in
-- migrations-pg: a one-off fix of production rows; public.pos_migrations keeps its row. Checked after: A-31-05 has four
-- owner charges, Basic clean RM 80.00 each, dated 1, 10, 12 and 15 Nov 2026, deducted in November, not rolled, each
-- referenced by its stay's booking code; its November Cleaning on the Unit report is RM 320.00 (it was 0); its 1 Dec
-- clean keeps its own December charge. 0433 (4 Dec 2026) later gave the four cleans their jobs and linked each charge.
--
-- 0432_a3105_nov_cleans_charge: charge the owner of ASTRUM A-31-05 for the four cleans of November 2026, never charged.
-- chew, 3 Dec 2026: the cleans were done ("有做，要补收").
--
-- A-31-05 had four guests leave in November, and none of the four stays was in Property OS before its check-out:
--   HM349MPYW5  31 Oct - 1 Nov   added on 30 Nov by 0406 (HostPlatform never sent it)
--   HMXZXTKX9C   7 - 10 Nov      added on 2 Dec by 0423 (HostPlatform never sent it)
--   HMBF8ZEYCE  10 - 12 Nov      added on 2 Dec by 0423 (HostPlatform never sent it)
--   HMYPFQ4EQE  14 - 15 Nov      sent by HostPlatform's hourly sweep on 17 Nov, two days after its check-out
-- A turnover job is only made for a check-out from today on (ensureTurnovers, functions/_lib/cleaning.ts), so none of
-- the four got a cleaning job, nothing charged the owner, and the unit's November Cleaning is empty. The unit's first
-- job is its 1 Dec clean (Basic clean RM 80.00, charged in December).
--
-- Each clean is charged as chargeClean charges a finished Basic clean (functions/_lib/cleaning.ts): category cleaning,
-- "Basic clean", RM 80.00 (the price list's Standard clean for 2 bedrooms from 1 Nov 2026, the price of the unit's
-- 1 Dec clean), dated its check-out day, charged to the owner, deducted in November 2026. There is no job to link, as
-- with the owner workbook's charges; the reference is the stay's booking code. Ids clean-0432-<booking code>. A later
-- job on one of these days would not charge again: chargeClean skips a unit that has a cleaning charge with no job
-- that day.
--
-- Pre-checks, as found on 3 Dec 2026: the four stays are A-31-05's, Airbnb, checked out on those days; none has a
-- cleaning job and the unit has no cleaning job on those days; the unit has no cleaning charge for November; the price
-- list still gives RM 80.00 for November; November Cleaning is not locked for the unit (its Income and Utilities are,
-- which a cleaning charge does not touch) and the owner's November statement is not final. One that changed stops it.
-- On an empty database (the unit is not there) nothing changes, and run again it changes nothing.
-- After: four owner charges of RM 80.00 (RM 320.00), deducted in November, not rolled.
--
-- REVERSAL: delete from pos.expenses where id in ('clean-0432-HM349MPYW5', 'clean-0432-HMXZXTKX9C',
--   'clean-0432-HMBF8ZEYCE', 'clean-0432-HMYPFQ4EQE');
--
-- APPLY: production through the GitHub workflow "Apply migrations to production" with only=0432, dry run first.
set local search_path = pos;
set local lock_timeout = '5s';

create temp table a3105_nov_cleans (id text, stay_id text, code text, check_out text) on commit drop;
insert into a3105_nov_cleans values
  ('clean-0432-HM349MPYW5', 'manual-res-HM349MPYW5', 'HM349MPYW5', '2026-11-01'),
  ('clean-0432-HMXZXTKX9C', 'manual-res-HMXZXTKX9C', 'HMXZXTKX9C', '2026-11-10'),
  ('clean-0432-HMBF8ZEYCE', 'manual-res-HMBF8ZEYCE', 'HMBF8ZEYCE', '2026-11-12'),
  ('clean-0432-HMYPFQ4EQE', 'hp-res-NLHN0EI9J', 'HMYPFQ4EQE', '2026-11-15');

do $$
declare
  v_unit constant text := 'wb-unit-astrum-a3105';
  v_price constant integer := 8000;
  bad text;
  stamp text := to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
begin
  if not exists (select 1 from units where id = v_unit) then
    raise notice '0432: unit A-31-05 is not here (an empty database): nothing to do';
    return;
  end if;
  if (select count(*) from expenses e join a3105_nov_cleans f on f.id = e.id
       where e.unit_id = v_unit and e.category = 'cleaning' and e.task_id is null and e.amount = v_price
         and e.incurred_on = f.check_out and e.deduct_month = '2026-11' and not e.rolled and e.charge_to = 'owner'
         and not e.record_only and e.reference = f.code) = 4 then
    raise notice '0432: already charged by this fix: nothing to do';
    return;
  end if;
  select string_agg(e.id, ', ') into bad from expenses e join a3105_nov_cleans f on f.id = e.id;
  if bad is not null then raise exception '0432: % already there, not as planned', bad; end if;

  -- The unit, and its four stays as found on 3 Dec 2026.
  if not exists (select 1 from units u where u.id = v_unit and coalesce(nullif(u.unit_code, ''), u.unit_number) = 'A-31-05') then
    raise exception '0432: % is no longer A-31-05', v_unit;
  end if;
  select string_agg(f.code || coalesce(' (' || r.state || ', ' || r.channel || ', unit ' || r.unit_id || ', out ' || left(r.check_out::text, 10) || ')', ' (not there)'), ', ')
    into bad
    from a3105_nov_cleans f left join reservations r on r.id = f.stay_id
   where r.id is null or r.unit_id is distinct from v_unit or r.external_ref is distinct from f.code or r.state <> 'checked_out'
      or r.channel <> 'airbnb' or left(r.check_out::text, 10) <> f.check_out;
  if bad is not null then raise exception '0432: the stays are not as checked on 3 Dec 2026: %', bad; end if;

  -- Never cleaned in the system: no job for the stays, none on the unit on those days, no cleaning charge in November.
  select string_agg(t.id || ' (' || t.kind || ', ' || coalesce(t.reservation_id, 'no stay') || ')', ', ') into bad
    from tasks t
   where t.kind in ('turnover', 'deep_clean', 'light_clean')
     and (t.reservation_id in (select stay_id from a3105_nov_cleans)
          or (t.unit_id = v_unit
              and to_char((coalesce(t.scheduled_for, t.due_at, t.created_at))::timestamptz at time zone 'Asia/Kuala_Lumpur', 'YYYY-MM-DD')
                  in (select check_out from a3105_nov_cleans)));
  if bad is not null then raise exception '0432: a cleaning job is there now: %', bad; end if;
  select string_agg(e.id || ' (' || coalesce(e.description, '-') || ', ' || e.incurred_on || ', ' || e.amount || ')', ', ') into bad
    from expenses e
   where e.unit_id = v_unit and e.category in ('cleaning', 'housekeeping')
     and (left(e.incurred_on, 7) = '2026-11' or e.deduct_month = '2026-11');
  if bad is not null then raise exception '0432: A-31-05 has a cleaning charge for November now: %', bad; end if;

  -- The price: the price list's Standard clean for 2 bedrooms, RM 80.00 from 1 Nov 2026, unchanged in November.
  if to_regclass('service_item_prices') is not null then
    select string_agg(p.effective_from || ' RM ' || p.owner_price, ', ') into bad
      from service_item_prices p
     where p.item_id = 'svc-clean-standard' and p.layout = 'beds:2' and p.effective_from <= '2026-11-30'
       and (p.effective_from > '2026-11-01' or (p.effective_from = '2026-11-01' and p.owner_price is distinct from v_price));
    if bad is not null then raise exception '0432: the November price of a Standard clean (2 bedrooms) is not RM 80.00: %', bad; end if;
  end if;

  -- November still open for cleaning: no Cleaning lock for the unit, no final statement for its owner.
  if exists (select 1 from owner_report_locks l where l.unit_id = v_unit and l.month = '2026-11' and l.stage = 'cleaning') then
    raise exception '0432: November Cleaning is locked for A-31-05 (unlock it first)';
  end if;
  select string_agg(s.state, ', ') into bad
    from units u join owner_statements s on s.owner_id = u.owner_id and s.period_start = '2026-11-01' and s.state in ('finalised', 'sent', 'paid')
   where u.id = v_unit;
  if bad is not null then raise exception '0432: November is final for the owner of A-31-05 (%)', bad; end if;

  insert into expenses (id, unit_id, task_id, category, description, amount, currency, incurred_on, deduct_month, rolled,
                        record_only, charge_to, owner_paid, reference, created_at)
  select f.id, v_unit, null, 'cleaning', 'Basic clean', v_price, 'MYR', f.check_out, '2026-11', false,
         false, 'owner', false, f.code, stamp
    from a3105_nov_cleans f;

  -- After: four owner charges of RM 80.00, deducted in November, not rolled; nothing else for November.
  if (select count(*) from expenses e join a3105_nov_cleans f on f.id = e.id
       where e.amount = v_price and e.charge_to = 'owner' and not e.record_only and e.deduct_month = '2026-11' and not e.rolled) <> 4
     or (select coalesce(sum(e.amount), 0) from expenses e
          where e.unit_id = v_unit and e.category in ('cleaning', 'housekeeping') and e.deduct_month = '2026-11') <> 4 * v_price then
    raise exception '0432: not charged as planned';
  end if;
end $$;
