-- 0565_liang_claims_to_petty_cash: 40 claims waiting to be paid back to Lim Wei Liang, RM 33,803.97, go to his petty cash.
-- Finance, 29 Dec 2026: "prepare the move for Mr Liang's 40 claims", then "Yes, move all 40".
--
-- Why: he holds cash of the company already (account 315-0080), so these are spent from it and only what is missing is sent
-- to him, by a top-up. A claim's petty cash is fixed when it is handed in, and no button changes it.
--
-- FIRST, on the Petty cash page: his float is opened on 315-0080 with the cash he holds now. That cash cannot be changed
-- once a claim is on the float, so this stops while there is no open float on 315-0080, or it started with no cash.
--
-- What changes, company 1 only, on the claims listed: the float is set, and the bank account to pay is cleared, as on a
-- claim handed in to a petty cash. They wait for a check as before. No amount, date, line, PO or paper changes, nothing is
-- posted and no voucher is made; each check books its claim.
--
-- Left as it is, and named in the log: a claim that no longer waits for a check (rejected, checked), is on a petty cash
-- already, comes to another amount than on the list, is for another person, or is on a voucher. His other waiting claims,
-- not on the list, are named too and not touched. It stops, and nothing changes, if a top-up of the float is made or asked
-- for. On an empty database, or once done, it does nothing.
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
  create temp table k0565_of (no text primary key, sen bigint not null) on commit drop;
  insert into k0565_of values
    ('CLM-2611-129', 105300), ('CLM-2611-130', 113000), ('CLM-2611-131', 1500), ('CLM-2611-132', 5000),
    ('CLM-2611-133', 71000), ('CLM-2612-094', 40217), ('CLM-2612-099', 55000), ('CLM-2612-102', 210000),
    ('CLM-2612-109', 2540), ('CLM-2612-110', 3780), ('CLM-2612-111', 5553), ('CLM-2612-112', 12864),
    ('CLM-2612-113', 12119), ('CLM-2612-114', 5880), ('CLM-2612-115', 42148), ('CLM-2612-116', 46266),
    ('CLM-2612-117', 18980), ('CLM-2612-118', 1186), ('CLM-2612-119', 13415), ('CLM-2612-120', 17218),
    ('CLM-2612-121', 23585), ('CLM-2612-122', 10512), ('CLM-2612-123', 45039), ('CLM-2612-124', 79798),
    ('CLM-2612-125', 34806), ('CLM-2612-126', 166770), ('CLM-2612-127', 16669), ('CLM-2612-130', 35067),
    ('CLM-2612-131', 1192), ('CLM-2612-132', 1446), ('CLM-2612-133', 1273), ('CLM-2612-134', 25301),
    ('CLM-2612-135', 485003), ('CLM-2612-139', 873860), ('CLM-2612-141', 425810), ('CLM-2612-142', 41600),
    ('CLM-2612-143', 41600), ('CLM-2612-145', 163400), ('CLM-2612-146', 93200), ('CLM-2612-147', 31500);

  perform 1 from staff_receipts r join k0565_of k on k.no = r.receipt_no
   where r.company_id = co and r.status = 'HANDED_IN' and r.float_id is null for update of r;
  if not found then
    raise notice '0565: none of the claims waits to be paid back (an empty database, or moved already): nothing to do';
    return;
  end if;

  select count(*) into floats_n from petty_cash_floats f where f.company_id = co and f.active and f.account_code = account;
  if floats_n <> 1 then
    raise exception '0565: % open petty cash floats on %, not one: open his float first; nothing changed', floats_n, account;
  end if;
  select * into fl from petty_cash_floats f where f.company_id = co and f.active and f.account_code = account for update;
  if fl.opening_sen <= 0 then
    raise exception '0565: the float on % started with no cash: put in the cash he holds first; nothing changed', account;
  end if;
  if exists (select 1 from payment_vouchers v where v.petty_cash_float_id = fl.id and v.status <> 'CANCELLED')
     or exists (select 1 from payment_requests q where q.company_id = co and q.source_key like 'pettycash-topup:' || fl.id || ':%'
                 and q.status not in ('REJECTED', 'WITHDRAWN')) then
    raise exception '0565: a top-up of the float is made or asked for already; nothing changed';
  end if;

  create temp table k0565 on commit drop as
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
    from staff_receipts r join k0565_of k on k.no = r.receipt_no where r.company_id = co;

  update staff_receipts r set float_id = fl.id, payee_bank_name = null, payee_account_no = null, payee_account_name = null, updated_at = now()
    from k0565 k where k.id = r.id and k.why is null;

  select count(*), coalesce(sum(amount_sen), 0), string_agg(receipt_no, ', ' order by receipt_no) into moved_n, moved_sen, names from k0565 where why is null;
  raise notice '0565: % of 40 claims, RM %, moved to the petty cash on %: %', moved_n, to_char(moved_sen / 100.0, 'FM999,999,990.00'), account, coalesce(names, 'none');
  raise notice '0565: the float started with RM %, so it stands at RM % and a top-up to RM % is RM %',
    to_char(fl.opening_sen / 100.0, 'FM999,999,990.00'), to_char((fl.opening_sen - moved_sen) / 100.0, 'FM999,999,990.00'),
    to_char(fl.float_sen / 100.0, 'FM999,999,990.00'), to_char(greatest(fl.float_sen - fl.opening_sen + moved_sen, 0) / 100.0, 'FM999,999,990.00');
  select string_agg(receipt_no || ' ' || why, ', ' order by receipt_no) into names from k0565 where why is not null;
  raise notice '0565: left as they are: %; not found: %', coalesce(names, 'none'), 40 - (select count(*) from k0565);
  select string_agg(r.receipt_no || ' RM ' || to_char(r.amount_sen / 100.0, 'FM999,999,990.00'), ', ' order by r.receipt_no) into names
    from staff_receipts r
   where r.company_id = co and r.status = 'HANDED_IN' and r.float_id is null and r.payback_pv_id is null
     and regexp_replace(coalesce(r.payee_account_name, ''), '\s', '', 'g') ilike 'limweiliang'
     and r.receipt_no not in (select no from k0565_of);
  raise notice '0565: also waiting for him, not on the list and not touched: %', coalesce(names, 'none');
end $$;
