-- 0583_production_line_projects: one production order can make items for several projects.
--
--   scm.production_order_items.project_id   the project chosen on the item; null = as the order
--   scm.v_production_line_projects          the project each item is for, and what says so
--
-- An item raised from a sales order is for that order's project. One that came through an in-house purchase order is for
-- the project of its purchase order line (scm.v_po_line_projects, 0491), so the two documents never disagree. Any other
-- item is for the project chosen on it, else the order's own.
-- The view is the one home of that rule, as 0491's is for purchase orders. The order's raw materials do not read it:
-- they belong to the whole order and stay with scm.production_orders.project_id.
--
-- Additive only: one column, one index, one view, no row changes. The table's grants cover the new column.
-- The engine reads both, so apply this BEFORE the code that reads them is deployed.
-- REVERSAL (revert the code first): drop view scm.v_production_line_projects;
--   alter table scm.production_order_items drop column project_id;
-- APPLY: production through the GitHub workflow "Apply migrations to production" with only=0583, the dry run first.
set local search_path = scm, public, extensions;
set local lock_timeout = '5s';

alter table scm.production_order_items
  add column if not exists project_id bigint references public.projects(id) on delete set null;
create index if not exists production_order_items_project_idx on scm.production_order_items (project_id) where project_id is not null;

create or replace view scm.v_production_line_projects as
 select i.id as production_item_id,
    i.production_order_id,
    o.company_id,
    i.line_no,
    coalesce(so.project_id, bought.project_id, i.project_id, o.project_id) as project_id,
    case
      when so.project_id is not null then 'sales order'
      when bought.project_id is not null then 'purchase order'
      when i.project_id is not null then 'line'
      when o.project_id is not null then 'order'
    end as project_from
   from scm.production_order_items i
     join scm.production_orders o on o.id = i.production_order_id
     left join scm.mfg_sales_order_items si on si.id = i.so_item_id
     left join scm.mfg_sales_orders so on so.doc_no = si.doc_no
     left join scm.v_po_line_projects bought on bought.po_item_id = i.source_po_item_id;

alter view scm.v_production_line_projects owner to scm_engine;
revoke all on scm.v_production_line_projects from anon, authenticated;
grant select on scm.v_production_line_projects to service_role, pos_app;

notify pgrst, 'reload schema';
