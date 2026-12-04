-- APPLIED to production on 4 Dec 2026 (00:23 Malaysian time) as migration 0433 (migrate-production.yml, --only=0433).
-- Kept here, not in migrations-pg: a one-off fix of production rows; public.pos_migrations keeps its row.
-- Checked after: A-31-05 has four finished turnovers, turnover-0433-*, on 1, 10, 12 and 15 Nov 2026, RM 80.00 to the
-- owner and RM 70.00 to the cleaner each, no cleaner named. Each of the four 0432 charges is linked to its job and is
-- still RM 80.00, deducted in November, not rolled; the unit's November owner cleaning is still RM 320.00.
-- public.conts_cleaning_jobs shows each job with its owner charge; Cleaning > Pay by unit shows A-31-05 with 4 Basic
-- cleaning jobs in November (725 in all); the unit's November Costs card lists no clean to charge.
--
-- 0433_a3105_nov_cleans_jobs: give ASTRUM A-31-05's four November 2026 cleans their cleaning jobs, done with no cleaner
-- named, so the cleaner's pay counts. chew, 3 Dec 2026: "还是要算，就当unassign to person".
--
-- 0432 charged the owner for the four cleans (Basic clean RM 80.00 each, dated each check-out, deducted in November) with
-- no job to link: none of the four stays was in Property OS before its check-out, so ensureTurnovers never made a job.
-- With no job, nothing holds the cleaner's pay (RM 70.00 a clean), so Cleaning P&L and Cleaning > Pay never see these
-- cleans. Who cleaned is not known, and chew does not need it: the jobs name no cleaner, like the jobs closed with no
-- cleaner on 22 Nov.
--
-- Each job is a finished turnover as the app makes one for a stay: kind turnover, "Turnover after check-out", the stay
-- as its reservation, the price list's Standard clean (svc-clean-standard), planned for 11:00 on its check-out day.
-- Price as the list gives it for 2 bedrooms from 1 Nov 2026: RM 80.00 to the owner (amount), RM 70.00 to the cleaner
-- (cleaner_pay), as on the unit's 1 Dec job. Marked done on its check-out day (the hour is not known; 11:00 is used),
-- no cleaner, no photo needed. Ids turnover-0433-<booking code>.
--   HM349MPYW5  manual-res-HM349MPYW5  check-out 1 Nov    -> charge clean-0432-HM349MPYW5
--   HMXZXTKX9C  manual-res-HMXZXTKX9C  check-out 10 Nov   -> charge clean-0432-HMXZXTKX9C
--   HMBF8ZEYCE  manual-res-HMBF8ZEYCE  check-out 12 Nov   -> charge clean-0432-HMBF8ZEYCE
--   HMYPFQ4EQE  hp-res-NLHN0EI9J       check-out 15 Nov   -> charge clean-0432-HMYPFQ4EQE
-- Each 0432 charge is then linked to its job (task_id), as chargeClean links a charge it makes, so the Cleaning P&L
-- counts the clean as charged to the owner. Only task_id changes: amount, dates and deduct_month stay. The
-- expenses_deduct_month trigger moves a cost only when its date, month, unit, payer or record_only changes, so a
-- Cleaning lock on the unit, if one comes first, moves nothing. The owner's November statement is not changed.
--
-- Pre-checks, as found on 3 Dec 2026:
--   - the four stays are A-31-05's, Airbnb, checked out on those days;
--   - none has a cleaning job, and the unit has no cleaning job on those days;
--   - the four 0432 charges are there as 0432 made them, with no job;
--   - the price list still gives RM 80.00 / RM 70.00 for November;
--   - the owner's November statement is not final.
-- One that changed stops it. On an empty database (the unit is not there) nothing changes, and run again it changes
-- nothing.
-- After: A-31-05 has four finished November turnovers, RM 80.00 / RM 70.00 each, no cleaner, each with its charge; its
-- November owner charges for cleaning are still RM 320.00, deducted in November, not rolled.
--
-- REVERSAL: update pos.expenses set task_id = null where id in ('clean-0432-HM349MPYW5', 'clean-0432-HMXZXTKX9C',
--   'clean-0432-HMBF8ZEYCE', 'clean-0432-HMYPFQ4EQE'); delete from pos.tasks where id in ('turnover-0433-HM349MPYW5',
--   'turnover-0433-HMXZXTKX9C', 'turnover-0433-HMBF8ZEYCE', 'turnover-0433-HMYPFQ4EQE');
--
-- APPLY: production through the GitHub workflow "Apply migrations to production" with only=0433, dry run first.
set local search_path = pos;
set local lock_timeout = '5s';

