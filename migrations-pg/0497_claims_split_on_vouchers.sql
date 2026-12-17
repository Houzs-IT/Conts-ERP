-- 0497_claims_split_on_vouchers: the claims that came to less once finance split them on their voucher get their whole
-- amount back, with the projects finance chose. chew, 17 Dec 2026: "为什么会变小？手动更改的关系？", then "要，改".
--
-- Why: to share a claim between projects, finance opens Make voucher, lowers the first line and adds lines. An added line
-- did not say which claim it pays, so once the voucher was saved the claim was written again from its first line only. The
-- vouchers were right; the claims, and what was left to pay on their POs, were not. The change of the engine that stops
-- it follows on its own; this one is first because a payment waits for it.
--
-- On production on 17 Dec 2026 at 11:17 (read only):
--   Seven claims KENG handed in for Mr Lim Wei Liang and one of William's, each for one PO, each put on a voucher of its
--   own by Xuen Li from 09:33 to 10:59. Those vouchers came to what the POs do:
--     CLM-2611-126  TC-PO-2612-092    196.22  (the claim    196.22)  TC-Draft-2612-329   1 line
--     CLM-2611-127  TC-PO-2612-095    415.20  (the claim    352.40)  TC-Draft-2612-328   3 lines
--     CLM-2612-056  TC-PO-2612-093    443.30  (the claim    151.10)  TC-Draft-2612-327   6 lines
--     CLM-2612-057  TC-PO-2612-094  1,928.00  (the claim    504.00)  TC-Draft-2612-325   8 lines
--     CLM-2612-058  TC-PO-2612-096  1,952.00  (the claim    170.00)  TC-Draft-2612-326  17 lines
--     CLM-2612-059  TC-PO-2612-097  1,352.00  (the claim    270.40)  TC-Draft-2612-324   5 lines
--     CLM-2612-060  TC-PO-2612-098     79.00  (the claim     40.00)  TC-Draft-2612-323   3 lines
--     CLM-2612-061  TC-PO-2612-099     35.00  (the claim     35.00)  TC-Draft-2612-322   1 line
--   At 11:01 and 11:02 all eight vouchers were cancelled, to pay the claims together: TC-Draft-2612-330, 11:05, a draft. It
--   took the claims as they were by then, RM 1,719.12 in place of RM 6,400.72. Its payee was typed over, so each claim's
--   line also took the name in front of it ("LIM WEI LIANG · ...").
--   And CLM-2612-035, ALEX GOH's Grab rides, on TC-HPV-2612-288, checked and not yet approved: RM 2,177.88 in 17 lines,
--   the claim RM 44.10.
--
-- What it changes: each claim takes the lines of the voucher made for it alone (amount, account, department, unit,
-- project, words) and comes to what that voucher does. The eight then go on one voucher again, whole and by project.
-- TC-HPV-2612-288 stands, its lines now each naming the claim, so saving it again cannot make the claim smaller. No
-- voucher's amount, account or status changes, nothing is posted, and the claims keep their numbers, POs, photos, dates and
-- who is paid.
--
-- It stops, changing nothing, while another voucher that is not cancelled holds one of the claims (TC-Draft-2612-330 is to
-- be cancelled first: what it pays is too little); if a voucher above no longer comes to what is written here; if a line of
-- a claim names a PO or a job, or an owner is to be charged for it, as nothing here would keep that. A claim rejected or
-- deleted by then is left as it is. On an empty database, and run again after it is done, it does nothing.
--
-- REVERSAL (each claim had its first line only):
--   delete from scm.staff_receipt_lines l using scm.staff_receipts r
--   where r.id = l.receipt_id and r.company_id = 1 and r.receipt_no in (<the claims in the notices>) and l.sort > 0;
--   update scm.staff_receipts r set updated_at = now(),
--     amount_sen = (select l.amount_sen from scm.staff_receipt_lines l where l.receipt_id = r.id)
--   where r.company_id = 1 and r.receipt_no in (<the claims in the notices>);
--   update scm.payment_voucher_lines set staff_receipt_id = null
--   where line_no > 1 and pv_id = (select id from scm.payment_vouchers where pv_number = 'TC-HPV-2612-288');
--
-- APPLY: production through the GitHub workflow "Apply migrations to production" with only=0497_claims_split_on_vouchers,
-- dry run first. Afterwards it moves to docs/data-fixes with an APPLIED header, like 0492.
set local search_path = scm, public, extensions;
set local lock_timeout = '5s';

do $$
declare
  co constant bigint := 1;
  claims constant text[] := array['CLM-2611-126', 'CLM-2611-127', 'CLM-2612-035', 'CLM-2612-056', 'CLM-2612-057',
                                  'CLM-2612-058', 'CLM-2612-059', 'CLM-2612-060', 'CLM-2612-061'];
  held text;
  n integer;
  comes_to bigint;
  done integer := 0;
  r record;
