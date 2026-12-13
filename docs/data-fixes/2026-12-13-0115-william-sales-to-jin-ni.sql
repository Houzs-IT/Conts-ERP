-- NOT YET APPLIED. One-off data fix for ticket CONTS-0115 "ALL WILLIAM SALE CHANGE TO JINNI" (Jin Ni, operations, engine
-- Sales orders screen). Run by hand against the engine database (schema scm) after the owner has answered the decisions below.
--
-- WHAT: every sales order whose salesperson is the scm.staff row named "William" is moved to the scm.staff row named "Jin Ni".
-- William is also a management user (limweiliang1234), so the match is on the exact staff name, never on public.users, and the
-- script stops unless each name matches exactly one staff row. If it stops, read the candidate rows the first select prints,
-- then replace the two name lookups in step 1 with the right ids.
--
-- WHERE THE SALESPERSON LIVES (migrations read: 0066_scm_staff_user_sync, 0111_scm_hot_indexes, 0153_scm_mfg_sales_orders_version,
-- 20260909T1000_scm_so_collaborator_staff_ids, 20260911T1500_scm_so_open_to_all, 20260914T1700_scm_so_audit_log_payment_id,
-- 0083_multicompany_company_id, 0123_scm_hr_commission; code read: scm/routes/so-handover.ts, scm/lib/so-agent.ts,
-- scm/lib/so-audit.ts, scm/shared/so-identity-lock.ts, scm/routes/hr.ts):
--   scm.mfg_sales_orders.salesperson_id  uuid = scm.staff.id (the picker lists scm.staff). Row visibility keys off it.
--   scm.mfg_sales_orders.agent           text, the rep NAME that AutoCount and the SO list show. The in-app handover
--                                        (POST /api/scm/so-handover/apply) sets it to the new rep's staff.name, so this does too.
--   scm.mfg_sales_orders.access_staff_ids  derived by trigger from salesperson_id + collaborator_staff_ids (20260909T1000), so
--                                        updating salesperson_id refreshes it. Never written here.
--   scm.mfg_so_audit_log                 the SO history drawer; the handover writes one UPDATE_DETAILS row per order. Same here.
--
-- WHAT IS DELIBERATELY NOT TOUCHED (decisions for the owner):
--   1. Commission. hr.ts reads mfg_sales_orders.salesperson_id live for every period still open, so moving the orders moves their
--      goods and commission from William to Jin Ni in any payout period not yet closed. Closed periods keep their own rows
--      (scm.hr_payout_periods / hr_payout_rows) and do not change. Nothing is rewritten here. Owner to confirm that William
--      should lose, and Jin Ni gain, the commission on open periods (the ticket says "sale", not "commission").
--   2. Delivery orders, sales invoices, consignment orders and quotations carry their own salesperson_id (DO and SI copy the SO
--      header when created, 0111 indexes them). They keep William. The SO is the order the ticket names and the in-app handover
--      does the same. Say if the downstream documents should follow.
--   3. AutoCount. The in-app handover queues an ERP to AutoCount edit of `agent` per order (enqueueEdit). SQL cannot do that, so
--      the account book keeps naming William on orders already sent. Either re-send them from the app, or accept the mismatch.
--   4. Migrated orders (linked_ac_docno not null) are read-only in the app while the migrated-SO lock is on. This script ignores
--      the lock and moves them; the before count below shows how many there are so the owner can say if they should be left.
--   5. Cancelled and completed orders move too ("ALL"). Add a status filter to both statements in step 2 to narrow it.
--
-- scm.mfg_sales_orders has no updated_by column, so only updated_at and version are stamped; who and why is in the audit rows
-- (actor_name_snapshot = 'Data fix CONTS-0115').
--
-- REVERSAL: the audit rows hold the order list. Swap the two ids in fix0115 and rerun step 2 for the doc_no values in
--   select so_doc_no from scm.mfg_so_audit_log where note = 'CONTS-0115 salesperson William to Jin Ni';
-- (agent text goes back to the old name from the field_changes column of the same rows).

