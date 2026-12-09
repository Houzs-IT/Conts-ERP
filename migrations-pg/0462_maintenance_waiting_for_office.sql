-- 0462_maintenance_waiting_for_office: a maintenance job that waits for the office before anyone works on it. Step 3 of
-- chew's task flow (9 Dec 2026, "开始"): Maintenance > Waiting for office, with the count on the menu.
--
--   maintenance_issues.office_reason   why the office has to look at it first; empty = not waiting.
--     damage_report    damage reported from a clean (the Cleaning page or the cleaner's phone): the office decides
--                      whether it becomes a job (chew: "report damage就会打来个office 去看要不要add task")
--     need_outsource   a technician's check found work for a contractor (the phone's Need outsource, a later step)
--     hand_over        a problem a technician found and handed to the office (a later step)
-- Such a job is never offered to the technicians to pick up and is not under Open. It leaves the list when the office
-- makes it a job from the job list or names who does it (the column is emptied), or closes it with no job (the job is
-- finished and keeps the reason, which marks it "No job needed").
-- Every job before this step is empty: none waited (9 Dec 2026: no damage report from a clean in production).
--
-- APPLY: production through the GitHub workflow "Apply migrations to production", dry run first, then
--   only=0462_maintenance_waiting_for_office.
-- REVERSAL (revert the code first; it reads the column only once it is there). The demo views read every column, so
-- they are dropped first and rebuilt last:
--   select demo.drop_views();
--   drop index if exists pos.maintenance_issues_office_idx;
--   alter table pos.maintenance_issues drop column office_reason;
--   select demo.sync();
-- GRANTS: none - a new column on an existing table keeps the table's grants.
set local search_path = pos;
set local lock_timeout = '5s';
alter table maintenance_issues add column if not exists office_reason text
  check (office_reason in ('damage_report', 'need_outsource', 'hand_over'));
-- The list and the menu count read the few waiting jobs, not the whole table.
create index if not exists maintenance_issues_office_idx on maintenance_issues (reported_at) where office_reason is not null;
-- Demo mode mirrors every pos column (0203): its views take the new one.
select demo.sync();
