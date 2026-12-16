-- REVERSAL: drop view scm.v_po_line_projects; alter table scm.staff_receipt_lines drop column purchase_order_id;
--   alter table scm.purchase_order_items drop column project_id; (publish the engine without them first)
--
-- 1. One purchase order can buy for several projects (chew, 16 Dec 2026: "per item line 可能多个project呢？"; TC-PO-2612-093
--    is three lorry trips to three sites on one PO). Each line can name its own project; a line that names none follows
--    the PO's, which becomes the default for its lines.
--      scm.purchase_order_items.project_id   the project named on the line; null = as the PO
--      scm.v_po_line_projects                the project each line is for, and what says so. A sales order's or a
--                                            production order's project always wins: the line was bought for that order.
--    The view is the one home of that rule. The money by project, the project pages, the PO list, the print and a claim
--    all read it, so one purchase never counts on two projects.
--    The PO's own project_id stays as it is (0116's line trigger, 0345): the first order's project, or the one chosen.
-- 2. One Claim to Me can pay several purchase orders (chew, 16 Dec 2026: "可以勾选多张po proceed claim to me"), so each of
--    its lines can name the PO it pays. scm.staff_receipts.purchase_order_id (0424) stays the PO of a claim for one. A
--    uuid without a foreign key, as that one is: the engine checks it against the company's POs.
--
-- The tables' grants cover the new columns. The view is read by the engine's raw SQL (scm_engine, who owns it) and
-- through PostgREST (service_role). Checked on production 16 Dec 2026: no line has a sales order and a production order
-- of different projects.
--
-- APPLY: production through the GitHub workflow "Apply migrations to production" with only=0491, dry run first. The
-- engine does not publish while a migration is pending, so run "Deploy engine to production" again after it is applied.
set local search_path = scm, public, extensions;
set local lock_timeout = '5s';

alter table scm.purchase_order_items
  add column if not exists project_id bigint references public.projects(id) on delete set null;
create index if not exists purchase_order_items_project_idx on scm.purchase_order_items (project_id) where project_id is not null;

alter table scm.staff_receipt_lines
  add column if not exists purchase_order_id uuid;
create index if not exists staff_receipt_lines_purchase_order_idx on scm.staff_receipt_lines (purchase_order_id) where purchase_order_id is not null;

create or replace view scm.v_po_line_projects as
 select i.id as po_item_id,
    i.purchase_order_id,
    po.company_id,
    i.line_no,
    i.line_total_sen,
    coalesce(so.project_id, pro.project_id, i.project_id, po.project_id) as project_id,
    case
      when so.project_id is not null then 'sales order'
      when pro.project_id is not null then 'production order'
      when i.project_id is not null then 'line'
      when po.project_id is not null then 'po'
    end as project_from
   from scm.purchase_order_items i
     join scm.purchase_orders po on po.id = i.purchase_order_id
     left join scm.mfg_sales_order_items si on si.id = i.so_item_id
     left join scm.mfg_sales_orders so on so.doc_no = si.doc_no
     left join scm.production_order_materials m on m.id = i.production_material_id
     left join scm.production_orders pro on pro.id = m.production_order_id;

alter view scm.v_po_line_projects owner to scm_engine;
revoke all on scm.v_po_line_projects from anon, authenticated;
grant select on scm.v_po_line_projects to service_role, pos_app;

notify pgrst, 'reload schema';
