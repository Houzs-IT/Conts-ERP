-- REVERSAL: drop view public.conts_maintenance_jobs; then recreate it as in 0178:
--   create view public.conts_maintenance_jobs as select m.id, m.unit_id, m.title, m.assignee_user_id, m.state from pos.maintenance_issues m;
--   revoke all on public.conts_maintenance_jobs from public, anon, authenticated;
--   grant select on public.conts_maintenance_jobs to scm_engine, service_role;
--
-- Maintenance spend (chew, 4 Dec 2026): the engine's list of what staff spent on maintenance jobs shows, beside each
-- job's receipts, what the job charges the owner, and a receipt line handed in with no job can be put on one of the
-- unit's jobs there ("就放在到时让他们选job"). The engine reads jobs only through this view (0178), so it gains the
-- job's billing, as Property OS keeps it on the job (functions/api/maintenance/issues/[id]/complete.ts):
--   job_type        pass_key | urgent | normal: a pass key job (a card handover) is never a receipt's job;
--   reported_at     when the job was reported, to list a unit's jobs newest first;
--   ended_at        Repair finished; resolved_at: Done (state 'resolved'), when the charge is written;
--   quoted_amount   the quote; final_amount: the amount Done was pressed with;
--   charge_to       who pays: owner | the_conts | guest_deposit | warranty;
--   billing_date    the day the charge is dated on the owner's statement;
--   owner_charged   what the job put on the owner's statement (pos.expenses by maintenance_id, charge_to 'owner'), the
--                   figure Profit by job reads (functions/_lib/jobProfit.ts maintenanceMoney); null until Done.
-- The first five columns stay as they were, in their order (create or replace view only adds at the end). Money in sen.
-- Read only. pos.expenses is read by maintenance_id through expenses_maintenance_idx.
--
-- APPLY: production through the GitHub workflow "Apply migrations to production" with only=0437, dry run first.
set local search_path = pos, public, extensions;
set local lock_timeout = '5s';

create or replace view public.conts_maintenance_jobs as
  select m.id, m.unit_id, m.title, m.assignee_user_id, m.state,
         m.job_type, m.reported_at, m.ended_at, m.resolved_at, m.quoted_amount, m.final_amount, m.charge_to, m.billing_date,
         (select sum(e.amount) from pos.expenses e where e.maintenance_id = m.id and e.charge_to = 'owner')::bigint as owner_charged
    from pos.maintenance_issues m;

revoke all on public.conts_maintenance_jobs from public, anon, authenticated;
grant select on public.conts_maintenance_jobs to scm_engine, service_role;

notify pgrst, 'reload schema';
