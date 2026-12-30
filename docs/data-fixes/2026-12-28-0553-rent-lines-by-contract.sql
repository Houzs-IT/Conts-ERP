-- APPLIED to production on 28 Dec 2026 (14:13 Malaysian time) as migration 0553_rent_lines_by_contract
-- (migrate-production.yml, --only=0553_rent_lines_by_contract, the dry run first), after #2133 was merged. Kept here, not
-- in migrations-pg: a one-off change of production rows; public.pos_migrations keeps its row. The run ended green: 11
-- journals for 9 AutoCount lines; 9 receipt and voucher lines moved, 9 of them in the books; 0 long-term rents name
-- another month and stay. Checked the same afternoon (read only): every entry in the ledger balances, no line on a bank
-- account changed and the bank lines matched before still are, no receipt or voucher is left that the rule would put on
-- another account, and what was there before is in backup.rent_lines_0553.
-- 0553_rent_lines_by_contract: the rent and the owners' money booked before the engine kept them by the unit's contract
-- (engine/backend/src/scm/shared/unit-money.ts; chew agreed on it, 22 Dec 2026) go on the accounts it gives. Until then
-- they are all on 550-0060 LONG TERM INCOME: rent counts in the month it came in, not the one it is for, and November's
-- rent of a unit rented to let on would count twice once the month is recorded (engine: conts/month-entries.ts).
--
-- What changes, company 1 only:
--   1. AutoCount's entries: nine lines, listed below by their id, each moved by a journal (source RECLASS, document the
--      entry's own) on the entry's day:
--        rent received before its month, of units rented to let on: off income, to 471-0000 RENTAL RECEIVED IN ADVANCE.
--        What is for October becomes income on 1 October by a second journal; what is for November and later when that
--        month is recorded;
--        of units we only manage, a fee received in October for November, and two payments to owners in November: to and
--        from 405-0004 RENT COLLECTED FOR OWNERS.
--   2. The receipts and vouchers made here, dated from 1 November 2026: each line the rule moves goes on its account in
--      place, and so does its line in the books, as if the document were saved again:
--        a unit we only manage: rent and fees received, bills paid back, and what its owner is paid, to 405-0004;
--        a unit rented to let on: its rent, to 471-0000;
--        cleaning an owner paid for: 570-0000 to 570-0010 OWNER STAY CLEANING FEE, on the Cleaning team.
--      A line that names only months before November stays (its cost is in AutoCount). A long-term unit's rent that names
--      another month than its receipt's needs an entry of its own, which only the engine makes: it is not moved, and the
--      notice counts it (none on 28 Dec 2026).
-- No amount, day, payee or bank line changes, and every entry balances as it did.
--
-- It stops, and nothing changes, when the nine lines are not as they were checked on production on 28 Dec 2026, when an
-- account cannot be booked to, or when a posted document's line is not in the books. What it did is listed in
-- backup.rent_lines_0553, and it refuses to run when that is there. On an empty database it does nothing.
--
-- REVERSAL, in one transaction, while the documents have not been saved again since:
--   delete from scm.journal_entry_lines where journal_entry_id in (select row_id from backup.rent_lines_0553 where what = 'journal');
--   delete from scm.journal_entries where id in (select row_id from backup.rent_lines_0553 where what = 'journal');
--   update scm.journal_entry_lines l set account_code = b.old_account, sub_department_id = b.old_team
--     from backup.rent_lines_0553 b where b.what = 'ledger line' and l.id = b.row_id;
--   update scm.acc_receipt_lines l set credit_account_code = b.old_account, sub_department_id = b.old_team
--     from backup.rent_lines_0553 b where b.what = 'receipt line' and l.id = b.row_id;
--   update scm.payment_voucher_lines l set debit_account_code = b.old_account
--     from backup.rent_lines_0553 b where b.what = 'voucher line' and l.id = b.row_id;
--   drop table backup.rent_lines_0553;
--
-- APPLY: after 0552, whose view it reads; production through the GitHub workflow "Apply migrations to production" with
-- only=0553_rent_lines_by_contract, the dry run first.
set local search_path = scm, public, extensions;
set local lock_timeout = '5s';

