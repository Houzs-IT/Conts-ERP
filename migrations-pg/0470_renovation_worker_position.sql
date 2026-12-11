-- 0470_renovation_worker_position: Renovation field logins (role renovator) with no position take the department's
-- "Renovation worker" position, the one Give app access now sets. Data only.
--
-- APPLY: production through the GitHub workflow "Apply migrations to production", dry run first, then
--   only=0470_renovation_worker_position.
-- REVERSAL: update pos.users set position_id = null, position = null where role = 'renovator' and position = 'Renovation worker';
-- GRANTS: none.
set local search_path = pos;
set local lock_timeout = '5s';
update users u
   set position_id = p.id, position = p.name,
       updated_at = to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
  from positions p
 where u.role = 'renovator'
   and u.position_id is null
   and p.department_id = u.department_id
   and lower(trim(p.name)) = 'renovation worker';
