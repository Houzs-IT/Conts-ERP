-- APPLIED to production on 8 Dec 2026 (21:54 Malaysian time) as migration 0453 (migrate-production.yml,
-- --only=0453, the dry run first), after #1627 was merged. Kept here, not in migrations-pg: a one-off change of
-- production rows; public.pos_migrations keeps its row. The run ended green ("Applied 1."). It said:
-- "0453: 16 Basic cleans of D-15-05 and D-45-12 (1 Nov to 6 Dec 2026) re-priced RM 110.00 -> RM 100.00: November
-- cleaning - RM 70.00 a unit, December - RM 10.00 a unit".
-- Checked after (read only): the 16 charges are RM 100.00 each, charged to the owner, each in its own month (for each
-- unit 7 in November 2026, RM 700.00, and 1 in December 2026, RM 100.00); their jobs' amounts are RM 100.00 and the
-- cleaners' pay is unchanged at RM 85.00. 16 history lines ("Data fix 0453", expense.update).
-- Live: the Unit report for November 2026 shows cleaning RM 700.00 for SKYLINE-D1505 (26 nights) and for
-- SKYLINE-D4512 (27 nights).
-- 0453_clean_price_d1505_d4512_rm100: the Basic cleans of SKYLINE D-15-05 and D-45-12 from 1 Nov 2026 were charged to
-- their owners at RM 110.00 each; they are RM 100.00. The owner workbook charged both units RM 100.00 a clean in
-- October 2026 (wb-cleanexp-skyline-d1505-* and the D-45-12 lines), but the unit price table still said RM 110.00, so
-- every clean finished since 1 Nov 2026 was charged RM 110.00. VINCE set both units to RM 100.00 on 8 Dec 2026 (the
-- "no date" save: from now on), which prices the cleans still to come and leaves the ones already charged.
-- chew, 8 Dec 2026: "主要是这两个，要用100 算".
--
-- This fix, for these 16 charges only (8 a unit: 7 in November 2026, 1 in December 2026), all "Basic clean" from a
-- finished turnover job, charged to the owner at RM 110.00:
--   - the charge (expenses.amount) becomes RM 100.00;
--   - its job's own amount (tasks.amount) becomes RM 100.00, so the job and its charge agree;
--   - the cleaner's pay (tasks.cleaner_pay, RM 85.00) is not touched.
--   D-15-05: 2, 5, 16, 20, 23, 27, 30 Nov and 6 Dec 2026   RM 880.00 -> RM 800.00 (RM 80.00 less)
--   D-45-12: 1, 3, 9, 19, 22, 25, 29 Nov and 6 Dec 2026    RM 880.00 -> RM 800.00 (RM 80.00 less)
-- A history line ("Data fix 0453", expense.update) on each charge. The deduction month does not change (the
-- expenses_deduct_month trigger leaves an amount-only change where it is).
-- The four 4-bedroom units VINCE also set to RM 100.00 that day (D-48-09, A-40-05, D-18-03, D-46-08) are not touched:
-- they were RM 110.00 in October 2026 too.
--
-- Pre-checks: each charge is as checked on 8 Dec 2026 (its unit, job, day, RM 110.00, charged to the owner, not record
-- only, deducted in its own month); each job is a finished turnover job of the unit with amount RM 110.00 and no
-- cleaning invoice; neither November nor December 2026 is final for either owner, and neither unit's Cleaning is locked
-- for those months (a lock stops it: unlock it first). Anything else stops it with nothing changed. On an empty
-- database (the charges are not there) nothing changes, and run again it changes nothing.
--
-- REVERSAL (the same 16 charges and their jobs):
--   update pos.expenses set amount = 11000 where id in (<the 16 ids below>) and amount = 10000;
--   update pos.tasks set amount = 11000 where id in (select task_id from pos.expenses where id in (<the 16 ids>)) and amount = 10000;
--
-- APPLY: production through the GitHub workflow "Apply migrations to production" with only=0453, dry run first.
set local search_path = pos;
set local lock_timeout = '5s';