do $$
declare
  co constant bigint := 1;
  -- The nine lines as they were checked: id, day, account, amount, unit, department.
  written_for constant text := 'ba533b22c8f54b4b6ae2b9e8be86ac24';
  -- A month with its year, as the rule reads one ("NOV26", "NOV 2026", "NOV'26"), in upper case.
  month_re constant text := '(^|[^A-Z])(JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)[A-Z]*[ ''’./-]*(20)?[0-9]{2}([^0-9]|$)';
  from_november constant text := '(^|[^A-Z])((NOV|DEC)[A-Z]*[ ''’./-]*(20)?26|(JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)[A-Z]*[ ''’./-]*(20)?27)([^0-9]|$)';
  found int;
  is_now text;
  why text;
  cleaning uuid;
  r record;
  ser text;
  n int;
  made uuid;
  made_no text;
  journals int := 0;
  moved int;
  booked int;
  others int;
begin
  if to_regclass('backup.rent_lines_0553') is not null then
    raise exception '0553: backup.rent_lines_0553 is there already: it ran before. Nothing changed.';
  end if;
  if not exists (select 1 from journal_entries j where j.company_id = co) then
    raise notice '0553: no entries (an empty database): nothing to do';
    return;
  end if;
  select string_agg(x.code, ', ' order by x.code) into why
    from (values ('405-0004'), ('471-0000'), ('550-0060'), ('570-0010')) x(code)
   where not exists (select 1 from accounts a where a.company_id = co and a.account_code = x.code and a.is_active)
      or exists (select 1 from accounts c where c.company_id = co and c.parent_code = x.code);
  if why is not null then
    raise exception '0553: % cannot be booked to. Nothing changed.', why;
  end if;

  -- 1. AutoCount's lines: how many months each is for, how many of those are moved, and the day a month before November
  --    becomes income.
  create temp table k0553_ac on commit drop as
  select x.line_id::uuid as line_id, x.to_account, x.of_months, x.later, x.income_on::date as income_on
    from (values
      ('3df34e37-fd3c-4b91-a599-3aaea31afee2', '471-0000', 1, 1, '2026-10-01'), -- October's rent, received in September
      ('9e483014-1e20-41f0-a38e-da7d722efdf1', '471-0000', 1, 1, '2026-10-01'),
      ('a323d9e6-672f-436c-bdfb-24feeb7f9376', '471-0000', 3, 2, null),         -- October to December, received in October
      ('d1cec495-fc17-42c0-8d5b-686f70df987d', '471-0000', 1, 1, null),         -- November's, received in October
      ('5f52b5c9-1da4-4bcf-9f6e-011971006ed8', '471-0000', 1, 1, null),
      ('ac6938a4-9595-406d-adc9-fd12920dde93', '471-0000', 1, 1, null),
      ('0907d977-3df1-461b-9648-1dfe8620df7f', '405-0004', 1, 1, null),         -- November's fee, received in October
      ('31239e48-d977-4bdf-a452-4af65b72a876', '405-0004', 1, 1, null),         -- owners paid in November, for November
      ('8d4552df-5c13-44c0-8e7c-a3b41b7eb168', '405-0004', 1, 1, null)
    ) x(line_id, to_account, of_months, later, income_on);
  create temp table k0553_line on commit drop as
  select a.*, l.debit_sen + l.credit_sen as sen, l.credit_sen > 0 as is_in, l.notes, l.department, l.sub_department_id, l.project_id,
         l.unit_id, j.entry_date, j.source_type, j.source_doc_no as doc, j.posted, j.reversed, l.account_code, l.debit_sen, l.credit_sen
    from k0553_ac a
    join journal_entry_lines l on l.id = a.line_id
    join journal_entries j on j.id = l.journal_entry_id and j.company_id = co;
  select count(*), md5(string_agg(concat_ws('|', l.line_id, l.entry_date, l.source_type, l.account_code, l.debit_sen, l.credit_sen,
           l.unit_id, l.department, coalesce(l.sub_department_id::text, ''), l.posted, l.reversed), ',' order by l.line_id::text collate "C"))
    into found, is_now from k0553_line l;
  if found > 0 and is_now is distinct from written_for then
    raise exception '0553: AutoCount''s lines are not as they were checked (% of 9, %). Nothing changed.', found, is_now;
  end if;
  if exists (select 1 from k0553_line l where l.sen * l.later % l.of_months <> 0) then
    raise exception '0553: a rent does not divide into its months. Nothing changed.';
  end if;

  create schema if not exists backup;
  create table backup.rent_lines_0553 (
    row_id uuid primary key, what text not null check (what in ('journal', 'ledger line', 'receipt line', 'voucher line')),
    doc text not null, old_account text, new_account text, old_team uuid, sen bigint not null
  );

  for r in
    select l.*, l.entry_date as on_day, l.doc as on_doc, '550-0060' as from_account, l.to_account as onto,
           case when l.to_account = '471-0000' then l.doc || ': rent for a later month, income in that month'
                when l.is_in then l.doc || ': the fee of a unit we only manage, income when its month is recorded'
                else l.doc || ': the owner of a unit we only manage, paid from the rent kept for them' end as words
      from k0553_line l
    union all
    select l.*, l.income_on, l.doc || '/' || to_char(l.income_on, 'YYYY-MM'), l.to_account, '550-0060',
           l.doc || ': rent for ' || to_char(l.income_on, 'YYYY-MM') || ', received before it'
      from k0553_line l where l.income_on is not null
    order by on_day, on_doc
  loop
    n := r.sen * r.later / r.of_months;
    ser := 'JE-' || to_char(r.on_day, 'YYMM');
    made_no := next_doc_no_n(ser, (select coalesce(max(split_part(j.je_no, '-', 3)::int), 0) from journal_entries j
      where j.je_no ~ ('^' || ser || '-[0-9]+$')))::text;
    made_no := ser || '-' || lpad(made_no, greatest(4, length(made_no)), '0');
    insert into journal_entries (company_id, je_no, entry_date, source_type, source_doc_no, narration, total_debit_sen, total_credit_sen, posted)
    values (co, made_no, r.on_day, 'RECLASS', r.on_doc, r.words || ' (chew, 22 Dec 2026)', n, n, false)
    returning id into made;
    insert into journal_entry_lines (company_id, journal_entry_id, line_no, account_code, debit_sen, credit_sen, notes, department,
                                     sub_department_id, project_id, unit_id)
    select co, made, s.side, case s.side when 1 then r.from_account else r.onto end,
           case when (s.side = 1) = r.is_in then n else 0 end, case when (s.side = 1) = r.is_in then 0 else n end,
           r.notes, r.department, r.sub_department_id, r.project_id, r.unit_id
      from (values (1), (2)) s(side);
    update journal_entries set posted = true, posted_at = now() where id = made;
    insert into backup.rent_lines_0553 values (made, 'journal', r.on_doc, r.from_account, r.onto, null, n);
    journals := journals + 1;
  end loop;

  -- 2. The receipts and vouchers made here, each line by its unit's contract of the document's month (unit-money.ts
  --    contractIn: the current one, unless it starts later and an earlier one covers the month).
  select s.id into cleaning from acc_sub_departments s
   where s.company_id = co and s.department = 'rental' and s.fixed_key is null and s.name ~* '\mclean'
   order by s.active desc, s.sort limit 1;
  create temp table k0553_doc on commit drop as
  select o.*, k.kind,
         case when o.src = 'RCT' and o.account = '570-0000' then '570-0010'
              when o.words ~ month_re and o.words !~ from_november then null
              when k.kind = 'managed' and o.src = 'RCT' and o.account ~ '^(550-0060|550-0100|471-0000|420-00[0-9]0|650-00[0-9][0-9])$' then '405-0004'
              when k.kind = 'managed' and o.src = 'PV' and o.account in ('550-0060', '651-0000', '652-0000') then '405-0004'
              when k.kind = 'lease' and o.account = '550-0060' then '471-0000' end as to_account
    from (select 'RCT' as src, d.receipt_number as doc, d.receipt_date as day, d.status = 'POSTED' as posted, l.id as line_id, l.line_no,
                 l.credit_account_code as account, l.unit_id, l.amount_sen::bigint as sen, l.sub_department_id as team, upper(coalesce(l.description, '')) as words
            from acc_receipts d join acc_receipt_lines l on l.receipt_id = d.id
           where d.company_id = co and d.receipt_date >= date '2026-11-01' and d.status <> 'CANCELLED' and l.unit_id is not null
          union all
          select 'PV', d.pv_number, d.voucher_date, d.status::text = 'POSTED', l.id, l.line_no, l.debit_account_code, l.unit_id,
                 l.amount_sen::bigint, l.sub_department_id, upper(coalesce(l.description, ''))
            from payment_vouchers d join payment_voucher_lines l on l.pv_id = d.id
           where d.company_id = co and d.voucher_date >= date '2026-11-01' and d.status::text <> 'CANCELLED' and l.unit_id is not null) o
    left join lateral (
      select c.kind from public.conts_unit_contracts c
       where c.unit_id = o.unit_id
         and (c.is_current or (left(c.starts_on, 7) <= to_char(o.day, 'YYYY-MM') and (c.ends_on is null or c.ends_on >= to_char(o.day, 'YYYY-MM') || '-01')))
       order by (c.is_current and coalesce(left(c.starts_on, 7) > to_char(o.day, 'YYYY-MM'), false)), c.is_current desc, c.starts_on desc
       limit 1) k on true;
  select count(*) into others from k0553_doc d
   where d.src = 'RCT' and d.kind = 'let' and d.account in ('550-0060', '471-0000')
     and regexp_replace(d.words, '(^|[^A-Z])' || to_char(d.day, 'MON') || '[A-Z]*[ ''’./-]*(20)?' || to_char(d.day, 'YY') || '([^0-9]|$)', ' ', 'g') ~ month_re;
  delete from k0553_doc where to_account is null;
  if exists (select 1 from k0553_doc d where d.to_account = '570-0010') and cleaning is null then
    raise exception '0553: there is no Cleaning team. Nothing changed.';
  end if;

  -- Each posted line's own line in the books.
  create temp table k0553_book on commit drop as
  select b.id as book_id, d.line_id, d.doc, d.account, d.to_account, b.team, d.sen
    from (select d.*, row_number() over (partition by d.src, d.doc, d.account, d.unit_id, d.sen order by d.line_no) as k
            from k0553_doc d where d.posted) d
    join (select l.id, j.source_type as src, j.source_doc_no as doc, l.account_code as account, l.unit_id, l.sub_department_id as team, x.sen,
                 row_number() over (partition by j.source_type, j.source_doc_no, l.account_code, l.unit_id, x.sen order by l.line_no) as k
            from journal_entries j
            join journal_entry_lines l on l.journal_entry_id = j.id
            cross join lateral (select (case j.source_type when 'PV' then l.debit_sen else l.credit_sen end)::bigint as sen) x
           where j.company_id = co and j.source_type in ('RCT', 'PV') and j.posted and not coalesce(j.reversed, false)
             and j.entry_date >= date '2026-11-01' and l.unit_id is not null) b
      on b.src = d.src and b.doc = d.doc and b.account = d.account and b.unit_id = d.unit_id and b.sen = d.sen and b.k = d.k;
  select count(*) into moved from k0553_doc;
  select count(*) into booked from k0553_book;
  if booked <> (select count(*) from k0553_doc d where d.posted) then
    raise exception '0553: % of the posted lines are not in the books as they are typed. Nothing changed.',
      (select count(*) from k0553_doc d where d.posted) - booked;
  end if;

  insert into backup.rent_lines_0553
  select d.line_id, case d.src when 'RCT' then 'receipt line' else 'voucher line' end, d.doc, d.account, d.to_account, d.team, d.sen from k0553_doc d
  union all
  select b.book_id, 'ledger line', b.doc, b.account, b.to_account, b.team, b.sen from k0553_book b;
  update acc_receipt_lines l
     set credit_account_code = d.to_account, sub_department_id = case d.to_account when '570-0010' then cleaning else l.sub_department_id end
    from k0553_doc d where d.src = 'RCT' and l.id = d.line_id;
  update payment_voucher_lines l set debit_account_code = d.to_account from k0553_doc d where d.src = 'PV' and l.id = d.line_id;
  update journal_entry_lines l
     set account_code = b.to_account, sub_department_id = case b.to_account when '570-0010' then cleaning else l.sub_department_id end
    from k0553_book b where l.id = b.book_id;

  -- Every entry made or changed balances, at what its head says.
  select count(*) into n from journal_entries j
   where j.id in (select b.row_id from backup.rent_lines_0553 b where b.what = 'journal'
                  union select l.journal_entry_id from journal_entry_lines l join backup.rent_lines_0553 b on b.what = 'ledger line' and b.row_id = l.id)
     and (not j.posted or (select sum(l.debit_sen) from journal_entry_lines l where l.journal_entry_id = j.id) <> j.total_debit_sen
          or (select sum(l.credit_sen) from journal_entry_lines l where l.journal_entry_id = j.id) <> j.total_credit_sen);
  if n > 0 then
    raise exception '0553: % entries do not balance. Nothing changed.', n;
  end if;
  raise notice '0553: % journals for % AutoCount lines; % receipt and voucher lines moved, % of them in the books; % long-term rents name another month and stay',
    journals, found, moved, booked, others;
end $$;