begin
  perform 1 from staff_receipts x where x.company_id = co and x.receipt_no = any(claims) for update;
  if not found then
    raise notice '0497: none of the claims is there (an empty database): nothing to do';
    return;
  end if;

  for r in
    select w.claim_no, w.pv_no, w.sen, x.id as claim_id, x.status as claim_status, x.amount_sen as was_sen, x.payback_pv_id,
      p.po_number, v.id as pv_id, v.status::text as pv_status, v.total_sen, v.staff_receipt_id as pays
    from (values
      ('CLM-2611-126', 'TC-Draft-2612-329',  19622::bigint),
      ('CLM-2611-127', 'TC-Draft-2612-328',  41520),
      ('CLM-2612-035', 'TC-HPV-2612-288',   217788),
      ('CLM-2612-056', 'TC-Draft-2612-327',  44330),
      ('CLM-2612-057', 'TC-Draft-2612-325', 192800),
      ('CLM-2612-058', 'TC-Draft-2612-326', 195200),
      ('CLM-2612-059', 'TC-Draft-2612-324', 135200),
      ('CLM-2612-060', 'TC-Draft-2612-323',   7900),
      ('CLM-2612-061', 'TC-Draft-2612-322',   3500)
    ) as w (claim_no, pv_no, sen)
    left join staff_receipts x on x.company_id = co and x.receipt_no = w.claim_no
    left join purchase_orders p on p.id = x.purchase_order_id
    left join payment_vouchers v on v.company_id = co and v.pv_number = w.pv_no
    order by w.claim_no
  loop
    if r.claim_id is null or r.claim_status not in ('CHECKED', 'PAID_BACK') then
      raise notice '0497: % left as it is (%)', r.claim_no, coalesce(r.claim_status, 'deleted');
      continue;
    end if;

    select string_agg(v.pv_number || ' (RM ' || to_char(v.total_sen / 100.0, 'FM999,990.00') || ')', ', ' order by v.pv_number)
    into held from payment_vouchers v
    where v.company_id = co and v.status <> 'CANCELLED' and v.id is distinct from r.pv_id
      and (v.id = r.payback_pv_id or v.staff_receipt_id = r.claim_id
        or exists (select 1 from payment_voucher_lines l where l.pv_id = v.id and l.staff_receipt_id = r.claim_id));
    if held is not null then
      raise exception '0497: % is on %: cancel it first, it was made while the claim was too small; nothing changed', r.claim_no, held;
    end if;

    select count(*), sum(l.amount_sen) into n, comes_to from payment_voucher_lines l
    where l.pv_id = r.pv_id and l.payment_request_id is null and (l.staff_receipt_id is null or l.staff_receipt_id = r.claim_id);
    if r.pays is distinct from r.claim_id or r.total_sen <> r.sen or comes_to is distinct from r.sen then
      raise exception '0497: % does not pay % RM % any more; look at it first; nothing changed', r.pv_no, r.claim_no,
        to_char(r.sen / 100.0, 'FM999,990.00');
    end if;

    if exists (select 1 from staff_receipt_lines l where l.receipt_id = r.claim_id
               and (l.purchase_order_id is not null or l.maintenance_issue_id is not null))
      or exists (select 1 from staff_receipt_recoveries q where q.receipt_id = r.claim_id) then
      raise exception '0497: a line of % names a PO or a job, or an owner is charged for it; look at it first; nothing changed', r.claim_no;
    end if;

    if r.pv_status <> 'CANCELLED' then
      update payment_voucher_lines set staff_receipt_id = r.claim_id where pv_id = r.pv_id and staff_receipt_id is null;
    end if;

    if r.was_sen = r.sen and (
      select array_agg(row(l.department, l.sub_department_id, l.unit_id, l.project_id, l.account_code, l.amount_sen, l.description)::text order by l.sort)
      from staff_receipt_lines l where l.receipt_id = r.claim_id
    ) = (
      select array_agg(row(l.department, l.sub_department_id, l.unit_id, l.project_id, l.debit_account_code, l.amount_sen, l.description)::text order by l.line_no)
      from payment_voucher_lines l where l.pv_id = r.pv_id
    ) then
      raise notice '0497: % is right already', r.claim_no;
      continue;
    end if;

    delete from staff_receipt_lines where receipt_id = r.claim_id;
    insert into staff_receipt_lines (receipt_id, department, sub_department_id, unit_id, project_id, account_code, amount_sen, description, sort)
    select r.claim_id, l.department, l.sub_department_id, l.unit_id, l.project_id, l.debit_account_code, l.amount_sen, l.description,
      row_number() over (order by l.line_no) - 1
    from payment_voucher_lines l where l.pv_id = r.pv_id;
    update staff_receipts set amount_sen = r.sen, updated_at = now() where id = r.claim_id;
    done := done + 1;
    raise notice '0497: %, %, RM % -> RM %, % line(s) as on %', r.claim_no, coalesce(r.po_number, 'no PO'),
      to_char(r.was_sen / 100.0, 'FM999,990.00'), to_char(r.sen / 100.0, 'FM999,990.00'), n, r.pv_no;
  end loop;

  raise notice '0497: % claims written again from their vouchers', done;
end
$$;
