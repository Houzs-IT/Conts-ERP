-- REVERSAL: a replaced view cannot lose a column, so drop it and make it again as 0427 left it:
--   drop view public.conts_cleaning_jobs;
--   then run 0427's create view, revoke and grant (the index 0427 made stays).
--
-- Cleaning's income from Rental (chew, 22 Dec 2026): what Rental pays the Cleaning team for each clean, at the clean's
-- internal cost, worked out from the records and never booked (engine/backend/src/acc/cleaning-charge.ts). A clean after
-- an owner's own stay is not one of them: the owner pays for it (chew, 22 Dec 2026), so the engine has to tell it apart.
-- The view gets one column more, at its end:
--   stay_channel   the channel of the stay the clean follows (pos.reservations.channel: owner_stay for an owner's own
--                  stay, airbnb, booking_com, direct …), or null for a clean that follows no stay.
-- The other columns are as 0427 made them. Read only: no row changes.
--
-- APPLY: production through the GitHub workflow "Apply migrations to production" with only=0523, dry run first.
set local search_path = pos, public, extensions;
set local lock_timeout = '5s';

create or replace view public.conts_cleaning_jobs as
  select t.id, t.kind, t.unit_id,
         to_char((coalesce(t.scheduled_for, t.due_at, t.created_at))::timestamptz at time zone 'Asia/Kuala_Lumpur', 'YYYY-MM-DD') as job_day,
         t.amount, t.cleaner_pay, t.cleaning_billed_sen as billed_sen,
         (select sum(e.amount) from pos.expenses e where e.task_id = t.id and e.charge_to = 'owner')::bigint as owner_charged,
         (select sum(e.amount) from pos.expenses e where e.invoice_task_id = t.id)::bigint as invoiced,
         (select r.channel from pos.reservations r where r.id = t.reservation_id) as stay_channel
    from pos.tasks t
   where t.kind in ('turnover', 'deep_clean', 'light_clean') and t.state = 'resolved';

revoke all on public.conts_cleaning_jobs from public, anon, authenticated;
grant select on public.conts_cleaning_jobs to scm_engine, service_role;

notify pgrst, 'reload schema';
