-- APPLIED to production on 22 Dec 2026 (13:13 Malaysian time) as migration 0517_join_codes_move_receipt
-- (migrate-production.yml, --only, the dry run first, which had it as the only one pending), after #1865 was merged. Kept
-- here, not in migrations-pg: a one-off change of production rows; public.pos_migrations keeps its row. The run ended green:
-- "0517: 3 customer codes joined, OR-003030 moved to the contract's customer; 2 journals, 2 documents moved". Nothing to
-- publish: #1865 changed no code. Its fingerprint was read on production again just before the run: still the one checked.
-- Confirmed before it ran: the owner, 22 Dec 2026, to the fix as shown ("帮我改") and to merging #1865 ("合并").
-- Checked after (read only): one DMERGE journal (JE-2612-0685) and one RECLASS journal (JE-2612-0686), each two posted lines
-- dated 22 Dec 2026; the opening invoice and the opening credit on the kept codes; the three merged codes switched off and
-- holding nothing; the contracts as before. The Debtor ageing shows each of the two customers once and the receipt on the
-- contract's customer; its total and its difference to the books are as before.
-- 0517_join_codes_move_receipt: two renovation customers filed under more than one customer code are joined into the
-- contract's code, as 0516 joined three (the engine's customer merge, engine/backend/src/acc/debtor-merge.ts
-- mergeDebtors); and a receipt AutoCount booked to the catch-all renovation customer is moved to the customer whose
-- contract it paid. The owner, 22 Dec 2026, once both were checked on production: "帮我改".
--
-- Why, the codes: as with 0516, AutoCount kept the customer under a code of its own and the contract came over under
-- another, so the Debtor ageing shows one customer as two rows. The pairs, code merged -> code kept (the contract's):
--   301-M152 -> 301-J004  same name and unit. Its one document is AutoCount's opening invoice I-2603-098, which billed
--                         TC-SO-2603-008 whole when it was signed (the contract's amount, on the advance account AutoCount
--                         opened for it).
--   301-J003 -> 301-J004  the same name, and nothing on it.
--   301-M010 -> 301-M249  same name and unit. AutoCount's receipts for TC-SO-2511-001 are on 301-M010; what was paid over
--                         at go-live is its opening credit OR-004253.
--
-- Why, the receipt: AutoCount receipt OR-003030, before the books started, paid TC-SO-2603-008 but was entered under
-- 300-C001, the renovation customer AutoCount kept for receipts it had no customer for, and knocked off one of 300-C001's
-- invoices. The contract has no other paper: AutoCount billed nothing of it but the contract itself, and its project
-- shows no income. The contract counts the receipt as paid already (reno_so_contracts.autocount_received_sen, which the
-- owner's own collection list agrees with), but the customer's account does not: the contract's customer reads as owing
-- it, and 300-C001 as owing that much less.
--
-- What changes, company 1 only:
--   1. For each pair, as 0516 and mergeDebtors do it: what the merged code has on the ledger moves to the kept code in
--      one posted journal, source DMERGE, document "merged>kept", dated the day this runs (Malaysia), department shared
--      (only 301-M010 has ledger lines: two AutoCount journals of September 2026); its orders, invoices and customer
--      credits name the kept code; it is switched off.
--   2. One posted journal moves the receipt: source RECLASS, document OR-003030, dated the day this runs (Malaysia),
--      Dr 300-C001 on its control account, Cr the contract's customer (301-J004, after step 1) on its own, for what the
--      contract has as received from AutoCount. Its lines leave the department to the column's default, as the engine's
--      own move of money between two customers does (acc/rules.ts orderMoneyTransferLines).
-- Not a MANUAL journal: the engine refuses one on a control account (acc/engine.ts, control_account_manual) and its edit
-- page opens only those; this is the ledger's own correction, as a merge's DMERGE is. No paper changes for the receipt:
-- the opening invoices and credits stand for AutoCount's books at the documents' cut-over, which this does not touch
-- (acc/opening.ts openingCheck). Past the cut-over the Debtor ageing reads the ledger line by line, so it takes the two
-- lines as they are: a credit beside the contract customer's opening invoice, an item on 300-C001. Its total and its
-- difference to the books stay as they are; 300-0000 goes up and 301-0000 down by the same. No contract changes: what
-- each was paid before go-live is AutoCount's received figure, which stays.
--
-- It stops, and nothing changes, when a code is not there or is switched off, the codes of a pair are on different
-- control accounts, a code has been merged already, a contract is no longer on its kept code, 300-C001 or the contract's
-- customer is not on a customer control account, the contract has no received figure, the receipt has been moved
-- already or is more than the customer owes on its opening papers, or what was checked on production on 22 Dec 2026 has
-- moved since (one fingerprint: what the merged codes hold, the codes' names, the two contracts' figures, the opening
-- papers on the kept codes and on 300-C001, and that nothing names the receipt yet). On an empty database it does
-- nothing. A one-off change of production rows: once applied it moves to docs/data-fixes.
--
-- REVERSAL, in one transaction, while the documents it moved are as it left them:
--   update scm.sales_invoices s set debtor_code = d.code, debtor_name = d.name from scm.debtors d
--    where d.company_id = 1 and d.code = '301-M152' and s.company_id = 1 and s.debtor_code = '301-J004' and s.invoice_number = 'I-2603-098';
--   update scm.customer_credits set debtor_code = '301-M010'
--    where company_id = 1 and debtor_code = '301-M249' and source_type = 'OPENING' and source_doc_no = 'OR-004253';
--   update scm.debtors set is_active = true, updated_at = now() where company_id = 1 and code in ('301-M152', '301-J003', '301-M010');
--   delete from scm.journal_entry_lines where journal_entry_id in (select id from scm.journal_entries where company_id = 1
--     and ((source_type = 'DMERGE' and source_doc_no = '301-M010>301-M249') or (source_type = 'RECLASS' and source_doc_no = 'OR-003030')));
--   delete from scm.journal_entries where company_id = 1
--     and ((source_type = 'DMERGE' and source_doc_no = '301-M010>301-M249') or (source_type = 'RECLASS' and source_doc_no = 'OR-003030'));
set local search_path = scm, public, extensions;
set local lock_timeout = '5s';

do $$
declare
  co constant bigint := 1;
  -- What the codes held, on production, when this was written.
  written_for constant text := '3b976282f795bebb4a1c1b69b76cea5a';
  receipt_no constant text := 'OR-003030';
  paid_for constant text := 'TC-SO-2603-008';
  booked_to constant text := '300-C001';
  on_day constant date := (now() at time zone 'Asia/Kuala_Lumpur')::date;
  why text;
  is_now text;
  r record;
  sen bigint;
  owes bigint;
  series text;
  n int;
  made uuid;
  made_no text;
  from_name text;
  from_ctl text;
  to_code text;
  to_name text;
  to_ctl text;
  journals int := 0;
  documents int := 0;
begin
  create temp table k0517_of (merged text primary key, kept text not null, contract text not null) on commit drop;
  insert into k0517_of values
    ('301-M152', '301-J004', 'TC-SO-2603-008'),
    ('301-J003', '301-J004', 'TC-SO-2603-008'),
    ('301-M010', '301-M249', 'TC-SO-2511-001');

  if not exists (select 1 from debtors d where d.company_id = co
                    and d.code in (select merged from k0517_of union all select kept from k0517_of union all select booked_to)) then
    raise notice '0517: none of the codes is there (an empty database): nothing to do';
    return;
  end if;
  perform 1 from debtors d where d.company_id = co
     and d.code in (select merged from k0517_of union all select kept from k0517_of union all select booked_to) for update;

  select string_agg(p.merged || ' ' || p.why, '; ' order by p.merged) into why from (
    select t.merged, case
        when o.id is null then 'is not there'
        when k.id is null then 'goes into ' || t.kept || ', which is not there'
        when not coalesce(o.is_active, true) then 'is switched off'
        when not coalesce(k.is_active, true) then 'goes into ' || t.kept || ', which is switched off'
        when o.control_account is distinct from k.control_account then 'is on another control account than ' || t.kept
        when exists (select 1 from journal_entries j where j.company_id = co and j.source_type = 'DMERGE'
                        and not coalesce(j.reversed, false) and split_part(j.source_doc_no, '>', 1) in (t.merged, t.kept))
          then 'or ' || t.kept || ' has been merged already'
        when not exists (select 1 from mfg_sales_orders s where s.company_id = co and s.doc_no = t.contract and s.debtor_code = t.kept)
          then 'goes with ' || t.contract || ', which is no longer on ' || t.kept
      end as why
      from k0517_of t
      left join debtors o on o.company_id = co and o.code = t.merged
      left join debtors k on k.company_id = co and k.code = t.kept) p
   where p.why is not null;
  if why is not null then raise exception '0517: %. Nothing changed.', why; end if;

  select case
      when f.id is null then booked_to || ' is not there'
      when not coalesce(f.is_active, true) then booked_to || ' is switched off'
      when fa.account_code is null then booked_to || ' is not on a customer control account'
      when o.doc_no is null then paid_for || ' is not there'
      when ta.account_code is null then 'the customer of ' || paid_for || ' is not on a customer control account'
      when coalesce(k.autocount_received_sen, 0) <= 0 then paid_for || ' has no received figure from AutoCount'
      when exists (select 1 from journal_entries j where j.company_id = co and j.source_type = 'RECLASS'
                      and j.source_doc_no = receipt_no and not coalesce(j.reversed, false))
        then receipt_no || ' has been moved already'
    end
    into why
    from (select 1) one
    left join debtors f on f.company_id = co and f.code = booked_to
    left join accounts fa on fa.company_id = co and fa.account_code = f.control_account and fa.special_type = 'SDC'
    left join mfg_sales_orders o on o.company_id = co and o.doc_no = paid_for
    left join debtors t on t.company_id = co and t.code = o.debtor_code
    left join accounts ta on ta.company_id = co and ta.account_code = t.control_account and ta.special_type = 'SDC'
    left join reno_so_contracts k on k.company_id = co and k.so_doc_no = paid_for;
  if why is not null then raise exception '0517: %. Nothing changed.', why; end if;

  select md5(string_agg(f.x, ';' order by f.x collate "C")) into is_now from (
    select concat_ws('|', 'debtor', d.code, d.name, d.control_account) as x
      from debtors d where d.company_id = co
       and d.code in (select merged from k0517_of union all select kept from k0517_of union all select booked_to)
    union all
    select concat_ws('|', 'line', l.party_code, j.je_no, j.posted, coalesce(j.reversed, false), l.account_code, l.debit_sen, l.credit_sen)
      from journal_entry_lines l join journal_entries j on j.id = l.journal_entry_id
     where j.company_id = co and l.party_code in (select merged from k0517_of)
    union all
    select concat_ws('|', 'invoice', s.debtor_code, s.invoice_number, s.total_sen, coalesce(s.paid_sen, 0), s.status)
      from sales_invoices s where s.company_id = co and s.debtor_code in (select merged from k0517_of)
    union all
    select concat_ws('|', 'credit', c.debtor_code, c.source_type, c.source_doc_no, c.entry_date, c.amount_sen)
      from customer_credits c where c.company_id = co and c.debtor_code in (select merged from k0517_of)
    union all
    select concat_ws('|', 'order', s.debtor_code, s.doc_no)
      from mfg_sales_orders s where s.company_id = co and s.debtor_code in (select merged from k0517_of)
    union all
    select concat_ws('|', 'opening invoice', s.debtor_code, s.invoice_number, s.invoice_date, s.total_sen,
                     upper(coalesce(s.status::text, '')) in ('DRAFT', 'CANCELLED', 'VOID'))
      from sales_invoices s where s.company_id = co and s.opening_balance
       and s.debtor_code in (select kept from k0517_of union all select booked_to)
    union all
    select concat_ws('|', 'opening credit', c.debtor_code, c.source_doc_no, c.entry_date, c.amount_sen)
      from customer_credits c where c.company_id = co and c.source_type = 'OPENING'
       and c.debtor_code in (select kept from k0517_of union all select booked_to)
    union all
    select concat_ws('|', 'contract', k.so_doc_no, o.debtor_code, o.status, k.golive_contract_sen, k.billed_before_golive_sen,
                     k.autocount_received_sen)
      from reno_so_contracts k join mfg_sales_orders o on o.company_id = k.company_id and o.doc_no = k.so_doc_no
     where k.company_id = co and k.so_doc_no in (select contract from k0517_of)
    union all
    select concat_ws('|', 'names the receipt', 'journal', j.je_no)
      from journal_entries j where j.company_id = co
       and (j.source_doc_no like '%' || split_part(receipt_no, '-', 2) || '%' or j.narration like '%' || split_part(receipt_no, '-', 2) || '%')
    union all
    select concat_ws('|', 'names the receipt', 'invoice', s.invoice_number)
      from sales_invoices s where s.company_id = co and s.invoice_number like '%' || split_part(receipt_no, '-', 2) || '%'
    union all
    select concat_ws('|', 'names the receipt', 'credit', c.source_doc_no)
      from customer_credits c where c.company_id = co and c.source_doc_no like '%' || split_part(receipt_no, '-', 2) || '%') f;
  if is_now is distinct from written_for then
    raise exception '0517: what the codes hold is not what was checked (%): something moved since. Nothing changed.', is_now;
  end if;

  -- 1. The codes, one pair at a time, as 0516 joins them.
  for r in select t.merged, t.kept, o.id as merged_id, o.name as merged_name, k.name as kept_name
             from k0517_of t
             join debtors o on o.company_id = co and o.code = t.merged
             join debtors k on k.company_id = co and k.code = t.kept
            order by t.merged collate "C"
  loop
    -- Its balance on each account, read as v_gl_entries reads the ledger (posted entries), moves in one journal.
    create temp table k0517_moves on commit drop as
    select row_number() over (order by b.account_code collate "C")::int as i, b.account_code, b.bal
      from (select l.account_code, sum(l.debit_sen - l.credit_sen)::bigint as bal
              from journal_entry_lines l join journal_entries j on j.id = l.journal_entry_id
             where j.company_id = co and j.posted and l.party_code = r.merged
             group by l.account_code) b
     where b.bal <> 0;
    select coalesce(sum(abs(m.bal)), 0) into sen from k0517_moves m;
    if sen <> 0 then
      series := 'JE-' || to_char(on_day, 'YYMM');
      n := next_doc_no_n(series, (select coalesce(max(split_part(j.je_no, '-', 3)::int), 0) from journal_entries j
        where j.je_no ~ ('^' || series || '-[0-9]+$')));
      made_no := series || '-' || lpad(n::text, greatest(4, length(n::text)), '0');
      insert into journal_entries (company_id, je_no, entry_date, source_type, source_doc_no, narration, total_debit_sen,
                                   total_credit_sen, posted)
      values (co, made_no, on_day, 'DMERGE', r.merged || '>' || r.kept,
              left('Customer merge: ' || coalesce(r.merged_name, '') || ' ' || r.merged || ' into ' || r.kept, 500), sen, sen, false)
      returning id into made;
      -- As mergeDebtors writes them: for each account the line off the merged code, then the line onto the kept code.
      insert into journal_entry_lines (company_id, journal_entry_id, line_no, account_code, debit_sen, credit_sen,
                                       party_type, party_code, party_name, notes, department)
      select co, made, (m.i - 1) * 2 + s.side + 1, m.account_code,
             case when (m.bal > 0) = (s.side = 1) then abs(m.bal) else 0 end,
             case when (m.bal > 0) = (s.side = 1) then 0 else abs(m.bal) end,
             'CUSTOMER', case s.side when 0 then r.merged else r.kept end,
             case s.side when 0 then r.merged_name else r.kept_name end,
             'Customer ' || r.merged || ' merged into ' || r.kept, 'shared'
        from k0517_moves m cross join (values (0), (1)) s(side);
      update journal_entries set posted = true, posted_at = now() where id = made;
      journals := journals + 1;
    end if;
    drop table k0517_moves;

    update mfg_sales_orders set debtor_code = r.kept, debtor_name = r.kept_name where company_id = co and debtor_code = r.merged;
    get diagnostics n = row_count;
    documents := documents + n;
    update sales_invoices set debtor_code = r.kept, debtor_name = r.kept_name where company_id = co and debtor_code = r.merged;
    get diagnostics n = row_count;
    documents := documents + n;
    update customer_credits set debtor_code = r.kept where company_id = co and debtor_code = r.merged;
    get diagnostics n = row_count;
    documents := documents + n;
    update debtors set is_active = false, updated_at = now() where company_id = co and id = r.merged_id;
  end loop;

  -- 2. The receipt, to the contract's customer: no more than that customer owes on its opening papers, now on one code.
  select d.code, d.name, d.control_account into to_code, to_name, to_ctl
    from mfg_sales_orders s join debtors d on d.company_id = co and d.code = s.debtor_code
   where s.company_id = co and s.doc_no = paid_for;
  select d.name, d.control_account into from_name, from_ctl from debtors d where d.company_id = co and d.code = booked_to;
  select k.autocount_received_sen into sen from reno_so_contracts k where k.company_id = co and k.so_doc_no = paid_for;
  select coalesce((select sum(s.total_sen) from sales_invoices s
                    where s.company_id = co and s.debtor_code = to_code and s.opening_balance
                      and upper(coalesce(s.status::text, '')) not in ('DRAFT', 'CANCELLED', 'VOID')), 0)
       - coalesce((select sum(c.amount_sen) from customer_credits c
                    where c.company_id = co and c.debtor_code = to_code and c.source_type = 'OPENING'), 0)
    into owes;
  if owes < sen then
    raise exception '0517: % owes less than % on its opening papers. Nothing changed.', to_code, receipt_no;
  end if;
  series := 'JE-' || to_char(on_day, 'YYMM');
  n := next_doc_no_n(series, (select coalesce(max(split_part(j.je_no, '-', 3)::int), 0) from journal_entries j
    where j.je_no ~ ('^' || series || '-[0-9]+$')));
  made_no := series || '-' || lpad(n::text, greatest(4, length(n::text)), '0');
  insert into journal_entries (company_id, je_no, entry_date, source_type, source_doc_no, narration, total_debit_sen,
                               total_credit_sen, posted)
  values (co, made_no, on_day, 'RECLASS', receipt_no,
          left('Receipt ' || receipt_no || ' paid ' || paid_for || ' (' || to_code || '); AutoCount had it under ' || booked_to
               || ' before the books started. Moved to the contract''s customer (the owner, 22 Dec 2026)', 500), sen, sen, false)
  returning id into made;
  insert into journal_entry_lines (company_id, journal_entry_id, line_no, account_code, debit_sen, credit_sen,
                                   party_type, party_code, party_name, notes)
  values (co, made, 1, from_ctl, sen, 0, 'CUSTOMER', booked_to, from_name,
          receipt_no || ' paid ' || paid_for || ' (' || to_code || '), not this customer: taken back'),
         (co, made, 2, to_ctl, 0, sen, 'CUSTOMER', to_code, to_name,
          receipt_no || ' paid ' || paid_for || '; AutoCount had it under ' || booked_to);
  update journal_entries set posted = true, posted_at = now() where id = made;
  journals := journals + 1;

  -- Nothing is left on a merged code, and the journals and documents are the ones checked.
  select string_agg(distinct t.merged, ', ') into why from k0517_of t
   where exists (select 1 from journal_entry_lines l join journal_entries j on j.id = l.journal_entry_id
                  where j.company_id = co and j.posted and l.party_code = t.merged
                  group by l.account_code having sum(l.debit_sen - l.credit_sen) <> 0)
      or exists (select 1 from sales_invoices s where s.company_id = co and s.debtor_code = t.merged)
      or exists (select 1 from customer_credits c where c.company_id = co and c.debtor_code = t.merged)
      or exists (select 1 from mfg_sales_orders s where s.company_id = co and s.debtor_code = t.merged);
  if why is not null then raise exception '0517: % still holds something. Nothing changed.', why; end if;
  if journals <> 2 or documents <> 2 then
    raise exception '0517: % journals and % documents instead of 2 and 2. Nothing changed.', journals, documents;
  end if;

  raise notice '0517: 3 customer codes joined, % moved to the contract''s customer; % journals, % documents moved',
    receipt_no, journals, documents;
end $$;
