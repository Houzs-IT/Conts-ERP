-- 0461_maintenance_job_kind: a maintenance job keeps the kind of job it is on Maintenance > Job list (0459). Step 2 of
-- chew's task flow (9 Dec 2026, "开始"): the one "Add maintenance job" screen picks a kind (Duplicate key, Check item,
-- Small item ...), and the job remembers it, so the later steps can pay the technician and count the Maintenance
-- department's income by its prices.
--
--   maintenance_issues.task_type_id   the kind (maintenance_task_types.id). Empty for a repair added with the old form,
--                                     a damage report, a Pass key job (its job_type already says Pass key) and every
--                                     job added before this step.
-- A kind is retired, never deleted, so the link needs no ON DELETE.
-- Set when the office adds a job (POST /api/maintenance/issues { taskTypeId }). A kind sent straight to a contractor
-- (Pest control) is never offered to the technicians to pick up.
--
-- APPLY: production through the GitHub workflow "Apply migrations to production", dry run first, then
--   only=0461_maintenance_job_kind (the full name: 0459 was taken twice on 9 Dec 2026).
-- REVERSAL (revert the code first; it reads the column only once it is there):
--   drop index pos.maintenance_issues_task_type_idx;
--   alter table pos.maintenance_issues drop column task_type_id;
--   select demo.sync();
-- GRANTS: none - a new column on an existing table keeps the table's grants.
set local search_path = pos;
set local lock_timeout = '5s';
alter table maintenance_issues add column if not exists task_type_id text references maintenance_task_types(id);
-- The pay and income reports read the jobs of a kind.
create index if not exists maintenance_issues_task_type_idx on maintenance_issues (task_type_id) where task_type_id is not null;
-- Demo mode mirrors every pos column (0203): its views take the new one.
select demo.sync();