do $$
declare
  c record;
  bad text;
  done_already int := 0;
  changed int := 0;
  stamp text := to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
  d1505 constant text := 'hp-unit-6a7d2d64027cceffd5aa445b';
  d4512 constant text := 'hp-unit-6a3b84b782213203fd1eb6fb';
  -- charge id, job id, unit, clean day
  wanted constant text[][] := array[
    ['clean-0428-ae0d7ed2-4105-41ec-be50-5f0c95ce7e3e', 'ae0d7ed2-4105-41ec-be50-5f0c95ce7e3e', d1505, '2026-11-02'],
    ['cb5b87e6-9037-45cf-8afe-3da8f9916f46', '952da7ae-bec1-45b1-b543-79d4b53212b1', d1505, '2026-11-05'],
    ['59d07c71-1008-4f0d-a896-888f02e7c4bd', 'f1d1bf80-fbe6-4554-8b69-d12f2c3ec157', d1505, '2026-11-16'],
    ['3dfc10e6-b767-439e-bb89-5220c769641c', '2186d81d-c0ad-4dc3-8735-f2f7dada4b38', d1505, '2026-11-20'],
    ['fafdd836-34d5-433c-b6cd-4e3e840743b4', '4cf5d517-2a71-49b8-a63a-de3a9c2a9b71', d1505, '2026-11-23'],
    ['f09bd168-e3f1-4a04-9e44-e3d4822d9637', '1f8ee234-2c15-467d-a455-a0701ee8a87b', d1505, '2026-11-27'],
    ['85765f5e-afa4-4dc9-b81d-e75fa0f225c6', '320463ae-e028-4311-b323-0123389d8549', d1505, '2026-11-30'],
    ['f6222454-eaee-420a-a913-eaabdd3062ca', 'e38516fc-1873-4ae1-9434-0bd210923318', d1505, '2026-12-06'],
    ['clean-0428-617befe4-ef92-4da8-8104-b01e40ad63a0', '617befe4-ef92-4da8-8104-b01e40ad63a0', d4512, '2026-11-01'],
    ['6de4f333-b89f-4c2b-ba57-f6d28f47f294', '1f7a96f7-b710-41a8-be22-88d4e2cbced2', d4512, '2026-11-03'],
    ['d0640f4f-c33d-4c4d-abfb-61f165c61c9f', '65a69da6-12bd-4354-a3e2-c1012ab169af', d4512, '2026-11-09'],
    ['5306304c-5b32-4934-8b73-7e2c9758b119', 'e1bb0f0d-5131-4714-9995-a7eabcd5af9d', d4512, '2026-11-19'],
    ['45e2cf1b-dbbe-4d75-8a7b-1c9333bf6c43', '8093515d-8d9f-42e3-b6c8-13600f0937ff', d4512, '2026-11-22'],
    ['47cb50b0-97dc-4c91-9938-30f62aa54a59', '5c490de8-b6d2-4110-8cbf-f877f5ee9b95', d4512, '2026-11-25'],
    ['fca3592b-4ab8-45d9-9cad-88d8518ab6f0', 'f301569e-d012-4537-9c5c-6216b49edce3', d4512, '2026-11-29'],
    ['bed98962-57ce-4b3e-8ab6-3277f3f4eb9a', '732af8e9-2476-4f16-b73d-0e87d5682be1', d4512, '2026-12-06']
  ];
  i int;
