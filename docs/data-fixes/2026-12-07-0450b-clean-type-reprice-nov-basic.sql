-- APPLIED to production on 7 Dec 2026 (18:58 Malaysian time) as migration 0450b (migrate-production.yml, --only=0450b,
-- the dry run first), after #1595 was merged. Kept here, not in migrations-pg: a one-off change of production rows;
-- public.pos_migrations keeps its row. That run then stopped at 0451 ("edited after it ran"), not part of this fix.
-- It priced both cleans as Basic cleans: B1-18-11's of 25 Nov 2026 and 08-07's of 19 Nov 2026. Checked after (read
-- only): each job is RM 80.00 to the owner and RM 70.00 to the cleaner, item svc-clean-standard; each charge is
-- "Basic clean" RM 80.00, still deducted in November 2026; each job and charge has its history line ("Data fix 0450b").
-- November was provisional for both owners and neither unit's November Cleaning was locked, so no late update.
--
-- 0450b_clean_type_reprice_nov_basic: two November cleans the office set back from Deep clean to Basic clean after they
-- were charged, priced as Basic cleans. chew, 7 Dec 2026: "上一次说到的改cleaning 的task，重dc变bs，从bs变dc，价钱也要跟着更新".
--
-- Until this change a clean's type could change without its price: the charge to the unit, the cleaner's pay and the
-- price-list item stayed as the old type. A type change now re-prices the clean (functions/_lib/cleaning.ts
-- priceForKind). These two were set back before that:
--   B1-18-11, clean of 25 Nov 2026 (job 0522bc75-d624-42e5-9c5f-c0b509d0c938): Rijwan switched it to Deep in the field
--     app before finishing it, so it was charged "Deep clean" RM 138.00 and paid RM 138.00. YUAN MIN set it back to
--     Basic on 4 Dec 2026. Its charge: a88fde48-0d2c-4733-832d-651ad371a7e1.
--   08-07, clean of 19 Nov 2026 (job 3a1a5712-e31a-465a-b5af-8a573932ae81): Abir switched it to Deep in the field app; it
--     was charged "Deep clean" RM 138.00 by 0430 on 3 Dec 2026 and paid RM 138.00. YUAN MIN set it back to Basic on
--     7 Dec 2026. Its charge: clean-0430-3a1a5712-e31a-465a-b5af-8a573932ae81.
-- Each becomes what the app now makes of that type change: a Basic clean at the price list of its own day (two beds:
-- owner RM 80.00, cleaner RM 70.00, item svc-clean-standard), the same as each unit's other November Basic cleans:
--   the job:    amount 13800 -> 8000, cleaner_pay 13800 -> 7000, service_item_id svc-clean-deep -> svc-clean-standard;
--   its charge: "Deep clean" RM 138.00 -> "Basic clean" RM 80.00, still deducted in November 2026.
-- So each unit's November cleaning charges go down RM 58.00, and Rijwan's and Abir's November pay RM 68.00 each.
-- A history line on each job and each charge, as the app writes them.
--
-- Numbered 0450b, not 0453: every migrate run stops at 0451 (edited after it ran), and a file sorted before it still
-- applies, as 0450a did; the run then ends red at 0451.
--
-- Pre-checks: each job is a finished clean of its unit and day, typed Basic (turnover) and priced as Deep (13800 /
-- 13800, svc-clean-deep), with one cleaning charge, "Deep clean" RM 138.00, deducted in November 2026, and November is
-- not final for its owner. A job typed Deep again, or priced as Basic already, is left alone with a notice: it no longer
-- needs this. Anything else stops it with nothing changed. A November whose Cleaning is locked for the unit keeps its
-- locked figure and the late update takes the difference to the next open month, as in the app. On an empty database
-- (the jobs are not there) nothing changes, and run again it changes nothing.
--
-- REVERSAL:
--   update pos.tasks set amount = 13800, cleaner_pay = 13800, service_item_id = 'svc-clean-deep'
--    where id in ('0522bc75-d624-42e5-9c5f-c0b509d0c938', '3a1a5712-e31a-465a-b5af-8a573932ae81');
--   update pos.expenses set amount = 13800, description = 'Deep clean'
--    where id in ('a88fde48-0d2c-4733-832d-651ad371a7e1', 'clean-0430-3a1a5712-e31a-465a-b5af-8a573932ae81');
--
-- APPLY: production through the GitHub workflow "Apply migrations to production" with only=0450b, dry run first.
set local search_path = pos;
set local lock_timeout = '5s';

do $$
declare
  fix record;
  t record;
  c record;
  bad text;
  n_done int := 0;
  stamp text := to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
