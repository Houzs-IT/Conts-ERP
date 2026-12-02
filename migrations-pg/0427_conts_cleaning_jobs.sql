-- REVERSAL: drop view public.conts_cleaning_jobs; drop index if exists pos.expenses_task_idx;
--
-- Cleaning P&L (chew, 2 Dec 2026): a Finance report of what the cleans earned the company in a month and what the
-- Cleaning team cost. The report is the engine's (engine/backend/src/acc/cleaning-pnl.ts), as the other ledger reports
-- are, so it reads the finished cleans through this view, as it reads units and maintenance jobs (0178).
--
-- One row per finished clean (turnover, deep or light):
--   job_day        the clean's own day in Malaysia, the day it is priced on: COALESCE(scheduled_for, due_at,
--                  created_at), as functions/_lib/cleaningBilling.ts reads it. chew: "这个工作是 10 月的就会是 10 月的，
--                  11 月就是 11 月的" — a clean counts in its own month, not the month it was marked done;
--   amount         its price (owner's price, or the outside client's);
--   cleaner_pay    the cleaner's pay;
--   billed_sen     what an outside client's invoice bills it at (0393 / 0395);
--   owner_charged  what the owner was charged for it (pos.expenses, charge_to 'owner');
--   invoiced       the cleaner's or vendor's invoices against it (pos.expenses.invoice_task_id, 0127).
-- The same figures Profit by job reads (functions/_lib/jobProfit.ts cleaningMoney). Money in sen. Read only.
--
-- pos.expenses has no index on task_id; the view and chargeClean's "already charged?" look-up both read by it.
--
-- APPLY: production through the GitHub workflow "Apply migrations to production" with only=0427, dry run first.
set local search_path = pos, public, extensions;
set local lock_timeout = '5s';

create index if not exists expenses_task_idx on pos.expenses (task_id) where task_id is not null;

create or replace view public.conts_cleaning_jobs as
  select t.id, t.kind, t.unit_id,
         to_char((coalesce(t.scheduled_for, t.due_at, t.created_at))::timestamptz at time zone 'Asia/Kuala_Lumpur', 'YYYY-MM-DD') as job_day,
         t.amount, t.cleaner_pay, t.cleaning_billed_sen as billed_sen,
         (select sum(e.amount) from pos.expenses e where e.task_id = t.id and e.charge_to = 'owner')::bigint as owner_charged,
         (select sum(e.amount) from pos.expenses e where e.invoice_task_id = t.id)::bigint as invoiced
    from pos.tasks t
   where t.kind in ('turnover', 'deep_clean', 'light_clean') and t.state = 'resolved';

revoke all on public.conts_cleaning_jobs from public, anon, authenticated;
grant select on public.conts_cleaning_jobs to scm_engine, service_role;

notify pgrst, 'reload schema';