begin
  if not exists (select 1 from expenses e where e.id = wanted[1][1]) and not exists (select 1 from expenses e where e.id = wanted[16][1]) then
    raise notice '0453: the D-15-05 and D-45-12 cleaning charges are not here (an empty database): nothing to do';
    return;
  end if;

  -- Each charge and its job as checked on 8 Dec 2026 (already RM 100.00 counts as done).
  for i in 1 .. array_length(wanted, 1) loop
    select e.id, e.unit_id, e.task_id, e.category, e.amount, e.incurred_on::text as incurred_on, e.deduct_month, e.charge_to,
           coalesce(e.record_only, false) as record_only, t.state, t.kind, t.unit_id as task_unit, t.amount as task_amount,
           t.cleaning_invoice_id, t.cleaning_billed_sen
      into c
      from expenses e left join tasks t on t.id = e.task_id
     where e.id = wanted[i][1]
       for update of e;
    if not found then raise exception '0453: charge % (% %) is not here', wanted[i][1], wanted[i][3], wanted[i][4]; end if;
    if c.unit_id is distinct from wanted[i][3] or c.task_id is distinct from wanted[i][2] or left(c.incurred_on, 10) <> wanted[i][4]
       or c.category <> 'cleaning' or c.charge_to <> 'owner' or c.record_only or c.deduct_month <> left(wanted[i][4], 7)
       or c.state is distinct from 'resolved' or c.kind is distinct from 'turnover' or c.task_unit is distinct from wanted[i][3]
       or c.cleaning_invoice_id is not null or c.cleaning_billed_sen is not null then
      raise exception '0453: charge % (%) is not as checked on 8 Dec 2026: unit %, job %, day %, %, charged to %, record only %, month %, job % %',
        wanted[i][1], wanted[i][4], c.unit_id, c.task_id, c.incurred_on, c.category, c.charge_to, c.record_only, c.deduct_month, c.state, c.kind;
    end if;
    if c.amount = 10000 and c.task_amount = 10000 then
      done_already := done_already + 1;
    elsif c.amount <> 11000 or c.task_amount is distinct from 11000 then
      raise exception '0453: charge % (%) is RM % and its job RM %, not RM 110.00 as checked on 8 Dec 2026',
        wanted[i][1], wanted[i][4], c.amount / 100.0, c.task_amount / 100.0;
    end if;
  end loop;
  if done_already = array_length(wanted, 1) then
    raise notice '0453: the 16 cleans are RM 100.00 already: nothing to do';
    return;
  end if;

  -- November and December 2026 open for both owners and both units.
  select string_agg(s.period_start::text || ' ' || s.state, ', ') into bad from owner_statements s
   where s.owner_id in (select u.owner_id from units u where u.id in (d1505, d4512))
     and s.period_start in ('2026-11-01', '2026-12-01') and s.state in ('finalised', 'sent', 'paid');
  if bad is not null then raise exception '0453: a statement of D-15-05 or D-45-12 is final (%)', bad; end if;
  select string_agg(l.month || ' ' || l.unit_id, ', ') into bad from owner_report_locks l
   where l.unit_id in (d1505, d4512) and l.month in ('2026-11', '2026-12') and l.stage = 'cleaning';
  if bad is not null then raise exception '0453: Cleaning is locked (%): unlock it first', bad; end if;

  for i in 1 .. array_length(wanted, 1) loop
    update expenses set amount = 10000 where id = wanted[i][1] and amount = 11000;
    if found then
      changed := changed + 1;
      insert into audit_log (actor_id, actor_label, action, entity_table, entity_id, before_state, after_state, source, occurred_at) values
        (null, 'Data fix 0453', 'expense.update', 'expenses', wanted[i][1],
         jsonb_build_object('amount', 11000)::text,
         jsonb_build_object('amount', 10000, 'taskId', wanted[i][2],
           'reason', 'The unit''s Basic clean is RM 100.00 (owner workbook, October 2026), not RM 110.00.')::text, 'system', stamp);
    end if;
    update tasks set amount = 10000 where id = wanted[i][2] and amount = 11000;
  end loop;
  raise notice '0453: % Basic cleans of D-15-05 and D-45-12 (1 Nov to 6 Dec 2026) re-priced RM 110.00 -> RM 100.00: November cleaning - RM 70.00 a unit, December - RM 10.00 a unit', changed;
end $$;
