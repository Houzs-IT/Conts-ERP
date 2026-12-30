-- REVERSAL: drop view if exists public.conts_maintenance_charges;
--
-- The Maintenance department's income, for Profit and loss · Maintenance from the records (chew, 22 Dec 2026: worked out
-- as Cleaning's is, and never booked; engine/backend/src/acc/maintenance-charge.ts). One row a charge, no names:
--   source      'job'     a job a technician finished, on the day it was finished (MYT; chew, 9 Dec 2026: "技术员完成那天").
--                         A Pass key job is the Pass key kind, whether a booking or the office made it. A check that ended
--                         in Need outsource is a finished job too.
--               'check'   the problems a technician handed to the office at one place on one day: one Check item
--                         (src/lib/technicianPay.ts counts them the same way).
--               'repair'  what an owner is charged for a contractor's repair (Add. ded., category maintenance); chew,
--                         22 Dec 2026: "算maintenance 先". Its day is the first of the month it comes off the owner's
--                         month. An owner charge for a technician's own job stays Rental's: that job counts above.
--   id          the job's or the charge's id
--   day         YYYY-MM-DD
--   kind        the job's name on Maintenance > Job list; null for a job with no kind yet, and for a repair
--   charge_sen  the department charge in force that day, or the owner's charge; null when the kind has none that day
-- Jobs of test accounts on HR are left out, as Technician pay leaves them out. Read only: no row changes.
--
-- APPLY: production through the GitHub workflow "Apply migrations to production" with only=0526, dry run first.
set local search_path = pos, public, extensions;
set local lock_timeout = '5s';

create or replace view public.conts_maintenance_charges as
  with counted as (
    select t.id
      from pos.technicians t
     where not exists (select 1 from pos.employees te
                        where te.status = 'test'
                          and (te.technician_id = t.id or te.cleaner_id in (select tc.id from pos.cleaners tc where tc.user_id = t.user_id)))
  ), work as (
    select 'job'::text as source, m.id,
           to_char(m.ended_at::timestamptz at time zone 'Asia/Kuala_Lumpur', 'YYYY-MM-DD') as day,
           case when m.job_type = 'pass_key' then (select k.id from pos.maintenance_task_types k where k.code = 'pass_key') else m.task_type_id end as kind_id
      from pos.maintenance_issues m
     where m.ended_at is not null
       and (m.technician_id in (select c.id from counted c) or m.helper_technician_id in (select c.id from counted c))
    union all
    select 'check'::text, min(h.id), h.day, (select k.id from pos.maintenance_task_types k where k.code = 'check_item')
      from (select m.id, to_char(m.reported_at::timestamptz at time zone 'Asia/Kuala_Lumpur', 'YYYY-MM-DD') as day,
                   coalesce(m.unit_id, 'building:' || m.property_id, 'job:' || m.id) as place,
                   (select t.id from pos.technicians t where t.user_id = m.handed_over_by order by t.is_active desc, t.created_at limit 1) as technician_id
              from pos.maintenance_issues m
             where m.handed_over_by is not null) h
     where h.technician_id in (select c.id from counted c)
     group by h.technician_id, h.place, h.day
  )
  select w.source, w.id, w.day, k.name as kind,
         (select p.dept_charge from pos.maintenance_task_prices p
           where p.type_id = w.kind_id and p.effective_from <= w.day
           order by p.effective_from desc limit 1)::bigint as charge_sen
    from work w
    left join pos.maintenance_task_types k on k.id = w.kind_id
  union all
  select 'repair'::text, e.id, coalesce(e.deduct_month, left(e.incurred_on, 7)) || '-01', null::text, e.amount::bigint
    from pos.expenses e
    left join pos.maintenance_issues i on i.id = e.maintenance_id
   where e.charge_to = 'owner' and e.category = 'maintenance' and not e.record_only
     and (i.id is null or i.assignee_kind = 'contractor');

revoke all on public.conts_maintenance_charges from public, anon, authenticated;
grant select on public.conts_maintenance_charges to scm_engine, service_role;

notify pgrst, 'reload schema';
