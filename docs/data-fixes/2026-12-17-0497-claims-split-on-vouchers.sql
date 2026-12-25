-- APPLIED to production on 17 Dec 2026 (12:22 Malaysian time) as migration 0497_claims_split_on_vouchers
-- (migrate-production.yml, --only=0497_claims_split_on_vouchers, the dry run first), after #1797 was merged and with #1798
-- live since 12:20. Kept here, not in migrations-pg: a one-off change of production rows; public.pos_migrations keeps its
-- row. The run ended green ("Applied 1."): the nine claims of the table below went to the amounts in it, "9 claims written
-- again from their vouchers".
-- Confirmed before it ran: chew, 17 Dec 2026, "要，改", then "两张都合并".
-- Checked after (read only): each claim comes to its lines and to what its voucher pays for it, and the eight for a PO to
-- that PO's total; each of the 61 voucher lines names the claim that has the same line. TC-HPV-2612-292 (RM 6,400.72) and
-- TC-HPV-2612-288 (RM 2,177.88) are as they were: checked, not approved, nothing posted. No other claim differs from its
-- voucher.
-- Live: Payment requests, Claims, "Voucher made, not paid yet" lists the whole amounts, and TC-HPV-2612-292 says which
-- claim each line pays.
-- 0497_claims_split_on_vouchers: nine claims that came to less once finance split them on a voucher get their whole
-- amount back, as that voucher pays them. chew, 17 Dec 2026: "为什么会变小？手动更改的关系？", then "要，改".
--
-- Why: to share a claim between projects, finance lowers its line on the voucher and adds lines. An added line did not
-- say which claim it pays, so once the voucher was saved the claim was written again from the lines that did. The
-- vouchers pay the right amounts; the claims, and what was left to pay on their POs, did not say so. The change of the
-- engine that stops it is Houzs-IT/Conts-ERP#1798.
--
-- On production on 17 Dec 2026 at 12:04 (read only), both vouchers checked and neither approved:
--   TC-HPV-2612-292 pays LIM WEI LIANG RM 6,400.72 in 44 lines, for eight claims, each for one PO. Only its first eight
--   lines name a claim, and none names the one it is for: the names stayed on the line numbers while finance wrote the
--   lines out again. In order, the lines are those of the vouchers made that morning for one claim each and cancelled at
--   11:01 and 11:02 (TC-Draft-2612-322 to 329), some with another account, project or words by now:
--     line   1        CLM-2612-061  TC-PO-2612-099     35.00  (the claim said  270.40)
--     lines  2 to 4   CLM-2612-060  TC-PO-2612-098     79.00  (the claim said  270.40)
--     lines  5 to 9   CLM-2612-059  TC-PO-2612-097  1,352.00  (the claim said    4.00)
--     lines 10 to 17  CLM-2612-057  TC-PO-2612-094  1,928.00  (the claim said  270.40)
--     lines 18 to 34  CLM-2612-058  TC-PO-2612-096  1,952.00  (the claim said   35.00)
--     lines 35 to 40  CLM-2612-056  TC-PO-2612-093    443.30  (the claim said  270.40)
--     lines 41 to 43  CLM-2611-127  TC-PO-2612-095    415.20  (the claim said   40.00)
--     line  44        CLM-2611-126  TC-PO-2612-092    196.22  (the claim said   35.00)
--   TC-HPV-2612-288 pays ALEX GOH RM 2,177.88 in 17 lines, all of them CLM-2612-035, which said RM 44.10.
--
-- What it changes: each line of the two vouchers names the claim it is for, and each claim takes its lines (amount,
-- account, department, unit, project, words) and what they come to. No voucher's amount, account, project or status
-- changes, nothing is posted, and the claims keep their numbers, POs, photos, dates and who is paid. It does the same
-- whether a voucher is a draft, approved, posted or cancelled by then.
--
-- It stops, changing nothing, if one of the two vouchers no longer has those amounts on those lines; if another voucher
-- that is not cancelled holds one of the claims; if a line of a claim names a PO or a job, or an owner is to be charged for
-- it, as nothing here would keep that. A claim rejected or deleted by then is left as it is. On an empty database, and run
-- again after it is done, it does nothing.
--
-- REVERSAL (each claim had one line, the one that named it):
--   update scm.payment_voucher_lines l set staff_receipt_id = (select r.id from scm.staff_receipts r where r.company_id = 1
--     and r.receipt_no = (case v.pv_number when 'TC-HPV-2612-288' then array['CLM-2612-035'] else array['CLM-2611-126',
--       'CLM-2611-127', 'CLM-2612-058', 'CLM-2612-059', 'CLM-2612-060', 'CLM-2612-057', 'CLM-2612-061', 'CLM-2612-056'] end)[l.line_no])
--   from scm.payment_vouchers v where v.id = l.pv_id and v.company_id = 1 and v.pv_number in ('TC-HPV-2612-288', 'TC-HPV-2612-292');
--   delete from scm.staff_receipt_lines where receipt_id in (select id from scm.staff_receipts where company_id = 1
--     and receipt_no in (<the claims in the notices>));
--   with was as (select l.* from scm.payment_voucher_lines l join scm.payment_vouchers v on v.id = l.pv_id
--       join scm.staff_receipts r on r.id = l.staff_receipt_id
--       where v.pv_number in ('TC-HPV-2612-288', 'TC-HPV-2612-292') and r.receipt_no in (<the claims in the notices>)),
--     ins as (insert into scm.staff_receipt_lines (receipt_id, department, sub_department_id, unit_id, project_id, account_code,
--         amount_sen, description, sort)
--       select staff_receipt_id, department, sub_department_id, unit_id, project_id, debit_account_code, amount_sen, description, 0 from was)
--   update scm.staff_receipts r set amount_sen = was.amount_sen, updated_at = now() from was where r.id = was.staff_receipt_id;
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
  perform 1 from payment_vouchers v where v.company_id = co and v.pv_number in ('TC-HPV-2612-288', 'TC-HPV-2612-292') for update;

  for r in
    select w.claim_no, w.pv_no, w.from_line, w.to_line, w.sen, w.on_head,
      sum(w.sen) over (partition by w.pv_no) as pays_sen, max(w.to_line) over (partition by w.pv_no) as pays_lines,
      x.id as claim_id, x.status as claim_status, x.amount_sen as was_sen, x.payback_pv_id, p.po_number,
      v.id as pv_id, v.total_sen, v.staff_receipt_id as head_claim, v.payment_request_id as head_request,
      (select count(*) from payment_voucher_lines l where l.pv_id = v.id) as has_lines
    from (values
      ('CLM-2612-061', 'TC-HPV-2612-292',  1,  1,   3500::bigint, false),
      ('CLM-2612-060', 'TC-HPV-2612-292',  2,  4,   7900, false),
      ('CLM-2612-059', 'TC-HPV-2612-292',  5,  9, 135200, false),
      ('CLM-2612-057', 'TC-HPV-2612-292', 10, 17, 192800, false),
      ('CLM-2612-058', 'TC-HPV-2612-292', 18, 34, 195200, false),
      ('CLM-2612-056', 'TC-HPV-2612-292', 35, 40,  44330, false),
      ('CLM-2611-127', 'TC-HPV-2612-292', 41, 43,  41520, false),
      ('CLM-2611-126', 'TC-HPV-2612-292', 44, 44,  19622, false),
      ('CLM-2612-035', 'TC-HPV-2612-288',  1, 17, 217788, true)
    ) as w (claim_no, pv_no, from_line, to_line, sen, on_head)
    left join staff_receipts x on x.company_id = co and x.receipt_no = w.claim_no
    left join purchase_orders p on p.id = x.purchase_order_id
    left join payment_vouchers v on v.company_id = co and v.pv_number = w.pv_no
    order by w.pv_no, w.from_line
  loop
    select count(*), sum(l.amount_sen) into n, comes_to from payment_voucher_lines l
    where l.pv_id = r.pv_id and l.line_no between r.from_line and r.to_line and l.payment_request_id is null
      and (l.staff_receipt_id is null or exists (select 1 from staff_receipts y where y.id = l.staff_receipt_id and y.receipt_no = any(claims)));
    if r.total_sen is distinct from r.pays_sen or r.has_lines <> r.pays_lines or r.head_request is not null
      or r.head_claim is distinct from (case when r.on_head then r.claim_id end)
      or n <> r.to_line - r.from_line + 1 or comes_to is distinct from r.sen then
      raise exception '0497: % does not pay % RM % on lines % to % any more; look at it first; nothing changed', r.pv_no, r.claim_no,
        to_char(r.sen / 100.0, 'FM999,990.00'), r.from_line, r.to_line;
    end if;
    update payment_voucher_lines set staff_receipt_id = r.claim_id
    where pv_id = r.pv_id and line_no between r.from_line and r.to_line and staff_receipt_id is distinct from r.claim_id;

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
      raise exception '0497: % is on %, not only on %; look at it first; nothing changed', r.claim_no, held, r.pv_no;
    end if;
    if exists (select 1 from staff_receipt_lines l where l.receipt_id = r.claim_id
               and (l.purchase_order_id is not null or l.maintenance_issue_id is not null))
      or exists (select 1 from staff_receipt_recoveries q where q.receipt_id = r.claim_id) then
      raise exception '0497: a line of % names a PO or a job, or an owner is charged for it; look at it first; nothing changed', r.claim_no;
    end if;

    if r.was_sen = r.sen and (
      select array_agg(row(l.department, l.sub_department_id, l.unit_id, l.project_id, l.account_code, l.amount_sen, l.description)::text order by l.sort)
      from staff_receipt_lines l where l.receipt_id = r.claim_id
    ) = (
      select array_agg(row(l.department, l.sub_department_id, l.unit_id, l.project_id, l.debit_account_code, l.amount_sen, l.description)::text order by l.line_no)
      from payment_voucher_lines l where l.pv_id = r.pv_id and l.line_no between r.from_line and r.to_line
    ) then
      raise notice '0497: % is right already', r.claim_no;
      continue;
    end if;

    delete from staff_receipt_lines where receipt_id = r.claim_id;
    insert into staff_receipt_lines (receipt_id, department, sub_department_id, unit_id, project_id, account_code, amount_sen, description, sort)
    select r.claim_id, l.department, l.sub_department_id, l.unit_id, l.project_id, l.debit_account_code, l.amount_sen, l.description,
      l.line_no - r.from_line
    from payment_voucher_lines l where l.pv_id = r.pv_id and l.line_no between r.from_line and r.to_line;
    update staff_receipts set amount_sen = r.sen, updated_at = now() where id = r.claim_id;
    done := done + 1;
    raise notice '0497: %, %, RM % -> RM %, % line(s) as on %', r.claim_no, coalesce(r.po_number, 'no PO'),
      to_char(r.was_sen / 100.0, 'FM999,990.00'), to_char(r.sen / 100.0, 'FM999,990.00'), n, r.pv_no;
  end loop;

  raise notice '0497: % claims written again from their vouchers', done;
end
$$;
