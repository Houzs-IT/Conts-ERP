-- 0466_touch_n_go_claim_amount: correct one checked petty cash claim from RM 610.00 to RM 576.20.
-- Finance, 10 Dec 2026, on Finance > Petty cash > "Cleaning — kept by YJ Worker ACC" (float booked to 315-0040 PETTY
-- CASH - YJ): "change the touch n go amount to RM576.20 as I cant correct the amount once checked, just this one".
--
-- The claim: handed in by LIM YEN JUN in December 2026, shop "Touch 'n Go", one line on PETROL,TOL & PARKING FEE,
-- RM 610.00, checked (not paid back, not written off). Checking it posted its journal (source CLM, the claim number):
-- debit the expense RM 610.00, credit 315-0040 RM 610.00. This fix moves all of it to RM 576.20 (57620 sen), in place:
--   staff_receipts.amount_sen        61000 -> 57620
--   staff_receipt_lines.amount_sen   61000 -> 57620   (its only line)
--   journal_entry_lines              the debit leg and the 315-0040 credit leg, 61000 -> 57620
--   journal_entries.total_*_sen      61000 -> 57620
-- No account, date, department, project or unit moves. The float's balance and the ledger each come out RM 33.80 less
-- spent. Nothing else is touched. The float balance follows by itself (it is worked out from the claims), and so does
-- the next top-up (the float amount less that balance). A top-up voucher already approved stays as paid: the float then
-- holds RM 33.80 more and the next top-up is that much smaller. One not yet approved stops this fix (cancel it first).
--
-- Pre-checks: exactly one claim matches (December, checked, Touch 'n Go, RM 610.00, on the 315-0040 float, no payback
-- voucher, no write-off, no owner recovery); it has exactly one line of RM 610.00; its journal is the one it names, CLM,
-- posted, not reversed, with exactly two lines as above, and no other CLM journal names the claim. Anything else stops it
-- and changes nothing. Run again after it is done, it changes nothing; on an empty database it does nothing.
--
-- REVERSAL: the same four updates back from 57620 to 61000 (the claim number is printed by the notice).
--
-- APPLY: production through the GitHub workflow "Apply migrations to production" with only=0466, dry run first.
-- Afterwards it moves to docs/data-fixes with an APPLIED header, like 0439.
set local search_path = scm, public, extensions;
set local lock_timeout = '5s';

do $$
declare
  rid uuid;
  rno text;
  jid uuid;
  n integer;
  done_n integer;
begin
  if to_regclass('scm.staff_receipts') is null then
    raise notice '0466: no staff_receipts table (an empty database): nothing to do';
    return;
  end if;

  -- Already done by this fix: the claim at RM 576.20 with its journal at RM 576.20.
  select count(*) into done_n
    from staff_receipts r join petty_cash_floats f on f.id = r.float_id
    join journal_entries j on j.id = r.je_id
   where f.account_code = '315-0040' and r.status = 'CHECKED' and r.receipt_no like 'CLM-2612-%'
     and r.vendor_name ilike 'touch%n%go%' and r.amount_sen = 57620 and j.total_debit_sen = 57620;

  select count(*) into n
    from staff_receipts r join petty_cash_floats f on f.id = r.float_id
   where f.account_code = '315-0040' and r.status = 'CHECKED' and r.receipt_no like 'CLM-2612-%'
     and r.vendor_name ilike 'touch%n%go%' and r.amount_sen = 61000;
  if n = 0 and done_n = 1 then
    raise notice '0466: already done by this fix: nothing to do';
    return;
  end if;
  if n = 0 then
    raise notice '0466: no checked RM 610.00 Touch ''n Go claim on the 315-0040 float: nothing to do';
    return;
  end if;
  if n <> 1 then raise exception '0466: % claims match, expected one; nothing changed', n; end if;

  select r.id, r.receipt_no, r.je_id into rid, rno, jid
    from staff_receipts r join petty_cash_floats f on f.id = r.float_id
   where f.account_code = '315-0040' and r.status = 'CHECKED' and r.receipt_no like 'CLM-2612-%'
     and r.vendor_name ilike 'touch%n%go%' and r.amount_sen = 61000;

  if exists (select 1 from staff_receipts where id = rid and (payback_pv_id is not null or writeoff_je_id is not null)) then
    raise exception '0466: % is paid back or written off; nothing changed', rno;
  end if;
  -- A top-up voucher not yet approved was worked out at RM 610.00 for this claim: cancel it and top up again after.
  if exists (select 1 from staff_receipts r join payment_vouchers v on v.id = r.topup_pv_id where r.id = rid and v.status = 'DRAFT') then
    raise exception '0466: % is on a top-up voucher not yet approved; cancel that voucher first; nothing changed', rno;
  end if;
  if exists (select 1 from staff_receipt_recoveries where receipt_id = rid) then
    raise exception '0466: % has an owner recovery; nothing changed', rno;
  end if;
  if (select count(*) from staff_receipt_lines where receipt_id = rid) <> 1
     or not exists (select 1 from staff_receipt_lines where receipt_id = rid and amount_sen = 61000) then
    raise exception '0466: % is not one line of RM 610.00; nothing changed', rno;
  end if;

  if jid is null or not exists (select 1 from journal_entries where id = jid and source_type = 'CLM' and source_doc_no = rno
                                   and posted and not reversed and total_debit_sen = 61000 and total_credit_sen = 61000) then
    raise exception '0466: % has no posted, unreversed CLM journal of RM 610.00; nothing changed', rno;
  end if;
  if (select count(*) from journal_entries where source_doc_no = rno and source_type like 'CLM%') <> 1 then
    raise exception '0466: % has more than one CLM journal; nothing changed', rno;
  end if;
  if (select count(*) from journal_entry_lines where journal_entry_id = jid) <> 2
     or (select count(*) from journal_entry_lines where journal_entry_id = jid and debit_sen = 61000 and credit_sen = 0) <> 1
     or (select count(*) from journal_entry_lines where journal_entry_id = jid and account_code = '315-0040' and debit_sen = 0 and credit_sen = 61000) <> 1 then
    raise exception '0466: the journal of % is not one RM 610.00 debit and one RM 610.00 credit to 315-0040; nothing changed', rno;
  end if;

  update staff_receipts set amount_sen = 57620, updated_at = now() where id = rid and amount_sen = 61000;
  update staff_receipt_lines set amount_sen = 57620 where receipt_id = rid and amount_sen = 61000;
  update journal_entry_lines set debit_sen = 57620 where journal_entry_id = jid and debit_sen = 61000 and credit_sen = 0;
  update journal_entry_lines set credit_sen = 57620 where journal_entry_id = jid and account_code = '315-0040' and credit_sen = 61000;
  update journal_entries set total_debit_sen = 57620, total_credit_sen = 57620 where id = jid;

  -- After: claim, line and journal all at RM 576.20, the journal balanced.
  if (select amount_sen from staff_receipts where id = rid) <> 57620
     or (select sum(amount_sen) from staff_receipt_lines where receipt_id = rid) <> 57620
     or (select sum(debit_sen) from journal_entry_lines where journal_entry_id = jid) <> 57620
     or (select sum(credit_sen) from journal_entry_lines where journal_entry_id = jid) <> 57620 then
    raise exception '0466: not done as planned for %', rno;
  end if;
  raise notice '0466: % corrected from RM 610.00 to RM 576.20 (claim, line and journal)', rno;
end $$;
