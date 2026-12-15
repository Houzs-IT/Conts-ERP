-- APPLIED to production on 4 Dec 2026 as migration 0449 (migrate-production.yml, --only=0449). Kept here, not in
-- migrations-pg: a one-off fix of one production request; public.pos_migrations keeps its row. Checked after:
-- PRQ-2611-399 names TC-PO-2612-026 (D'CLOVER A-3A-3A MS FARAH, the project of its line); still PAID, RM 790.00.
-- PRQ-2611-286 (JERNIH KAJANG A-22-09) still names no PO.

-- REVERSAL: update scm.payment_requests set purchase_order_id = '315b0860-826a-4670-a9ae-3a1060e480d1', updated_at = now()
--   where id = '09a61ebf-e800-477e-b8e4-92361a51e701' and purchase_order_id = '64971761-df93-4d25-aa41-7e6deac508e5';
-- PRQ-2611-399 named the wrong PO (chew, 4 Dec 2026: "改", after "确定是连错才连"). It is GL GLASS & ALUMINIUM TRADING's
-- 50% deposit, RM 790.00 of RM 1,580.00, for the PT door at D'CLOVER A-3A-3A MS FARAH: its note says "Job at D'Clover
-- Residence", its line is on that project, and its quotation is "03206 - DREAM CRAFTER INTERIOR & RENOVATION.pdf". But
-- it names TC-PO-2611-084, JERNIH KAJANG A-22-09 MR LEE's door, whose own deposit is PRQ-2611-286 ("JERNIH
-- A22-09.pdf", 25 Nov). D'Clover's own PO, TC-PO-2612-026 (the same supplier, RM 1,580.00, "SUPPLY & INSTALL PD DOOR @
-- YARD"), was only opened on 2 Dec, after the request was sent on 30 Nov, and no request names it.
-- Only the request's PO changes; its payee, amount, line and payment stay, so nothing in the books moves. A balance
-- asked on this deposit later takes the deposit's PO, now D'Clover's. PRQ-2611-286 is left as it is (it names no PO).
--
-- As checked on 4 Dec 2026 (stops, changing nothing, if any differs):
--   PRQ-2611-399   09a61ebf-e800-477e-b8e4-92361a51e701  company 1, DEPOSIT, PAID, RM 790.00,
--                  supplier c17ccf8c-e45e-4f0e-90d8-af3525acdd1a, its line on project 74 (D'CLOVER A-3A-3A MS FARAH),
--                  no balance asked on it
--   TC-PO-2611-084 315b0860-826a-4670-a9ae-3a1060e480d1  project 82 (JERNIH KAJANG A-22-09 MR LEE)  the PO it names now
--   TC-PO-2612-026 64971761-df93-4d25-aa41-7e6deac508e5  project 74, the same supplier, RM 1,580.00, on no request
-- A database without these rows (CI, PGlite, Demo) is left as it is; run again after it is done, it does nothing.
--
-- APPLY: production through the GitHub workflow "Apply migrations to production" with only=0449, dry run first.
-- Then keep it with the data fixes (docs/data-fixes), marked APPLIED.
set local search_path = scm, public, extensions;
set local lock_timeout = '5s';

do $$
declare
  rq record;
  n integer;
  req constant uuid := '09a61ebf-e800-477e-b8e4-92361a51e701';
  po84 constant uuid := '315b0860-826a-4670-a9ae-3a1060e480d1';
  po26 constant uuid := '64971761-df93-4d25-aa41-7e6deac508e5';
begin
  select id, company_id, request_no, type, status, supplier_id, amount_sen, purchase_order_id into rq
    from scm.payment_requests where id = req for update;
  if not found then
    raise notice '0449: PRQ-2611-399 is not in this database; nothing to do.';
    return;
  end if;
  if rq.purchase_order_id = po26 then
    raise notice '0449: PRQ-2611-399 already names TC-PO-2612-026; nothing to do.';
    return;
  end if;

  if rq.request_no <> 'PRQ-2611-399' or rq.company_id <> 1 or rq.type <> 'DEPOSIT' or rq.amount_sen <> 79000
     or rq.supplier_id is distinct from 'c17ccf8c-e45e-4f0e-90d8-af3525acdd1a'::uuid then
    raise exception '0449: PRQ-2611-399 is not as checked on 4 Dec 2026 (number, company, type, amount or supplier changed).';
  end if;
  if rq.status not in ('SUBMITTED', 'PART_PAID', 'PAID') then
    raise exception '0449: PRQ-2611-399 is %; check it by hand.', rq.status;
  end if;
  if rq.purchase_order_id is distinct from po84 then
    raise exception '0449: PRQ-2611-399 no longer names TC-PO-2611-084; check it by hand.';
  end if;
  if not exists (select 1 from scm.purchase_orders where id = po26 and po_number = 'TC-PO-2612-026' and company_id = 1
                   and supplier_id = rq.supplier_id and total_sen = 158000 and project_id = 74 and status <> 'CANCELLED') then
    raise exception '0449: TC-PO-2612-026 is not as checked on 4 Dec 2026 (supplier, total, project or status).';
  end if;
  if not exists (select 1 from scm.payment_request_lines where request_id = req)
     or exists (select 1 from scm.payment_request_lines where request_id = req and project_id is distinct from 74) then
    raise exception '0449: PRQ-2611-399''s lines are no longer all on D''CLOVER A-3A-3A (project 74).';
  end if;
  if exists (select 1 from scm.payment_requests where purchase_order_id = po26) then
    raise exception '0449: another request already names TC-PO-2612-026; check it by hand.';
  end if;
  if exists (select 1 from scm.payment_requests where parent_request_id = req) then
    raise exception '0449: a balance was asked on PRQ-2611-399 since; fix its PO with this one, by hand.';
  end if;

  update scm.payment_requests set purchase_order_id = po26, updated_at = now() where id = req and purchase_order_id = po84;
  get diagnostics n = row_count;
  if n <> 1 then
    raise exception '0449: expected to change 1 request, changed %.', n;
  end if;
  raise notice '0449: PRQ-2611-399 now names TC-PO-2612-026.';
end $$;
