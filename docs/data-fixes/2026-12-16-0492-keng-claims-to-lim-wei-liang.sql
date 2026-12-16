-- APPLIED to production on 16 Dec 2026 (16:26 Malaysian time) as migration 0492_keng_claims_to_lim_wei_liang
-- (migrate-production.yml, --only=0492_keng_claims_to_lim_wei_liang, the dry run first), after #1784 was merged and with
-- #1782 live. Kept here, not in migrations-pg: a one-off change of production rows; public.pos_migrations keeps its row.
-- The run ended green ("Applied 1."). It said of each of the seven "paid back by finance to LIM WEI LIANG", of CLM-2612-056
-- also "(JE-2612-0486 reversed by JE-2612-0488)", and "7 claims, RM 6,204.50, moved from petty cash to finance".
-- Confirmed before it ran: chew, 16 Dec 2026, "7 张都是": Mr Lim paid for all seven, the two LALAMOVE ones included.
-- Checked after (read only): the seven are off the float, waiting for finance, each to the account saved for Mr Lim, with
-- their POs, amounts, lines and photos as they were and no voucher; no one else's claim changed. JE-2612-0486 and
-- JE-2612-0488 name each other and net to nothing on 900-P005 and 315-0070. The float is FONG's 21 checked claims,
-- RM 1,087.70, at -87.70, so a top-up is RM 1,087.70.
-- Live: Payment requests, Claims lists the seven as LIM WEI LIANG, "William's saved account"; Petty cash shows Property
-- Management at -RM 87.70 with nothing waiting for a check.
-- 0492_keng_claims_to_lim_wei_liang: KENG's seven claims for POs leave the Property Management petty cash and are paid
-- back by finance's transfer to Mr Lim Wei Liang, who paid for them. chew, 16 Dec 2026: "帮我检查为什么会跑过去", "keng 也是
-- 帮让submit的， 所以会需要放别人的户口哦", "要 claim to mr lim wei liang".
--
-- Why: My claims started every claim on "Petty cash", so on 16 Dec 2026 these went to KENG's department's float (kept by
-- FONG, RM 1,000.00, booked to 315-0070 "LALAMOVE - FOONG"). What is on a PO is not bought with petty cash (FINANCE-SOP
-- 6), and the money spent was Mr Lim's. No button moves a claim from a float to finance, or undoes a check. #1782 starts
-- such a claim on finance's transfer and lets it name who is paid.
--
-- On production on 16 Dec 2026 at 16:01 (read only), seven claims, RM 6,204.50, each for one PO with one line on Company:
--   CLM-2611-127  30 Nov  TC-PO-2612-095  LALAMOVE                        415.20  waiting for a check
--   CLM-2612-056  14 Dec  TC-PO-2612-093  LALAMOVE                        443.30  checked by Xuen Li on 16 Dec: JE-2612-0486,
--                                                                                 900-P005 443.30 to 315-0070
--   CLM-2612-057  14 Dec  TC-PO-2612-094  ENOCH BUILDING MATERIALS      1,928.00  waiting for a check
--   CLM-2612-058  13 Dec  TC-PO-2612-096  ZHAO LONG (M) TRADING         1,952.00  waiting for a check
--   CLM-2612-059  14 Dec  TC-PO-2612-097  STAR LED CONCEPT              1,352.00  waiting for a check
--   CLM-2612-060  14 Dec  TC-PO-2612-098  STAR LED CONCEPT                 79.00  waiting for a check
--   CLM-2612-061  14 Dec  TC-PO-2612-099  STAR LED CONCEPT                 35.00  waiting for a check
-- Nothing was paid on any of them: no top-up, voucher, petty cash entry or owner's charge, and no other claim or payment
-- request names their POs.
--
-- What it changes, on those still on that float:
--   1. The claim leaves the float (float_id null) and is paid to the account saved for Mr Lim, who is "William" on the
--      staff list (scm.staff_bank_details, checked by finance). The number is copied inside the database and never
--      written here or in a notice. The name on it is LIM WEI LIANG, as on CLM-2611-007, which has the same number.
--   2. One already checked is undone first, as the engine does it (acc/engine.ts reverseJournal): its entry is reversed
--      by a new one on the same day with the sides swapped, and the claim waits again. The voucher that pays it books the
--      cost, as for every claim finance pays; left as it was, the cost would be booked twice. The account finance chose
--      stays on the line.
-- Amounts, dates, POs, lines, photos and claim numbers stay. The float's balance goes from -6,292.20 to -87.70, which is
-- FONG's own claims only.
--
-- It stops, changing nothing, if one of them has been topped up, put on a voucher, written off or repaid; if a top-up of
-- this float has been raised or asked for, because it is worked out from every claim on the float, checked or not, and
-- would pay FONG for these too (RM 7,292.20 today); if Mr Lim's saved account is not there, not checked by finance, or no
-- longer the one on CLM-2611-007; or if a checked claim's entry is not the one its check posted. One that KENG has deleted
-- or finance has rejected is left as it is. An empty database, or one where they have moved already, is left alone; run
-- again after it is done, it does nothing.
--
-- REVERSAL (CLM-2612-056 is then checked again on the Petty cash page, which books it):
--   update scm.staff_receipts set float_id = '822a1f5b-d145-4753-a471-2c632bad731a', payee_bank_name = null,
--     payee_account_no = null, payee_account_name = null, updated_at = now()
--   where company_id = 1 and receipt_no in (<the claims in the notices>) and float_id is null and status = 'HANDED_IN'
--     and payback_pv_id is null;
--
-- APPLY: production through the GitHub workflow "Apply migrations to production" with
-- only=0492_keng_claims_to_lim_wei_liang, dry run first, after #1782 is live: finance's list and the voucher then name who
-- is paid. Afterwards it moves to docs/data-fixes with an APPLIED header, like 0450a.
set local search_path = scm, public, extensions;
set local lock_timeout = '5s';

