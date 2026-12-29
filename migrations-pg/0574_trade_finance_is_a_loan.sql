-- 0574_trade_finance_is_a_loan: money a related company lent us in October, booked as sales, and what was paid back of it in
-- December, booked as a cost, go to the loan from that company.
-- The owner, 29 Dec 2026, on the money received: "这个算finance in" (this is financing in); on both: "要，两笔都改" (yes, change both).
--
-- Why: the related company pays a supplier's bills for us on its bank's trade finance and we pay it back. For the other
-- supplier bought this way, what is paid back is already on the loan (460-0010). This receipt came over from AutoCount on a
-- sales account, so the month's income and profit are too high by all of it; the voucher that pays some of it back is on a
-- cost account. The receipt's own words, and the bank's on what was paid back, say trade finance.
--
-- What changes, company 1 only: the account of three lines, to 460-0010.
--   1. The books: the receipt's line, from 502-0050 (sales); the voucher's line, from 602-0090 (cost of sales).
--   2. The voucher's own line, so the voucher and the books say the same.
-- Each change is kept in the History (actor "Data fix 0574"): the voucher's shows it on its page.
-- What does not: any amount, day, department, team or word; the bank's lines; every other entry. Both entries balance as
-- before. So October's sales and profit go down by what was received and December's cost by what was paid back; in
-- Receipts and payments both move to Loans and related parties and the total stays; the balance sheet has what is still owed.
--
-- It stops, and nothing changes, unless the three lines are as they were checked on 29 Dec 2026 and the loan account can be
-- booked to. What was there before is in backup.trade_finance_0574, and it refuses to run when that is there. On an empty
-- database it does nothing. A one-off change of production rows: once applied it moves to docs/data-fixes.
--
-- REVERSAL, in one transaction:
--   update scm.journal_entry_lines l set account_code = b.old_account
--     from backup.trade_finance_0574 b where b.what = 'ledger line' and l.id = b.row_id;
--   update scm.payment_voucher_lines l set debit_account_code = b.old_account
--     from backup.trade_finance_0574 b where b.what = 'voucher line' and l.id = b.row_id;
--   delete from scm.entity_audit_log where actor_name_snapshot = 'Data fix 0574';
--   drop table backup.trade_finance_0574;
--
-- APPLY: production through the GitHub workflow "Apply migrations to production" with only=0574_trade_finance_is_a_loan, the
--   dry run first.
set local search_path = scm, public, extensions;
set local lock_timeout = '5s';

do $$
declare
  co constant bigint := 1;
  loan constant text := '460-0010';
  ledger_lines constant uuid[] := array['1de86e36-3e56-4e45-b138-87f0121088d6', 'f00d48be-a176-43bc-8ff7-30b01d67fd2b'];
  voucher_line constant uuid := 'bb495e43-9ace-4654-b365-c05ee4fda4fa';
  -- The three lines as they were checked: document, day, account, amounts, department, team, and that each is in the books.
  checked constant text := '9da79178cee8951ad890e8b8974ad600';
  found int;
  is_now text;
  in_books int;
  on_voucher int;
begin
  if to_regclass('backup.trade_finance_0574') is not null then
    raise exception '0574: backup.trade_finance_0574 is there already: it ran before. Nothing changed.';
  end if;

  perform 1 from journal_entry_lines l where l.id = any (ledger_lines) for update;
  perform 1 from payment_voucher_lines l where l.id = voucher_line for update;
  create temp table k0574 on commit drop as
  select l.id, 'ledger line' as what, j.id as doc_id, j.je_no as doc, j.entry_date as day, j.source_type || ' ' || j.source_doc_no as source, l.line_no,
         l.account_code as account, l.debit_sen::bigint as dr, l.credit_sen::bigint as cr, l.department, l.sub_department_id as team,
         j.posted and not coalesce(j.reversed, false) and j.reversed_by_je is null as stands
    from journal_entry_lines l join journal_entries j on j.id = l.journal_entry_id and j.company_id = co
   where l.id = any (ledger_lines)
  union all
  select l.id, 'voucher line', v.id, v.pv_number, v.voucher_date, v.purpose::text, l.line_no,
         l.debit_account_code, l.amount_sen::bigint, 0, l.department, l.sub_department_id, v.status::text = 'POSTED'
    from payment_voucher_lines l join payment_vouchers v on v.id = l.pv_id and v.company_id = co
   where l.id = voucher_line;
  select count(*), md5(string_agg(concat_ws('|', k.id, k.what, k.doc, k.day, k.source, k.account, k.dr, k.cr, k.department,
           coalesce(k.team::text, ''), k.stands), ',' order by k.id::text collate "C"))
    into found, is_now from k0574 k;
  if found = 0 then
    raise notice '0574: none of the three lines are here (an empty database): nothing to do';
    return;
  end if;
  if is_now is distinct from checked then
    raise exception '0574: the lines are not as they were checked (% of 3, %). Nothing changed.', found, is_now;
  end if;
  if not exists (select 1 from accounts a where a.company_id = co and a.account_code = loan and a.is_active and a.account_type::text = 'LIABILITY')
     or exists (select 1 from accounts c where c.company_id = co and c.parent_code = loan) then
    raise exception '0574: % cannot be booked to. Nothing changed.', loan;
  end if;

  create schema if not exists backup;
  create table backup.trade_finance_0574 (
    row_id uuid primary key, what text not null check (what in ('ledger line', 'voucher line')), doc text not null, old_account text not null
  );
  insert into backup.trade_finance_0574 select k.id, k.what, k.doc, k.account from k0574 k;

  update journal_entry_lines l set account_code = loan from k0574 k where k.what = 'ledger line' and l.id = k.id;
  get diagnostics in_books = row_count;
  update payment_voucher_lines l set debit_account_code = loan from k0574 k where k.what = 'voucher line' and l.id = k.id;
  get diagnostics on_voucher = row_count;
  if in_books <> 2 or on_voucher <> 1 then
    raise exception '0574: % of 2 lines in the books and % of 1 on the voucher changed. Nothing changed.', in_books, on_voucher;
  end if;

  -- The voucher's History, and one for the entry that has no document here. The voucher's entry follows its voucher.
  insert into entity_audit_log (company_id, entity_type, entity_id, entity_doc_no, action, actor_name_snapshot, field_changes, status_snapshot, source, note)
  select co, case k.what when 'voucher line' then 'PAYMENT_VOUCHER' else 'JOURNAL_ENTRY' end, k.doc_id::text, k.doc, 'UPDATE', 'Data fix 0574',
         jsonb_build_array(jsonb_build_object('field', case k.what when 'voucher line' then 'debitAccountCode' else 'line' || k.line_no || '.account' end,
           'from', k.account, 'to', loan)),
         'POSTED', 'migration',
         case k.what when 'voucher line' then 'Pays back trade finance: a loan paid back, not a cost' else 'Trade finance received: a loan, not sales' end
    from k0574 k where k.what = 'voucher line' or k.source like 'ACJ %';

  raise notice '0574: % lines of the books and % of a voucher are on the loan (%) now', in_books, on_voucher, loan;
end $$;