begin
  for fix in
    select * from (values
      ('0522bc75-d624-42e5-9c5f-c0b509d0c938', 'B1-18-11', '2026-11-25', 'a88fde48-0d2c-4733-832d-651ad371a7e1'),
      ('3a1a5712-e31a-465a-b5af-8a573932ae81', '08-07', '2026-11-19', 'clean-0430-3a1a5712-e31a-465a-b5af-8a573932ae81')
    ) as v(job, unit_code, day, charge)
  loop
    select x.id, x.kind, x.state, x.amount, x.cleaner_pay, x.service_item_id, x.unit_id, u.owner_id,
           coalesce(nullif(u.unit_code, ''), u.unit_number) as code,
           to_char((coalesce(x.scheduled_for, x.due_at, x.created_at))::timestamptz at time zone 'Asia/Kuala_Lumpur', 'YYYY-MM-DD') as day
      into t
      from tasks x left join units u on u.id = x.unit_id
     where x.id = fix.job
       for update of x;
    if not found then
      raise notice '0450b: % clean of % is not here (an empty database): nothing to do', fix.unit_code, fix.day;
      continue;
    end if;
    if t.kind = 'deep_clean' then
      raise notice '0450b: % clean of % is typed Deep clean again: left as it is', fix.unit_code, fix.day;
      continue;
    end if;
    if t.kind = 'turnover' and t.amount = 8000 and t.cleaner_pay = 7000 and t.service_item_id = 'svc-clean-standard'
       and exists (select 1 from expenses e where e.id = fix.charge and e.amount = 8000 and e.description = 'Basic clean') then
      raise notice '0450b: % clean of % is priced as a Basic clean already: nothing to do', fix.unit_code, fix.day;
      continue;
    end if;

    -- The job as checked on 7 Dec 2026: a finished clean of its unit and day, typed Basic, priced as Deep.
    if t.state <> 'resolved' or t.kind <> 'turnover' or t.code is distinct from fix.unit_code or t.day <> fix.day
       or t.amount is distinct from 13800 or t.cleaner_pay is distinct from 13800 or t.service_item_id is distinct from 'svc-clean-deep' then
      raise exception '0450b: % clean of % is not as checked on 7 Dec 2026: state %, kind %, unit %, day %, amount %, pay %, item %',
        fix.unit_code, fix.day, t.state, t.kind, t.code, t.day, t.amount, t.cleaner_pay, t.service_item_id;
    end if;
    -- Its one cleaning charge: "Deep clean" RM 138.00, deducted in November 2026.
    select string_agg(e.id, ', ') into bad from expenses e where e.task_id = fix.job and e.id <> fix.charge;
    if bad is not null then raise exception '0450b: % clean of % has another charge: %', fix.unit_code, fix.day, bad; end if;
    select e.* into c from expenses e where e.id = fix.charge and e.task_id = fix.job for update;
    if not found or c.category <> 'cleaning' or c.amount <> 13800 or c.description is distinct from 'Deep clean'
       or c.deduct_month <> '2026-11' or c.charge_to <> 'owner' then
      raise exception '0450b: the charge of % clean of % is not as checked on 7 Dec 2026', fix.unit_code, fix.day;
    end if;
    -- November not final for the owner.
    select string_agg(s.state, ', ') into bad from owner_statements s
     where s.owner_id = t.owner_id and s.state in ('finalised', 'sent', 'paid') and '2026-11-01' >= s.period_start and '2026-11-01' <= s.period_end;
    if bad is not null then raise exception '0450b: November is final for the owner of % (%)', fix.unit_code, bad; end if;
    if exists (select 1 from owner_report_locks l where l.unit_id = t.unit_id and l.month = '2026-11' and l.stage = 'cleaning') then
      raise notice '0450b: November Cleaning is locked for %: November keeps RM 138.00 and the late update takes the difference to the next open month', fix.unit_code;
    end if;

    update tasks set amount = 8000, cleaner_pay = 7000, service_item_id = 'svc-clean-standard', updated_at = stamp where id = fix.job;
    update expenses set amount = 8000, description = 'Basic clean' where id = fix.charge;
    insert into audit_log (actor_id, actor_label, action, entity_table, entity_id, before_state, after_state, source, occurred_at) values
      (null, 'Data fix 0450b', 'task.edit', 'tasks', fix.job,
       jsonb_build_object('amount', 13800, 'cleanerPay', 13800)::text,
       jsonb_build_object('amount', 8000, 'cleanerPay', 7000, 'reason', 'priced as its type, Basic clean')::text, 'system', stamp),
      (null, 'Data fix 0450b', 'expense.update', 'expenses', fix.charge,
       jsonb_build_object('amount', 13800, 'description', 'Deep clean')::text,
       jsonb_build_object('amount', 8000, 'description', 'Basic clean', 'taskId', fix.job, 'reason', 'cleaning type changed')::text, 'system', stamp);
    n_done := n_done + 1;
    raise notice '0450b: % clean of %: charge RM 138.00 -> RM 80.00 (Basic clean), cleaner pay RM 138.00 -> RM 70.00', fix.unit_code, fix.day;
  end loop;
  raise notice '0450b: % clean(s) priced as Basic', n_done;
end $$;