begin;
set local lock_timeout = '5s';
set local search_path = scm, public;

-- 1. Both people, found by exact name, exactly one each.
select id, staff_code, name, user_id, active, role from scm.staff
 where lower(btrim(name)) in ('william', 'jin ni') order by name, staff_code;

do $$
declare
  william_n integer;
  jinni_n integer;
  william_id uuid;
  jinni_id uuid;
  jinni_name text;
begin
  select count(*), min(id::text)::uuid into william_n, william_id from scm.staff where lower(btrim(name)) = 'william';
  select count(*), min(id::text)::uuid, min(btrim(name)) into jinni_n, jinni_id, jinni_name from scm.staff where lower(btrim(name)) = 'jin ni';
  if william_n <> 1 then raise exception '0115: expected exactly one staff row named William, found %', william_n; end if;
  if jinni_n <> 1 then raise exception '0115: expected exactly one staff row named Jin Ni, found %', jinni_n; end if;
  if william_id = jinni_id then raise exception '0115: William and Jin Ni are the same staff row'; end if;
  perform set_config('fix0115.william_id', william_id::text, true);
  perform set_config('fix0115.jinni_id', jinni_id::text, true);
  perform set_config('fix0115.jinni_name', jinni_name, true);
end $$;

-- Before: what will move.
select count(*) as william_orders_before,
       count(*) filter (where linked_ac_docno is not null) as of_which_from_autocount,
       count(*) filter (where status in ('CANCELLED', 'Cancelled', 'cancelled')) as of_which_cancelled
  from scm.mfg_sales_orders where salesperson_id = current_setting('fix0115.william_id')::uuid;
select company_id, status, count(*) as orders from scm.mfg_sales_orders
 where salesperson_id = current_setting('fix0115.william_id')::uuid group by company_id, status order by company_id, status;
select count(*) as jinni_orders_before from scm.mfg_sales_orders where salesperson_id = current_setting('fix0115.jinni_id')::uuid;

-- 2. Audit first (reads the rows as they are), then the move. Same order of writes as the in-app handover.
insert into scm.mfg_so_audit_log (so_doc_no, company_id, action, actor_id, actor_name_snapshot, field_changes, status_snapshot, source, note)
select o.doc_no, o.company_id, 'UPDATE_DETAILS', null, 'Data fix CONTS-0115',
       jsonb_build_array(
         jsonb_build_object('field', 'salespersonId', 'from', o.salesperson_id, 'to', current_setting('fix0115.jinni_id')::uuid),
         jsonb_build_object('field', 'agent', 'from', o.agent, 'to', current_setting('fix0115.jinni_name'))),
       o.status, 'data-fix', 'CONTS-0115 salesperson William to Jin Ni'
  from scm.mfg_sales_orders o
 where o.salesperson_id = current_setting('fix0115.william_id')::uuid;

update scm.mfg_sales_orders
   set salesperson_id = current_setting('fix0115.jinni_id')::uuid,
       agent = current_setting('fix0115.jinni_name'),
       version = version + 1,
       updated_at = now()
 where salesperson_id = current_setting('fix0115.william_id')::uuid;

-- 3. After: nothing left on William, the audit rows match the move, access_staff_ids followed by trigger.
select count(*) as william_orders_after from scm.mfg_sales_orders where salesperson_id = current_setting('fix0115.william_id')::uuid;
select count(*) as jinni_orders_after from scm.mfg_sales_orders where salesperson_id = current_setting('fix0115.jinni_id')::uuid;
select count(*) as audit_rows_written from scm.mfg_so_audit_log where note = 'CONTS-0115 salesperson William to Jin Ni';
select count(*) as access_not_following from scm.mfg_sales_orders
 where salesperson_id = current_setting('fix0115.jinni_id')::uuid and not (access_staff_ids @> array[salesperson_id]);

do $$
begin
  if exists (select 1 from scm.mfg_sales_orders where salesperson_id = current_setting('fix0115.william_id')::uuid) then
    raise exception '0115: orders still on William after the update';
  end if;
end $$;

commit;