create temp table a3105_nov_jobs (task_id text, charge_id text, stay_id text, code text, check_out text) on commit drop;
insert into a3105_nov_jobs values
  ('turnover-0433-HM349MPYW5', 'clean-0432-HM349MPYW5', 'manual-res-HM349MPYW5', 'HM349MPYW5', '2026-11-01'),
  ('turnover-0433-HMXZXTKX9C', 'clean-0432-HMXZXTKX9C', 'manual-res-HMXZXTKX9C', 'HMXZXTKX9C', '2026-11-10'),
  ('turnover-0433-HMBF8ZEYCE', 'clean-0432-HMBF8ZEYCE', 'manual-res-HMBF8ZEYCE', 'HMBF8ZEYCE', '2026-11-12'),
  ('turnover-0433-HMYPFQ4EQE', 'clean-0432-HMYPFQ4EQE', 'hp-res-NLHN0EI9J', 'HMYPFQ4EQE', '2026-11-15');

do $$
declare
  v_unit constant text := 'wb-unit-astrum-a3105';
  v_price constant integer := 8000;
  v_pay constant integer := 7000;
  bad text;
  stamp text := to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
begin
  if not exists (select 1 from units where id = v_unit) then
    raise notice '0433: unit A-31-05 is not here (an empty database): nothing to do';
    return;
  end if;
  if (select count(*) from tasks t join a3105_nov_jobs f on f.task_id = t.id
        join expenses e on e.id = f.charge_id and e.task_id = t.id
       where t.unit_id = v_unit and t.state = 'resolved' and t.amount = v_price and t.cleaner_pay = v_pay) = 4 then
    raise notice '0433: already done by this fix: nothing to do';
    return;
  end if;
  select string_agg(t.id, ', ') into bad from tasks t join a3105_nov_jobs f on f.task_id = t.id;
  if bad is not null then raise exception '0433: % already there, not as planned', bad; end if;

  -- The unit, and its four stays as found on 3 Dec 2026.
  if not exists (select 1 from units u where u.id = v_unit and coalesce(nullif(u.unit_code, ''), u.unit_number) = 'A-31-05') then
    raise exception '0433: % is no longer A-31-05', v_unit;
  end if;
  select string_agg(f.code || coalesce(' (' || r.state || ', ' || r.channel || ', unit ' || r.unit_id || ', out ' || left(r.check_out::text, 10) || ')', ' (not there)'), ', ')
    into bad
    from a3105_nov_jobs f left join reservations r on r.id = f.stay_id
   where r.id is null or r.unit_id is distinct from v_unit or r.external_ref is distinct from f.code or r.state <> 'checked_out'
      or r.channel <> 'airbnb' or left(r.check_out::text, 10) <> f.check_out;
  if bad is not null then raise exception '0433: the stays are not as checked on 3 Dec 2026: %', bad; end if;

  -- Still no cleaning job for the stays, and none on the unit on those days.
  select string_agg(t.id || ' (' || t.kind || ', ' || coalesce(t.reservation_id, 'no stay') || ')', ', ') into bad
    from tasks t
   where t.kind in ('turnover', 'deep_clean', 'light_clean')
     and (t.reservation_id in (select stay_id from a3105_nov_jobs)
          or (t.unit_id = v_unit
              and to_char((coalesce(t.scheduled_for, t.due_at, t.created_at))::timestamptz at time zone 'Asia/Kuala_Lumpur', 'YYYY-MM-DD')
                  in (select check_out from a3105_nov_jobs)));
  if bad is not null then raise exception '0433: a cleaning job is there now: %', bad; end if;

  -- The four charges 0432 made, unchanged and with no job.
  select string_agg(f.charge_id || coalesce(' (' || e.amount || ', ' || e.incurred_on || ', ' || coalesce(e.deduct_month, '-') || ', task ' || coalesce(e.task_id, 'none') || ')', ' (not there)'), ', ')
    into bad
    from a3105_nov_jobs f left join expenses e on e.id = f.charge_id
   where e.id is null or e.unit_id is distinct from v_unit or e.category <> 'cleaning' or e.task_id is not null
      or e.amount <> v_price or e.incurred_on <> f.check_out or e.deduct_month is distinct from '2026-11' or e.rolled
      or e.charge_to <> 'owner' or e.record_only or e.reference is distinct from f.code;
  if bad is not null then raise exception '0433: the 0432 charges are not as 0432 made them: %', bad; end if;

  -- The price: the price list's Standard clean for 2 bedrooms in force on each check-out day, RM 80.00 / RM 70.00.
  if to_regclass('service_item_prices') is not null then
    select string_agg(f.code || ' ' || coalesce(p.effective_from || ' RM ' || coalesce(p.owner_price::text, '-') || ' / ' || coalesce(p.internal_cost::text, '-'), 'no price'), ', ')
      into bad
      from a3105_nov_jobs f
      left join lateral (select q.effective_from, q.owner_price, q.internal_cost from service_item_prices q
                          where q.item_id = 'svc-clean-standard' and q.layout = 'beds:2' and q.effective_from <= f.check_out
                          order by q.effective_from desc limit 1) p on true
     where p.owner_price is distinct from v_price or p.internal_cost is distinct from v_pay;
    if bad is not null then raise exception '0433: the price of a Standard clean (2 bedrooms) is not RM 80.00 / RM 70.00: %', bad; end if;
  end if;

  -- The owner's November statement is not final.
  select string_agg(s.state, ', ') into bad
    from units u join owner_statements s on s.owner_id = u.owner_id and s.period_start = '2026-11-01' and s.state in ('finalised', 'sent', 'paid')
   where u.id = v_unit;
  if bad is not null then raise exception '0433: November is final for the owner of A-31-05 (%)', bad; end if;

  insert into tasks (id, unit_id, reservation_id, kind, state, title, instructions, assignee_id, scheduled_for, due_at,
                     guest_left_at, completed_at, completed_by, requires_photo, created_at, updated_at, cleaner_id, amount,
                     cleaner_pay, service_item_id)
  select f.task_id, v_unit, f.stay_id, 'turnover', 'resolved', 'Turnover after check-out',
         'Recorded on 3 Dec 2026 (data fix 0433): the stay reached Property OS after its check-out, so no job was made then. The cleaner is not known.',
         null, f.check_out || 'T11:00:00+08:00', null,
         f.check_out || 'T11:00:00+08:00', f.check_out || 'T03:00:00.000Z', null, 0, stamp, stamp, null, v_price,
         v_pay, 'svc-clean-standard'
    from a3105_nov_jobs f;

  update expenses e set task_id = f.task_id from a3105_nov_jobs f where e.id = f.charge_id and e.task_id is null;

  -- After: four finished jobs with their charges; the charges still RM 320.00 in November, not rolled.
  if (select count(*) from tasks t join a3105_nov_jobs f on f.task_id = t.id
        join expenses e on e.id = f.charge_id and e.task_id = t.id
       where t.state = 'resolved' and t.amount = v_price and t.cleaner_pay = v_pay and t.cleaner_id is null and t.completed_at is not null
         and e.amount = v_price and e.deduct_month = '2026-11' and not e.rolled) <> 4
     or (select coalesce(sum(e.amount), 0) from expenses e
          where e.unit_id = v_unit and e.category in ('cleaning', 'housekeeping') and e.deduct_month = '2026-11'
            and e.charge_to = 'owner' and not e.record_only) <> 4 * v_price then
    raise exception '0433: not done as planned';
  end if;
end $$;
