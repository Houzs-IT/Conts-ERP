-- 0576_liang_two_claims_to_petty_cash: two more claims waiting to be paid back to Lim Wei Liang, RM 4,300.92, go to his
-- petty cash. Finance, 29 Dec 2026, with CLM-2612-148 and CLM-2611-134 on screen: "convert these to petty cash also".
--
-- They were handed in after the 40 that 0565 moved. A claim's petty cash is fixed when it is handed in, and no button
-- changes it.
--
-- What changes, company 1 only, on the two claims: the float is set, and the bank account to pay is cleared, as on a claim
-- handed in to a petty cash. They wait for a check as before. No amount, date, line, PO or paper changes, nothing is posted
-- and no voucher is made; each check books its claim.
--
-- Unlike 0565 it does not stop for a top-up made already: that voucher keeps its amount and the claims it covers, and is
-- short by these two. The log names it, so finance cancels it and presses Top up again, or tops up the rest later.
--
-- Left as it is, and named in the log: a claim that no longer waits for a check, is on a petty cash already, comes to
-- another amount, is for another person, or is on a voucher. On an empty database, or once done, it does nothing.
-- A one-off change of production rows: once applied it moves to docs/data-fixes.
--
-- REVERSAL, for the claims the log names, while each waits for a check: float_id null, and payee_bank_name,
-- payee_account_no and payee_account_name from his saved account (scm.staff_bank_details, "William" on the staff list).
set local search_path = scm, public, extensions;
set local lock_timeout = '5s';

do $$
declare
  co constant bigint := 1;
  account constant text := '315-0080';
  fl petty_cash_floats%rowtype;
  floats_n int;
  moved_n int;
  moved_sen bigint;
  names text;
begin
  create temp table k0576_of (no text primary key, sen bigint not null) on commit drop;
  insert into k0576_of values ('CLM-2611-134', 11912), ('CLM-2612-148', 418180);

  perform 1 from staff_receipts r join k0576_of k on k.no = r.receipt_no
   where r.company_id = co and r.status = 'HANDED_IN' and r.float_id is null for update of r;
  if not found then
    raise notice '0576: neither claim waits to be paid back (an empty database, or moved already): nothing to do';
    return;
  end if;

  select count(*) into floats_n from petty_cash_floats f where f.company_id = co and f.active and f.account_code = account;
  if floats_n <> 1 then
    raise exception '0576: % open petty cash floats on %, not one; nothing changed', floats_n, account;
  end if;
  select * into fl from petty_cash_floats f where f.company_id = co and f.active and f.account_code = account for update;

  create temp table k0576 on commit drop as
  select r.id, r.receipt_no, r.amount_sen,
         case when r.status <> 'HANDED_IN' then 'is ' || r.status
              when r.float_id is not null then 'is on a petty cash already'
              when r.amount_sen <> k.sen then 'comes to another amount'
              when regexp_replace(coalesce(r.payee_account_name, ''), '\s', '', 'g') not ilike 'limweiliang' then 'is for another person'
              when r.payback_pv_id is not null or r.topup_pv_id is not null
                or exists (select 1 from payment_vouchers v where v.staff_receipt_id = r.id and v.status <> 'CANCELLED')
                or exists (select 1 from payment_voucher_lines l join payment_vouchers v on v.id = l.pv_id
                            where l.staff_receipt_id = r.id and v.status <> 'CANCELLED') then 'is on a voucher'
         end as why
    from staff_receipts r join k0576_of k on k.no = r.receipt_no where r.company_id = co;

  update staff_receipts r set float_id = fl.id, payee_bank_name = null, payee_account_no = null, payee_account_name = null, updated_at = now()
    from k0576 k where k.id = r.id and k.why is null;

  select count(*), coalesce(sum(amount_sen), 0), string_agg(receipt_no, ', ' order by receipt_no) into moved_n, moved_sen, names from k0576 where why is null;
  raise notice '0576: % of 2 claims, RM %, moved to the petty cash on %: %', moved_n, to_char(moved_sen / 100.0, 'FM999,999,990.00'), account, coalesce(names, 'none');
  select string_agg(receipt_no || ' ' || why, ', ' order by receipt_no) into names from k0576 where why is not null;
  raise notice '0576: left as they are: %; not found: %', coalesce(names, 'none'), 2 - (select count(*) from k0576);
  select string_agg(v.pv_number || ' ' || v.status, ', ' order by v.pv_number) into names
    from payment_vouchers v where v.petty_cash_float_id = fl.id and v.status <> 'CANCELLED';
  raise notice '0576: top-ups of the float made before these two claims: %', coalesce(names, 'none');
end $$;
