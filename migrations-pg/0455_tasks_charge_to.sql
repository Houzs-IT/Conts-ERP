-- 0455_tasks_charge_to: who pays for a clean, kept on the cleaning job (chew, 8 Dec 2026, "可以" to "Paid by: Owner /
-- The Conts" on the cleaning job, changeable after it is done too; "我要有记录，只是不算owner").
--
--   tasks.charge_to   'owner' or 'the_conts'; empty = the owner, as for every clean so far. chargeClean
--                     (functions/_lib/cleaning.ts) charges a finished clean to whoever it names. A clean The Conts pays
--                     keeps its charge as the record on the unit's costs ("paid by The Conts"): it never reaches the
--                     owner statement, and the unit's Costs card does not offer to charge it again, as data fix 0450i did
--                     by hand for A-39-01's clean of 16 Nov 2026.
-- Changed in the clean's panel on Cleaning (PATCH /api/housekeeping/tasks/:id { chargeTo }). A clean already charged
-- changes its charge with it, under the rules of any change to a cost (PATCH /api/expenses/:id): refused once its owner
-- statement is final; a month whose Cleaning is locked keeps its figure and the difference goes to the next open month.
--
-- APPLY: production through the GitHub workflow "Apply migrations to production" with only=0455, dry run first.
-- REVERSAL (revert the code first; it reads the column only once it is there):
--   alter table pos.tasks drop column charge_to;   -- the charges keep who pays them
--   select demo.sync();
-- GRANTS: none - a new column on an existing table keeps the table's grants.
set local search_path = pos;
set local lock_timeout = '5s';

alter table tasks add column if not exists charge_to text
  constraint tasks_charge_to_check check (charge_to is null or charge_to in ('owner', 'the_conts'));
-- Demo mode mirrors every pos column (0203): its views take the new one.
select demo.sync();
