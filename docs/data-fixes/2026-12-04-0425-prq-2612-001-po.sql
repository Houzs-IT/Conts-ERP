-- APPLIED to production on 4 Dec 2026 as migration 0425 (migrate-production.yml, --only=0425). Kept here, not in
-- migrations-pg: a one-off fix of one production request; public.pos_migrations keeps its row. Checked after:
-- PRQ-2612-001 names TC-PO-2612-007 (ASTRUM A-24-31) and PRQ-2612-002 still names TC-PO-2612-006 (ASTRUM A-17-20).
-- By then both had been paid (AP invoices TC-API-2611-096 and TC-API-2611-097, RM 1,550.00 each); neither changed.

-- REVERSAL: update scm.payment_requests set purchase_order_id = '2f75f621-2b67-40fd-9bfb-92d948ae6751', updated_at = now()
--   where id = '47e1889f-e5a9-4ac4-9790-3d713db58c84' and purchase_order_id = '8a4a5e9b-3f07-4a94-a0e2-dea12a1b0a6f';
-- PRQ-2612-001 named the wrong PO (chew, 2 Dec 2026: "改"). It asks CWK AIRCOND SERVICES to be paid RM 1,550.00 for
-- ASTRUM A-24-31 (both its lines are on that project), but it names TC-PO-2612-006, ASTRUM A-17-20's PO, which
-- PRQ-2612-002 pays. Its own PO is TC-PO-2612-007: the same supplier, RM 1,550.00, ASTRUM A-24-31, and no request
-- names it. The two requests are two different jobs, not one asked twice.
-- Only the request's PO changes. Its payee, amount, lines and its AP invoice TC-API-2611-096 stay as they are (an AP
-- invoice keeps no PO), so nothing in the books moves; finance's Payment requests page then shows TC-PO-2612-007
-- under PRQ-2612-001.
--
-- As checked on 2 Dec 2026 (stops, changing nothing, if any differs):
--   PRQ-2612-001  47e1889f-e5a9-4ac4-9790-3d713db58c84  company 1, PAYMENT, SUBMITTED, RM 1,550.00,
--                 supplier ab445516-a455-4a66-b1c2-71c1fddca171, lines all on project 389 (ASTRUM A-24-31)
--   TC-PO-2612-006 2f75f621-2b67-40fd-9bfb-92d948ae6751  project 313 (ASTRUM A-17-20)  the PO it names now
--   TC-PO-2612-007 8a4a5e9b-3f07-4a94-a0e2-dea12a1b0a6f  project 389, the same supplier, RM 1,550.00, on no request
-- A database without these rows (CI, PGlite, Demo) is left as it is; run again after it is done, it does nothing.
--
-- APPLY: production through the GitHub workflow "Apply migrations to production" with only=0425, dry run first.
-- Then keep it with the data fixes (docs/data-fixes), marked APPLIED.
set local search_path = scm, public, extensions;
set local lock_timeout = '5s';

do $$
declare
  rq record;
  n integer;
  req constant uuid := '47e1889f-e5a9-4ac4-9790-3d713db58c84';
  po6 constant uuid := '2f75f621-2b67-40fd-9bfb-92d948ae6751';
  po7 constant uuid := '8a4a5e9b-3f07-4a94-a0e2-dea12a1b0a6f';
begin
  select id, company_id, request_no, type, status, supplier_id, amount_sen, purchase_order_id into rq
    from scm.payment_requests where id = req for update;
  if not found then
    raise notice '0425: PRQ-2612-001 is not in this database; nothing to do.';
    return;
  end if;
  if rq.purchase_order_id = po7 then
    raise notice '0425: PRQ-2612-001 already names TC-PO-2612-007; nothing to do.';
    return;
  end if;

  if rq.request_no <> 'PRQ-2612-001' or rq.company_id <> 1 or rq.type <> 'PAYMENT' or rq.amount_sen <> 155000
     or rq.supplier_id is distinct from 'ab445516-a455-4a66-b1c2-71c1fddca171'::uuid then
    raise exception '0425: PRQ-2612-001 is not as checked on 2 Dec 2026 (number, company, type, amount or supplier changed).';
  end if;
  if rq.status not in ('SUBMITTED', 'PART_PAID', 'PAID') then
    raise exception '0425: PRQ-2612-001 is %; check it by hand.', rq.status;
  end if;
  if rq.purchase_order_id is distinct from po6 then
    raise exception '0425: PRQ-2612-001 no longer names TC-PO-2612-006; check it by hand.';
  end if;
  if not exists (select 1 from scm.purchase_orders where id = po7 and po_number = 'TC-PO-2612-007' and company_id = 1
                   and supplier_id = rq.supplier_id and total_sen = 155000 and project_id = 389 and status <> 'CANCELLED') then
    raise exception '0425: TC-PO-2612-007 is not as checked on 2 Dec 2026 (supplier, total, project or status).';
  end if;
  if not exists (select 1 from scm.payment_request_lines where request_id = req)
     or exists (select 1 from scm.payment_request_lines where request_id = req and project_id is distinct from 389) then
    raise exception '0425: PRQ-2612-001''s lines are no longer all on ASTRUM A-24-31 (project 389).';
  end if;
  if exists (select 1 from scm.payment_requests where purchase_order_id = po7) then
    raise exception '0425: another request already names TC-PO-2612-007; check it by hand.';
  end if;

  update scm.payment_requests set purchase_order_id = po7, updated_at = now() where id = req and purchase_order_id = po6;
  get diagnostics n = row_count;
  if n <> 1 then
    raise exception '0425: expected to change 1 request, changed %.', n;
  end if;
  raise notice '0425: PRQ-2612-001 now names TC-PO-2612-007.';
end $$;
