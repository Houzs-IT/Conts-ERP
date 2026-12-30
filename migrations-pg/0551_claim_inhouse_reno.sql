-- 0551_claim_inhouse_reno: claim CLM-2612-094 (Sun Wintra Hardware, RM 402.17) goes from Company to In-house Reno (The
-- Conts). Finance, 28 Dec 2026: "for this claim, help me change the department to inhouse reno also".
--
-- Why here: finance has no screen that changes the department of a claim, only of the voucher made of it.
--
-- What changes, company 1 only: the department and team of the claim's line. No amount, payee, file or status changes, and
-- nothing is posted. It stops, and nothing changes, if the claim no longer waits for a check, comes to another amount, is
-- on a voucher, or has a line not on Company. On an empty database, or once done, it does nothing.
-- A one-off change of production rows: once applied it moves to docs/data-fixes.
--
-- REVERSAL, while it waits for a check: its line back to department 'shared' with the team whose fixed_key is 'company'.
set local search_path = scm, public, extensions;
set local lock_timeout = '5s';

do $$
declare
  co constant bigint := 1;
  team uuid;
  r record;
  lines_n int;
begin
  select * into r from staff_receipts where company_id = co and receipt_no = 'CLM-2612-094' for update;
  if not found then
    raise notice '0551: the claim is not there (an empty database): nothing to do';
    return;
  end if;
  select id into team from acc_sub_departments where company_id = co and department = 'supply' and fixed_key = 'theconts';
  if team is null then
    raise exception '0551: no In-house Reno team; nothing changed';
  end if;
  if not exists (select 1 from staff_receipt_lines l where l.receipt_id = r.id and l.sub_department_id is distinct from team) then
    raise notice '0551: the claim is on In-house Reno already: nothing to do';
    return;
  end if;
  if r.status <> 'HANDED_IN' or r.amount_sen <> 40217 or r.payback_pv_id is not null
     or exists (select 1 from payment_voucher_lines l join payment_vouchers v on v.id = l.pv_id
                 where l.staff_receipt_id = r.id and v.status <> 'CANCELLED')
     or exists (select 1 from staff_receipt_lines l where l.receipt_id = r.id and (l.department <> 'shared' or l.project_id is not null)) then
    raise exception '0551: the claim is %, % sen, on a voucher or not on Company; nothing changed', r.status, r.amount_sen;
  end if;

  update staff_receipt_lines set department = 'supply', sub_department_id = team where receipt_id = r.id;
  get diagnostics lines_n = row_count;
  raise notice '0551: CLM-2612-094 is on In-house Reno now (% line, % sen)', lines_n, r.amount_sen;
end $$;
