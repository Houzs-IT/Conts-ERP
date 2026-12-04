-- REVERSAL: data only. Rename Staff back to Cleaner / Technician, delete the Leader positions once nobody holds them.
-- Cleaning and Maintenance get the positions Staff and Leader on The Conts. The old Cleaner and Technician positions
-- become Staff, field logins with no position take Staff, those ticked Leader on HR > Employees take Leader, and each
-- login's name and phone are copied from its roster entry (the roster is the source; functions/_lib/fieldAccess.ts
-- keeps them in step from now on).
-- APPLY: production through the GitHub workflow "Apply migrations to production" with only=0443, dry run first.

set local search_path = pos, public;
set local lock_timeout = '5s';

update departments set side = 'conts', updated_at = to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
 where kind in ('cleaning', 'maintenance') and side <> 'conts';

update positions p set name = 'Staff', updated_at = to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
  from departments d
 where d.id = p.department_id and d.kind in ('cleaning', 'maintenance') and lower(p.name) in ('cleaner', 'technician')
   and not exists (select 1 from positions s where s.department_id = d.id and lower(s.name) = 'staff');

insert into positions (department_id, name, sort)
select d.id, wanted.name, wanted.sort
  from departments d
 cross join (values ('Staff', 10), ('Leader', 20)) as wanted(name, sort)
 where d.kind in ('cleaning', 'maintenance')
   and not exists (select 1 from positions p where p.department_id = d.id and lower(p.name) = lower(wanted.name));

update positions p set sort = case lower(p.name) when 'staff' then 10 else 20 end
  from departments d
 where d.id = p.department_id and d.kind in ('cleaning', 'maintenance') and lower(p.name) in ('staff', 'leader');

update users u set position_id = p.id, updated_at = to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
  from departments d
  join positions p on p.department_id = d.id and lower(p.name) = 'staff'
 where u.department_id = d.id and d.kind in ('cleaning', 'maintenance') and u.position_id is null;

update users u set position_id = p.id, updated_at = to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
  from departments d
  join positions p on p.department_id = d.id and lower(p.name) = 'leader'
 where u.department_id = d.id and d.kind in ('cleaning', 'maintenance') and u.position_id is distinct from p.id
   and exists (select 1 from employees e
                left join cleaners c on c.id = e.cleaner_id
                left join technicians t on t.id = e.technician_id
               where u.id in (c.user_id, t.user_id) and e.position ilike '%leader%');

update users u set department = d.name, position = p.name
  from departments d
  join positions p on p.department_id = d.id
 where u.department_id = d.id and u.position_id = p.id and d.kind in ('cleaning', 'maintenance')
   and (u.department is distinct from d.name or u.position is distinct from p.name);

update users u set full_name = r.full_name, phone = r.phone, updated_at = to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
  from cleaners r
 where r.user_id = u.id and u.role = 'housekeeper' and r.employment_type = 'internal'
   and (u.full_name is distinct from r.full_name or u.phone is distinct from r.phone);

update users u set full_name = r.full_name, phone = r.phone, updated_at = to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
  from technicians r
 where r.user_id = u.id and u.role = 'technician' and r.employment_type = 'internal'
   and (u.full_name is distinct from r.full_name or u.phone is distinct from r.phone);
