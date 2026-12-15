-- One-time backfill (YH, 2 Dec 2026): a project already handed over or closed still showed its 3D and 2D as "Not
-- approved yet" (Design "Moved on · 2 of 7 done"), and Calendar listed it under "Waiting for client". Each such 3D/2D
-- is marked done the way "Mark done without the client" does it (project_beta_design.skipped_3d_on / skipped_2d_on,
-- plus one 'skip' remark), dated the day it was handed over, else closed. In scope: a renovation project with
-- handed_over_at or closed_at set, or set by hand to Handover or Closed. A 3D/2D already approved (newest version has
-- approved_on) or already skipped is left alone. Unlike the button, the 2D's "Shop drawings" checklist item is not ticked.
--
-- COUNT FIRST (read only; the rows this file writes, one per project and kind):
--   run the CTE below with `select kind, count(*) from todo group by kind` in place of the inserts.
--
-- REVERSAL (only the rows this file wrote; the remark text is the key):
--   update public.project_beta_design bd set skipped_3d_on = null from public.project_design_remarks m
--    where m.project_id = bd.project_id and m.kind = '3d' and m.source = 'skip' and m.body like 'Backfill 0423:%';
--   update public.project_beta_design bd set skipped_2d_on = null from public.project_design_remarks m
--    where m.project_id = bd.project_id and m.kind = '2d' and m.source = 'skip' and m.body like 'Backfill 0423:%';
--   delete from public.project_design_remarks where source = 'skip' and body like 'Backfill 0423:%';
-- APPLY: YH runs it (staging first). Data only; no code depends on it.

set local search_path = public, extensions;
set local lock_timeout = '5s';

create temp table backfill_0423 on commit drop as
with scope as (
  select p.id as project_id, p.company_id,
         coalesce((p.handed_over_at at time zone 'Asia/Kuala_Lumpur')::date,
                  (p.closed_at at time zone 'Asia/Kuala_Lumpur')::date, current_date) as on_day
    from projects p
   where p.project_kind = 'renovation'
     and (p.handed_over_at is not null or p.closed_at is not null or p.flow_manual_step in ('handover', 'closed'))
), newest as (
  select distinct on (f.project_id, f.kind) f.project_id, f.kind, f.id
    from project_design_files f
   where f.kind in ('3d', '2d')
   order by f.project_id, f.kind, f.version desc, f.id desc
), todo as (
  select s.project_id, s.company_id, s.on_day, k.kind
    from scope s
   cross join (values ('3d'), ('2d')) as k(kind)
    left join project_beta_design bd on bd.project_id = s.project_id
   where (case k.kind when '3d' then bd.skipped_3d_on else bd.skipped_2d_on end) is null
     and not exists (
       select 1 from newest n join project_design_file_reviews r on r.file_id = n.id
        where n.project_id = s.project_id and n.kind = k.kind and r.approved_on is not null)
)
select * from todo;

insert into project_beta_design (project_id, company_id, skipped_3d_on, skipped_2d_on, updated_at)
select project_id, company_id,
       max(on_day) filter (where kind = '3d'), max(on_day) filter (where kind = '2d'), now()
  from backfill_0423
 group by project_id, company_id
on conflict (project_id) do update
   set skipped_3d_on = coalesce(project_beta_design.skipped_3d_on, excluded.skipped_3d_on),
       skipped_2d_on = coalesce(project_beta_design.skipped_2d_on, excluded.skipped_2d_on),
       updated_at = now();

insert into project_design_remarks (project_id, company_id, kind, source, body)
select project_id, company_id, kind, 'skip',
       'Backfill 0423: ' || upper(kind) || ' marked done without the client. Reason: the project was already handed over or closed.'
  from backfill_0423;
