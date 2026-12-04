-- APPLIED to production on 3 Dec 2026 as migration 0430 (migrate-production.yml, --only=0430). Kept here, not in
-- migrations-pg: a one-off fix of a production row; public.pos_migrations keeps its row. Checked after: 08-07's
-- 19 Nov deep clean (task 3a1a5712) has one owner charge, clean-0430-3a1a5712-e31a-465a-b5af-8a573932ae81: Deep clean
-- RM 138.00 dated 19 Nov 2026, deduct_month 2026-11, owner pays, not record-only, not rolled. 08-07 now has 12
-- cleaning charges in November, RM 1,076.00. Its 17 Nov job keeps its own RM 138.00 charge.

-- REVERSAL: delete from pos.expenses where id = 'clean-0430-3a1a5712-e31a-465a-b5af-8a573932ae81';
--
-- 0430_0807_nov_19_deep_clean_charge: charge the owner of 08-07 for the deep clean of 19 November 2026, never charged.
-- chew, 3 Dec 2026: "要收".
--
-- 08-07 had guests back to back: HMYK5RMNK4 left on 17 Nov, HMXNEZDD9A stayed 17-19 Nov (Airbnb, paid, not
-- cancelled) and HMR8ZZEQQY came on 19 Nov. Each check-out has its own cleaning job. The cleaner finished both deep
-- cleans in the app on 19 Nov, each with its own after photos: the 17 Nov job at 13:09 (two days late) and the 19 Nov
-- job at 13:15. Each pays the cleaner RM 138.00. The 17 Nov job charged the owner (Deep clean RM 138.00, dated 19 Nov,
-- the day it was finished). The 19 Nov job (3a1a5712-...) charged nothing: until 24 Nov 2026 (#1225) chargeClean
-- skipped a second clean on a day the unit already had a cleaning charge. It now charges a second job the same day.
--
-- The unit's Costs card offers "Charge 2 cleaning jobs" for November, but the other one is the clean of 29 Oct, closed
-- on 2 Nov at go-live, which the October owner workbook already charged (Basic clean RM 80.00 on 29 Oct). So the card's
-- button is not used: only this job is charged, as chargeClean charges a finished clean (functions/_lib/cleaning.ts):
-- category cleaning, "Deep clean", the job's own price RM 138.00, dated 19 Nov (the day it was finished), charged to the
-- owner, linked to its job, deducted in November 2026. Id clean-0430-<task id>.
--
-- Pre-checks, as on 3 Dec 2026: the job is a finished deep clean of 08-07, of 19 Nov, finished 19 Nov, at RM 138.00,
-- with no charge; the unit's only other cleaning charge on 19 Nov is the 17 Nov job's (no imported one); November is
-- neither locked (any stage) for the unit nor final for its owner. One that changed stops it. On an empty database (the
-- job is not there) nothing changes, and run again it changes nothing.
-- After: the job carries one owner charge of RM 138.00, deducted in November, not rolled.
--
-- APPLY: production through the GitHub workflow "Apply migrations to production" with only=0430, dry run first.
set local search_path = pos;
set local lock_timeout = '5s';

do $$
declare
  v_job constant text := '3a1a5712-e31a-465a-b5af-8a573932ae81';
  v_unit constant text := 'hp-unit-691bdb2049108e03a4e4e725';
  v_other_job constant text := '3f8efb0f-ac1a-4867-b019-e18af6165edc';
  v_id constant text := 'clean-0430-3a1a5712-e31a-465a-b5af-8a573932ae81';
  bad text;
  stamp text := to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
begin
  if not exists (select 1 from tasks where id = v_job) then
    raise notice '0430: the cleaning job is not here (an empty database): nothing to do';
    return;
  end if;
  if exists (select 1 from expenses e where e.id = v_id and e.task_id = v_job and e.amount = 13800 and e.charge_to = 'owner'
               and not e.record_only and e.deduct_month = '2026-11' and not e.rolled)
     and (select count(*) from expenses e where e.task_id = v_job) = 1 then
    raise notice '0430: already charged by this fix: nothing to do';
    return;
  end if;

  -- The job as checked on 3 Dec 2026: a finished deep clean of 08-07, of 19 Nov, finished 19 Nov, at RM 138.00.
  select 'state ' || t.state || ', kind ' || t.kind || ', unit ' || coalesce(nullif(u.unit_code, ''), u.unit_number, '-')
         || ', price ' || coalesce(t.amount::text, '-') || ', scheduled ' || coalesce(t.scheduled_for, t.due_at, t.created_at, '-')
         || ', finished ' || coalesce(t.completed_at, '-')
    into bad
    from tasks t left join units u on u.id = t.unit_id
   where t.id = v_job
     and (t.state <> 'resolved' or t.kind <> 'deep_clean' or t.unit_id is distinct from v_unit
          or coalesce(nullif(u.unit_code, ''), u.unit_number) is distinct from '08-07'
          or t.amount is distinct from 13800
          or to_char((coalesce(t.scheduled_for, t.due_at, t.created_at))::timestamptz at time zone 'Asia/Kuala_Lumpur', 'YYYY-MM-DD') <> '2026-11-19'
          or t.completed_at is null
          or to_char(t.completed_at::timestamptz at time zone 'Asia/Kuala_Lumpur', 'YYYY-MM-DD') <> '2026-11-19');
  if bad is not null then raise exception '0430: the cleaning job is not as checked on 3 Dec 2026: %', bad; end if;

  -- Not charged: nothing on the job, ours not there, and no other cleaning charge on 08-07 on 19 Nov but the 17 Nov job's.
  select string_agg(e.id, ', ') into bad from expenses e where e.task_id = v_job;
  if bad is not null then raise exception '0430: the job is already charged: %', bad; end if;
  select string_agg(e.id, ', ') into bad from expenses e where e.id = v_id;
  if bad is not null then raise exception '0430: % is already there, not as planned', bad; end if;
  select string_agg(e.id || ' (' || coalesce(e.description, '-') || ', ' || e.amount || ')', ', ') into bad
    from expenses e
   where e.unit_id = v_unit and e.category = 'cleaning' and e.incurred_on = '2026-11-19' and e.task_id is distinct from v_other_job;
  if bad is not null then raise exception '0430: 08-07 has another cleaning charge on 19 Nov: %', bad; end if;

  -- November still open: no lock of any stage for the unit, no final statement for its owner.
  select string_agg(l.stage, ', ') into bad from owner_report_locks l where l.unit_id = v_unit and l.month = '2026-11';
  if bad is not null then raise exception '0430: November is locked for 08-07 (%)', bad; end if;
  select string_agg(s.state, ', ') into bad
    from units u join owner_statements s on s.owner_id = u.owner_id and s.period_start = '2026-11-01' and s.state in ('finalised', 'sent', 'paid')
   where u.id = v_unit;
  if bad is not null then raise exception '0430: November is final for the owner of 08-07 (%)', bad; end if;

  insert into expenses (id, unit_id, task_id, category, description, amount, currency, incurred_on, deduct_month, rolled,
                        record_only, charge_to, owner_paid, reference, created_at)
  values (v_id, v_unit, v_job, 'cleaning', 'Deep clean', 13800, 'MYR', '2026-11-19', '2026-11', false,
          false, 'owner', false, null, stamp);

  -- After: one owner charge of RM 138.00 on the job, deducted in November, not rolled.
  if (select count(*) from expenses e where e.task_id = v_job) <> 1
     or not exists (select 1 from expenses e where e.id = v_id and e.amount = 13800 and e.charge_to = 'owner' and not e.record_only
                      and e.deduct_month = '2026-11' and not e.rolled) then
    raise exception '0430: not charged as planned';
  end if;
end $$;
