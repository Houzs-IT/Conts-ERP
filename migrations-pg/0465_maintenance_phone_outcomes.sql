-- 0465_maintenance_phone_outcomes: what a technician's phone records when a job ends or a problem is reported. Step 5
-- of chew's task flow (10 Dec 2026, "继续"): Done / Need outsource, and Report a problem as "I'll do it" or "Hand to
-- the office".
--
--   maintenance_issues.from_issue_id         the job the technician was checking when he sent this one to the office
--                                            (Need outsource: one new job per kind of repair, each waiting for the
--                                            office with office_reason need_outsource). Empty for every other job.
--   maintenance_issues.helper_technician_id  the second technician on a "Big item + helper" job, named by the
--                                            technician when he finishes it: the job's pay is split equally (chew, 9 Dec
--                                            2026 "两人平分"; the pay report reads it).
--   maintenance_issues.handed_over_by        the technician who handed this problem to the office from the phone (Hand
--                                            to the office). His checking pays one Check per unit per day (chew, 9 Dec
--                                            2026 "每单位每天一次"; the pay report reads it). Kept when the office makes the
--                                            report a job, which empties office_reason.
-- Every job before this step is empty in all three.
--
-- APPLY: production through the GitHub workflow "Apply migrations to production", dry run first, then
--   only=0465_maintenance_phone_outcomes.
-- REVERSAL (revert the code first; it reads the columns only once they are there). The demo views read every column, so
-- they are dropped first and rebuilt last:
--   select demo.drop_views();
--   drop index if exists pos.maintenance_issues_from_idx;
--   drop index if exists pos.maintenance_issues_handed_over_idx;
--   alter table pos.maintenance_issues drop column from_issue_id, drop column helper_technician_id, drop column handed_over_by;
--   select demo.sync();
-- GRANTS: none - new columns on an existing table keep the table's grants.
set local search_path = pos;
set local lock_timeout = '5s';
alter table maintenance_issues add column if not exists from_issue_id text references maintenance_issues(id) on delete set null;
alter table maintenance_issues add column if not exists helper_technician_id text references technicians(id) on delete set null;
alter table maintenance_issues add column if not exists handed_over_by text references users(id) on delete set null;
-- A job lists the jobs its check sent to the office; the pay report reads the few hand-overs, not the whole table.
create index if not exists maintenance_issues_from_idx on maintenance_issues (from_issue_id) where from_issue_id is not null;
create index if not exists maintenance_issues_handed_over_idx on maintenance_issues (handed_over_by, reported_at) where handed_over_by is not null;
-- Demo mode mirrors every pos column (0203): its views take the new ones.
select demo.sync();
