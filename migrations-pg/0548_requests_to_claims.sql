-- 0548_requests_to_claims: 21 payment requests of 22 Dec 2026 become claims, paid back to Lim Wei Liang. Finance, 28 Dec
-- 2026: "can you move all these to under claims as well?"; to the 21, to him, to the account named: "Yes, move all 21".
--
-- Why: he had paid the shops, and the requester, who hands claims in for him, sent these as payment requests, so finance
-- would have paid the shops. Each note says it is for his claim. No screen turns a request into a claim.
--
-- What changes, company 1 only. For each request a claim is made as the claim form makes one (conts/my-claims-routes.ts
-- handInHandler): the same asker, amount, shop, PO, note, lines and papers, spent on the day it was asked for, handed in and
-- waiting for finance, paid back by transfer. The account is the one on the claims the same person has waiting for him now;
-- its number is read here and written nowhere else. The request is then Closed, its reason naming the claim: a withdrawn
-- one could be changed and sent again, and paid beside the claim. Nothing is posted and no voucher is made.
--
-- Left as it is, and named in the log: a request that no longer waits for payment, comes to another amount than on the
-- list, does not name him in its note, is on a voucher or an AP invoice, has a cost an owner pays back, or whose PO a claim
-- already pays. It stops, and nothing changes, unless exactly one account fits. On an empty database it does nothing.
-- A one-off change of production rows: once applied it moves to docs/data-fixes.
--
-- REVERSAL, while a claim is handed in only: delete the claims the log names (their lines and files go with them, not the
-- papers in storage, which the request still names) and put their requests back to SUBMITTED with reason, decided_by and
-- decided_at null.
set local search_path = scm, public, extensions;
set local lock_timeout = '5s';

do $$
declare
  co constant bigint := 1;
  who constant text := 'migration 0548';
  account_ends constant text := '3445';
  bank record;
  r record;
  claim uuid;
  claim_no text;
  series text;
  last_no int;
  accounts_n int;
  found_n int;
  moved_n int := 0;
  moved_sen bigint := 0;
  made_sen bigint;
  log text := '';
  names text;
