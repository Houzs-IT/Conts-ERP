-- 0468_one_cleaning_charge_per_job: a finished clean is charged to its unit once. chargeClean (functions/_lib/cleaning.ts)
-- looks for the job's charge and then inserts one; Finish, "Charge N cleaning jobs" and the overdue bulk close can run it
-- for the same job at once, and both inserts landed (R&D report 4 Dec 2026, #3). 0427's expenses_task_idx is not unique.
-- chargeClean now answers "already charged" when this index refuses the second insert.
--
-- Cleaning only: other categories may still carry a job (task_id), and a charge with no job is untouched.
-- Fails (and changes nothing) if a job already has two cleaning charges; list them first:
--   select task_id, count(*) from pos.expenses where task_id is not null and category = 'cleaning' group by 1 having count(*) > 1;
--
-- REVERSAL: drop index if exists pos.expenses_one_cleaning_per_task;
-- APPLY: production through the GitHub workflow "Apply migrations to production" with only=0468, dry run first.
set local search_path = pos, public, extensions;
set local lock_timeout = '5s';

create unique index if not exists expenses_one_cleaning_per_task on pos.expenses (task_id)
  where task_id is not null and category = 'cleaning';
