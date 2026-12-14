-- 0469_punch_site_active: properties.punch_site_active, whether a building is a punch site. Off = a phone punch never
-- reads as at it or near it on Attendance. Every building starts on, so nothing changes until someone turns one off on
-- Employees > Hours > Punch Sites.
--
-- APPLY: production through the GitHub workflow "Apply migrations to production", dry run first, then
--   only=0469_punch_site_active.
-- REVERSAL (revert the code first; it reads the column only once it is there):
--   select demo.drop_views();
--   alter table pos.properties drop column punch_site_active;
--   select demo.sync();
-- GRANTS: none - a new column on an existing table keeps the table's grants.
set local search_path = pos;
set local lock_timeout = '5s';
alter table properties add column if not exists punch_site_active boolean not null default true;
select demo.sync();