begin
  create temp table k0548_of (no text primary key, sen bigint not null) on commit drop;
  insert into k0548_of values
    ('PRQ-2612-509', 2540), ('PRQ-2612-510', 3780), ('PRQ-2612-512', 5553), ('PRQ-2612-513', 12864),
    ('PRQ-2612-514', 12119), ('PRQ-2612-515', 5880), ('PRQ-2612-516', 42148), ('PRQ-2612-518', 46266),
    ('PRQ-2612-519', 18980), ('PRQ-2612-520', 1186), ('PRQ-2612-522', 13415), ('PRQ-2612-523', 17218),
    ('PRQ-2612-524', 23585), ('PRQ-2612-525', 10512), ('PRQ-2612-526', 45039), ('PRQ-2612-527', 79798),
    ('PRQ-2612-528', 34806), ('PRQ-2612-529', 166770), ('PRQ-2612-530', 16669), ('PRQ-2612-531', 91827),
    ('PRQ-2612-532', 36121);

  /* Held until this is done, so no voucher or bill is made of one meanwhile. */
  perform 1 from payment_requests q join k0548_of k on k.no = q.request_no where q.company_id = co for update of q;
  create temp table k0548 on commit drop as
  select q.id, q.request_no, q.requester_user_id,
         case when q.status <> 'SUBMITTED' then 'is ' || q.status
              when q.amount_sen <> k.sen
                or q.amount_sen <> (select coalesce(sum(l.amount_sen), 0) from payment_request_lines l where l.request_id = q.id) then 'comes to another amount'
              when coalesce(q.note, '') !~* '\mliang' then 'does not name Mr Liang'
              when q.ap_invoice_id is not null
                or exists (select 1 from ap_invoices b where b.payment_request_id = q.id and b.status <> 'CANCELLED') then 'has an AP invoice'
              when exists (select 1 from payment_vouchers v where v.payment_request_id = q.id and v.status <> 'CANCELLED')
                or exists (select 1 from payment_voucher_lines l join payment_vouchers v on v.id = l.pv_id
                            where l.payment_request_id = q.id and v.status <> 'CANCELLED') then 'is on a voucher'
              when exists (select 1 from payment_request_recoveries o where o.request_id = q.id) then 'has a cost an owner pays back'
              when not exists (select 1 from payment_request_files f where f.request_id = q.id) then 'has no paper'
              when exists (select 1 from staff_receipts s left join staff_receipt_lines l on l.receipt_id = s.id
                            where s.company_id = co and s.status not in ('REJECTED', 'REPAID', 'WRITTEN_OFF', 'REPLACED')
                              and q.purchase_order_id in (s.purchase_order_id, l.purchase_order_id)) then 'has a claim on its PO already'
         end as why
    from payment_requests q join k0548_of k on k.no = q.request_no
   where q.company_id = co;
  select count(*) into found_n from k0548;
  if found_n = 0 then
    raise notice '0548: none of the requests is there (an empty database): nothing to do';
    return;
  end if;

  if exists (select 1 from k0548 where why is null) then
    select count(distinct s.payee_account_no) into accounts_n from staff_receipts s
     where s.company_id = co and s.status = 'HANDED_IN' and s.payee_account_no like '%' || account_ends
       and regexp_replace(s.payee_account_name, '\s', '', 'g') ilike 'limweiliang'
       and s.submitter_user_id in (select requester_user_id from k0548);
    if accounts_n <> 1 then
      raise exception '0548: % accounts ending % on his waiting claims, not one; nothing changed', accounts_n, account_ends;
    end if;
    select s.payee_bank_name as name, s.payee_account_no as no into bank from staff_receipts s
     where s.company_id = co and s.status = 'HANDED_IN' and s.payee_account_no like '%' || account_ends
       and regexp_replace(s.payee_account_name, '\s', '', 'g') ilike 'limweiliang'
       and s.submitter_user_id in (select requester_user_id from k0548)
     order by s.created_at desc limit 1;
  end if;

  for r in
    select q.*, (q.created_at at time zone 'Asia/Kuala_Lumpur')::date as asked_on
      from payment_requests q join k0548 k on k.id = q.id where k.why is null order by q.request_no
  loop
    /* The next claim number of its month, from the engine's own counter (scm/lib/doc-no.ts). */
    series := 'CLM-' || to_char(r.asked_on, 'YYMM');
    select coalesce(max(substring(s.receipt_no from '-(\d+)$')::int), 0) into last_no
      from staff_receipts s where s.company_id = co and s.receipt_no ~ ('^' || series || '-\d+$');
    claim_no := series || '-' || lpad(next_doc_no_n(series, last_no)::text, 3, '0');
    claim := gen_random_uuid();

    insert into staff_receipts (id, company_id, receipt_no, submitter_user_id, spend_date, amount_sen, vendor_name, note, status, source,
                                payee_bank_name, payee_account_no, payee_account_name, supplier_id, purchase_order_id,
                                bill_no, bill_no_key, bill_date, bill_items, official_doc, official_doc_note, official_doc_at, official_doc_by)
    values (claim, co, claim_no, r.requester_user_id, r.asked_on, r.amount_sen, left(r.payee_name, 200),
            left(concat_ws(' · ', r.note, 'was ' || r.request_no), 500), 'HANDED_IN', 'engine',
            bank.name, bank.no, 'Lim Wei Liang', r.supplier_id, r.purchase_order_id,
            r.bill_no, r.bill_no_key, r.bill_date, r.bill_items, r.official_doc, r.official_doc_note, r.official_doc_at, r.official_doc_by);
    insert into staff_receipt_lines (receipt_id, department, sub_department_id, unit_id, maintenance_issue_id, project_id, account_code, amount_sen, description, sort)
    select claim, l.department, l.sub_department_id, l.unit_id, l.maintenance_issue_id, l.project_id, l.account_code, l.amount_sen, l.description, l.sort
      from payment_request_lines l where l.request_id = r.id;
    insert into staff_receipt_files (receipt_id, r2_key, file_name, mime, byte_size, official_doc)
    select claim, f.r2_key, f.file_name, f.mime, f.byte_size, f.official_doc
      from payment_request_files f where f.request_id = r.id order by f.created_at, f.id;
    update payment_requests set status = 'CLOSED', reason = 'Moved to claim ' || claim_no || ', paid back to Lim Wei Liang (finance, 28 Dec 2026)',
           decided_by = who, decided_at = now(), updated_at = now() where id = r.id;

    moved_n := moved_n + 1;
    moved_sen := moved_sen + r.amount_sen;
    log := log || ', ' || r.request_no || ' > ' || claim_no;
  end loop;

  select coalesce(sum(l.amount_sen), 0) into made_sen from staff_receipt_lines l join staff_receipts s on s.id = l.receipt_id
    join payment_requests q on q.company_id = co and q.decided_by = who and q.reason like 'Moved to claim ' || s.receipt_no || ',%'
   where s.company_id = co and q.id in (select id from k0548 where why is null);
  if made_sen <> moved_sen then
    raise exception '0548: the claims come to % sen and the requests to %; nothing changed', made_sen, moved_sen;
  end if;
  raise notice '0548: % of 21 requests are claims now, % sen: %', moved_n, moved_sen, coalesce(nullif(substr(log, 3), ''), 'none');
  select string_agg(request_no || ' ' || why, ', ' order by request_no) into names from k0548 where why is not null;
  raise notice '0548: left as they are: %; not found: %', coalesce(names, 'none'), 21 - found_n;
end $$;
