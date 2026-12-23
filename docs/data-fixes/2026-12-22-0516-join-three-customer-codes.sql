-- APPLIED to production on 22 Dec 2026 (10:46 Malaysian time) as migration 0516_join_three_customer_codes
-- (migrate-production.yml, --only, the dry run first, which had it as the only one pending), after #1863 was merged. Kept
-- here, not in migrations-pg: a one-off change of production rows; public.pos_migrations keeps its row. The run ended green:
-- "0516: 3 customers joined; 1 journal, 3 documents moved". Nothing to publish: #1863 changed no code.
-- Confirmed before it ran: the owner, 22 Dec 2026, to joining the three pairs once each was shown to be one customer, and
-- to merging #1863.
-- Checked after (read only): one DMERGE journal (JE-2612-0675, two lines on the control account), the two credits and the
-- invoice on the kept codes, the three merged codes switched off and holding nothing, the contracts as before. The Debtor
-- ageing shows each of the three customers once; its total and its difference to the books are as before.
-- 0516_join_three_customer_codes: three renovation customers, each filed under two customer codes, are joined into one code,
-- the way the engine's customer merge does it (engine/backend/src/acc/debtor-merge.ts mergeDebtors, behind
-- POST /api/scm/accounting/debtors/merge). The owner, 22 Dec 2026: "要，并成一个", provided each pair is one customer
-- ("前提是要确定一样"); every pair was checked on production first.
--
-- Why: AutoCount kept each of the three under a customer code of its own, and the contract came over under another code.
-- What the customer paid ahead or still owed in AutoCount sits on the first code; the contract, its bills and its payments on
-- the second. So the Debtor ageing shows one customer as two rows, one owing and one paid ahead. Since #1861 the ageing reads
-- a merged customer as one, so the codes can be joined.
--
-- The pairs, code merged -> code kept (the contract's), and what shows each pair is one customer:
--   302-M003 -> 302-L005  same name and unit. AutoCount's receipts on 302-M003 carry the project of the contract on 302-L005
--                         (TC-SO-2611-050), which 0514 linked back to the account AutoCount had booked it on.
--   301-M002 -> 301-M240  same name and unit. AutoCount billed TC-SO-2509-005 to 301-M002 (0513 took that from AutoCount's
--                         books), and what 301-M002 had paid ahead is part of what AutoCount received for that contract.
--   301-M023 -> 301-M253  same unit. AutoCount billed TC-SO-2511-005 to 301-M023 (0513); the one invoice open on 301-M023 is
--                         what was still owed of that billing at go-live.
--
-- What changes, company 1 only, as mergeDebtors does it for each pair:
--   1. What the merged code has on the ledger moves to the kept code: one posted journal, source DMERGE, document
--      "merged>kept", dated the day this runs (Malaysia), with one line off the merged code and one onto the kept code for
--      each account it has a balance on, department shared. Of the three only 302-M003 has ledger lines; the other two have
--      none (their opening balances are inside one total), so they get no journal.
--   2. The merged code's sales orders, invoices and customer credits name the kept code.
--   3. The merged code is switched off.
-- No amount changes: every account balance, the customers' total, each contract, bill, payment and credit stay as they are;
-- only the customer they are filed under changes.
--
-- It stops, and nothing changes, when a code is not there or is switched off, the two codes of a pair are on different
-- control accounts, a code has been merged already, a contract is no longer on its kept code, or what the merged codes hold
-- (and the six codes' names) is not what was checked on production on 22 Dec 2026 (one fingerprint). On an empty database it
-- does nothing. A one-off change of production rows: once applied it moves to docs/data-fixes.
--
-- REVERSAL, in one transaction, while the credits and the invoice it moved are as it left them:
--   update scm.customer_credits set debtor_code = '302-M003'
--    where company_id = 1 and debtor_code = '302-L005' and source_type = 'OPENING' and source_doc_no = 'OR-004605';
--   update scm.customer_credits set debtor_code = '301-M002'
--    where company_id = 1 and debtor_code = '301-M240' and source_type = 'OPENING' and source_doc_no = 'OR-002010';
--   update scm.sales_invoices s set debtor_code = d.code, debtor_name = d.name from scm.debtors d
--    where d.company_id = 1 and d.code = '301-M023' and s.company_id = 1 and s.debtor_code = '301-M253' and s.invoice_number = 'I-2605-019';
--   update scm.debtors set is_active = true, updated_at = now() where company_id = 1 and code in ('302-M003', '301-M002', '301-M023');
--   delete from scm.journal_entry_lines where journal_entry_id in
--     (select id from scm.journal_entries where company_id = 1 and source_type = 'DMERGE' and source_doc_no = '302-M003>302-L005');
--   delete from scm.journal_entries where company_id = 1 and source_type = 'DMERGE' and source_doc_no = '302-M003>302-L005';
set local search_path = scm, public, extensions;
set local lock_timeout = '5s';

do $$
declare
  co constant bigint := 1;
  -- What the six codes held, on production, when this was written.
  written_for constant text := '3ed3b3069c7c8f680b3513a1b38424ee';
  on_day constant date := (now() at time zone 'Asia/Kuala_Lumpur')::date;
  why text;
  is_now text;
  r record;
  sen bigint;
  series text;
  n int;
  made uuid;
  made_no text;
  journals int := 0;
  documents int := 0;
begin
  create temp table k0516_of (merged text primary key, kept text not null unique, contract text not null) on commit drop;
  insert into k0516_of values
    ('302-M003', '302-L005', 'TC-SO-2611-050'),
    ('301-M002', '301-M240', 'TC-SO-2509-005'),
    ('301-M023', '301-M253', 'TC-SO-2511-005');

  if not exists (select 1 from debtors d where d.company_id = co
                    and d.code in (select merged from k0516_of union all select kept from k0516_of)) then
    raise notice '0516: none of the codes is there (an empty database): nothing to do';
    return;
  end if;
  perform 1 from debtors d where d.company_id = co
     and d.code in (select merged from k0516_of union all select kept from k0516_of) for update;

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
      from k0516_of t
      left join debtors o on o.company_id = co and o.code = t.merged
      left join debtors k on k.company_id = co and k.code = t.kept) p
   where p.why is not null;
  if why is not null then raise exception '0516: %. Nothing changed.', why; end if;

  select md5(string_agg(f.x, ';' order by f.x collate "C")) into is_now from (
    select concat_ws('|', 'debtor', d.code, d.name, d.control_account) as x
      from debtors d where d.company_id = co and d.code in (select merged from k0516_of union all select kept from k0516_of)
    union all
    select concat_ws('|', 'line', l.party_code, j.je_no, j.posted, coalesce(j.reversed, false), l.account_code, l.debit_sen, l.credit_sen)
      from journal_entry_lines l join journal_entries j on j.id = l.journal_entry_id
     where j.company_id = co and l.party_code in (select merged from k0516_of)
    union all
    select concat_ws('|', 'invoice', s.debtor_code, s.invoice_number, s.total_sen, coalesce(s.paid_sen, 0), s.status)
      from sales_invoices s where s.company_id = co and s.debtor_code in (select merged from k0516_of)
    union all
    select concat_ws('|', 'credit', c.debtor_code, c.source_type, c.source_doc_no, c.entry_date, c.amount_sen)
      from customer_credits c where c.company_id = co and c.debtor_code in (select merged from k0516_of)
    union all
    select concat_ws('|', 'order', s.debtor_code, s.doc_no)
      from mfg_sales_orders s where s.company_id = co and s.debtor_code in (select merged from k0516_of)) f;
  if is_now is distinct from written_for then
    raise exception '0516: what the codes hold is not what was checked (%): something moved since. Nothing changed.', is_now;
  end if;

  for r in select t.merged, t.kept, o.id as merged_id, o.name as merged_name, k.name as kept_name
             from k0516_of t
             join debtors o on o.company_id = co and o.code = t.merged
             join debtors k on k.company_id = co and k.code = t.kept
            order by t.merged collate "C"
  loop
    -- 1. Its balance on each account, read as v_gl_entries reads the ledger (posted entries), moves in one journal.
    create temp table k0516_moves on commit drop as
    select row_number() over (order by b.account_code collate "C")::int as i, b.account_code, b.bal
      from (select l.account_code, sum(l.debit_sen - l.credit_sen)::bigint as bal
              from journal_entry_lines l join journal_entries j on j.id = l.journal_entry_id
             where j.company_id = co and j.posted and l.party_code = r.merged
             group by l.account_code) b
     where b.bal <> 0;
    select coalesce(sum(abs(m.bal)), 0) into sen from k0516_moves m;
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
        from k0516_moves m cross join (values (0), (1)) s(side);
      update journal_entries set posted = true, posted_at = now() where id = made;
      journals := journals + 1;
    end if;
    drop table k0516_moves;

    -- 2. Its orders, invoices and credits name the kept code; 3. it is switched off.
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

  -- Nothing is left on a merged code, and the journals and documents are the ones checked.
  select string_agg(distinct t.merged, ', ') into why from k0516_of t
   where exists (select 1 from journal_entry_lines l join journal_entries j on j.id = l.journal_entry_id
                  where j.company_id = co and j.posted and l.party_code = t.merged
                  group by l.account_code having sum(l.debit_sen - l.credit_sen) <> 0)
      or exists (select 1 from sales_invoices s where s.company_id = co and s.debtor_code = t.merged)
      or exists (select 1 from customer_credits c where c.company_id = co and c.debtor_code = t.merged)
      or exists (select 1 from mfg_sales_orders s where s.company_id = co and s.debtor_code = t.merged);
  if why is not null then raise exception '0516: % still holds something. Nothing changed.', why; end if;
  if journals <> 1 or documents <> 3 then
    raise exception '0516: % journals and % documents instead of 1 and 3. Nothing changed.', journals, documents;
  end if;

  raise notice '0516: 3 customers joined; % journal, % documents moved', journals, documents;
end $$;