do $$
declare
  co constant bigint := 1;
  keng constant text := 'bbff0ef4-a67e-4878-b232-0d96526d390a';
  lim constant text := 'dc1173a0-e25a-4de1-9e4e-cb98ba25d13e';      -- Mr Lim Wei Liang, "William" on the staff list
  lim_name constant text := 'LIM WEI LIANG';
  fl constant uuid := '822a1f5b-d145-4753-a471-2c632bad731a';       -- Property Management, kept by FONG, 315-0070
  nos constant text[] := array['CLM-2611-127', 'CLM-2612-056', 'CLM-2612-057', 'CLM-2612-058', 'CLM-2612-059',
                               'CLM-2612-060', 'CLM-2612-061'];
  bank staff_bank_details%rowtype;
  je journal_entries%rowtype;
  contra uuid;
  contra_no text;
  series text;
  seq int;
  booked text;
  bad text;
  moved text[] := '{}';
  sen bigint := 0;
  r record;
begin
  perform 1 from staff_receipts x
  where x.company_id = co and x.receipt_no = any(nos) and x.submitter_user_id = keng and x.float_id = fl for update;
  if not found then
    raise notice '0492: none of the seven claims is on the float (an empty database, or moved already): nothing to do';
    return;
  end if;

  -- Waiting or checked, with nothing paid on it. A rejected one is nobody's to pay and stays.
  select string_agg(x.receipt_no || ' (' || x.status || ')', ', ' order by x.receipt_no) into bad
  from staff_receipts x
  where x.company_id = co and x.receipt_no = any(nos) and x.submitter_user_id = keng and x.float_id = fl
    and x.status <> 'REJECTED'
    and (x.status not in ('HANDED_IN', 'CHECKED')
      or x.topup_pv_id is not null or x.payback_pv_id is not null or x.writeoff_je_id is not null
      or exists (select 1 from petty_cash_events e where e.receipt_id = x.id)
      or exists (select 1 from payment_vouchers v where v.staff_receipt_id = x.id and v.status <> 'CANCELLED')
      or exists (select 1 from payment_voucher_lines l join payment_vouchers v on v.id = l.pv_id
                 where l.staff_receipt_id = x.id and v.status <> 'CANCELLED'));
  if bad is not null then
    raise exception '0492: money has moved on %; look at it first; nothing changed', bad;
  end if;

  if exists (select 1 from payment_vouchers v where v.petty_cash_float_id = fl and v.status <> 'CANCELLED')
    or exists (select 1 from payment_requests q where q.company_id = co and q.source_key like 'pettycash-topup:' || fl || ':%'
               and q.status not in ('REJECTED', 'WITHDRAWN')) then
    raise exception '0492: a top-up of this float has been raised or asked for, with these claims in it; nothing changed';
  end if;

  select * into bank from staff_bank_details b where b.company_id = co and b.user_id = lim;
  if not found or bank.checked_at is null or bank.account_no !~ '^[0-9]{5,30}$' or trim(bank.bank_name) = '' then
    raise exception '0492: Mr Lim''s account is not saved, or finance has not checked it; nothing changed';
  end if;
  if not exists (select 1 from staff_receipts x where x.company_id = co and x.receipt_no = 'CLM-2611-007'
                 and upper(trim(x.payee_account_name)) = lim_name and x.payee_account_no = bank.account_no) then
    raise exception '0492: Mr Lim''s saved account is not the one on CLM-2611-007; look at it first; nothing changed';
  end if;

  for r in
    select x.id, x.receipt_no, x.status, x.amount_sen, x.je_id, p.po_number
    from staff_receipts x left join purchase_orders p on p.id = x.purchase_order_id
    where x.company_id = co and x.receipt_no = any(nos) and x.submitter_user_id = keng and x.float_id = fl
      and x.status in ('HANDED_IN', 'CHECKED')
    order by x.receipt_no
  loop
    booked := '';
    if r.status = 'CHECKED' then
      select * into je from journal_entries j
      where j.id = r.je_id and j.company_id = co and j.source_type = 'CLM' and j.source_doc_no = r.receipt_no
        and j.posted and not j.reversed and j.total_debit_sen = r.amount_sen for update;
      if not found or exists (select 1 from journal_entries j where j.company_id = co and j.source_type = 'CLM'
                              and j.source_doc_no = r.receipt_no and not j.reversed and j.id <> r.je_id) then
        raise exception '0492: the entry of % is not the one its check posted; nothing changed', r.receipt_no;
      end if;
      series := 'JE-' || to_char(je.entry_date, 'YYMM');
      select next_doc_no_n(series, coalesce(max(substring(j.je_no from '[0-9]+$')::int), 0)) into seq
      from journal_entries j where j.je_no like series || '-%';
      contra_no := series || '-' || lpad(seq::text, greatest(4, length(seq::text)), '0');
      insert into journal_entries (company_id, je_no, entry_date, source_type, source_doc_no, narration,
        total_debit_sen, total_credit_sen, reversed_by_je)
      values (co, contra_no, je.entry_date, 'CLM_REVERSAL', r.receipt_no,
        'Reversal of ' || je.je_no || ': ' || r.receipt_no || ' is paid back by finance, not from petty cash',
        je.total_debit_sen, je.total_credit_sen, je.id)
      returning id into contra;
      insert into journal_entry_lines (company_id, journal_entry_id, line_no, account_code, debit_sen, credit_sen,
        party_type, party_code, party_name, notes, department, project_id, unit_id, sub_department_id)
      select co, contra, row_number() over (order by l.line_no), l.account_code, l.credit_sen, l.debit_sen,
        l.party_type, l.party_code, l.party_name, trim('Reversal — ' || coalesce(l.notes, '')), l.department,
        l.project_id, l.unit_id, l.sub_department_id
      from journal_entry_lines l where l.journal_entry_id = je.id;
      update journal_entries set posted = true where id = contra;   -- trg_je_balanced refuses one that does not balance
      update journal_entries set reversed = true, reversed_by_je = contra where id = je.id;
      booked := ' (' || je.je_no || ' reversed by ' || contra_no || ')';
    end if;

    update staff_receipts set float_id = null, payee_bank_name = bank.bank_name, payee_account_no = bank.account_no,
      payee_account_name = lim_name, status = 'HANDED_IN', checked_at = null, checked_by = null, je_id = null,
      updated_at = now()
    where id = r.id;
    moved := moved || r.receipt_no;
    sen := sen + r.amount_sen;
    raise notice '0492: %, %, RM %: paid back by finance to %', r.receipt_no, coalesce(r.po_number, 'no PO'),
      to_char(r.amount_sen / 100.0, 'FM999,990.00'), lim_name || booked;
  end loop;

  raise notice '0492: % claims, RM %, moved from petty cash to finance', cardinality(moved),
    to_char(sen / 100.0, 'FM999,990.00');
  select string_agg(n, ', ' order by n) into bad from unnest(nos) n where n <> all(moved);
  if bad is not null then raise notice '0492: left as they are (deleted, rejected or moved already): %', bad; end if;
  select string_agg(x.receipt_no, ', ' order by x.receipt_no) into bad from staff_receipts x
  where x.company_id = co and x.submitter_user_id = keng and x.float_id = fl and x.receipt_no <> all(nos);
  if bad is not null then raise notice '0492: also KENG''s on this float, not in the list and not touched: %', bad; end if;
end
$$;
