-- APPLIED to production on 28 Dec 2026 (21:37 Malaysian time) as migration 0562_salaries_sep_oct
-- (migrate-production.yml, --only=0562_salaries_sep_oct, the dry run first), after #2151 was merged. Kept here, not in
-- migrations-pg: a one-off change of production rows; public.pos_migrations keeps its row. The run ended green: 2 salary
-- journals taken back; 15 cost lines of payments are on what is owed, 9 of them August's, owed from the opening day.
-- Checked the same evening (read only): every entry in the ledger balances, no line on a bank or cash account changed, and
-- what was there before is in backup.salaries_0562.
-- 0562_salaries_sep_oct: September's and October's salaries are put right from HR's Excel, as November's are (chew agreed on
-- it, 28 Dec 2026: 要，也整理). Both months were kept in AutoCount. Its month-end salary journal leaves out the foreign workers
-- and HRDF, so those are a cost of the month they were paid in, the one after; and it has renovation's and Cleaning's pay on
-- the staff's accounts, not by operation and management. HR's figures come in as November's do, with Upload payroll
-- (Accounting > Journal entries). This takes out what they would count twice.
--
-- What changes, company 1 only, in AutoCount's entries of the two months:
--   1. The two salary journals are taken back, each by a contra on its own day (source ACJ_REVERSAL), as the ledger takes back
--      any entry of AutoCount's.
--   2. What was booked as a cost when it was paid goes on what is owed, as the payments of the other salaries are: on
--      902-S001 for the Cleaning team and on 601-0070 to 410-0010, on 911-S001 to 410-0090. Only the account of these lines
--      changes; 601-0070, which names no team, is Dream Crafter's people and gets that team, so that it pays theirs only.
--      The bank's lines, the amounts, the days and the numbers stay, and so does the bank reconciliation.
--   3. What was paid in September was for August, before the books start. One entry on the day of the opening balances (source
--      OPENING_SALARIES) has it as owed then, on the cost accounts AutoCount had it on, where the opening entry has the costs
--      of that financial year. So it is a cost of the year to 31 August 2026, no longer of September.
-- Until HR's journals of the two months are posted, the two months have no salaries.
--
-- It stops, and nothing changes, when these lines are not as they were checked on production on 28 Dec 2026, or when the
-- opening entry is not on that day. What was there before is in backup.salaries_0562, and it refuses to run when that is
-- there. Where AutoCount's entries of the two months are not (an empty database) it does nothing.
--
-- REVERSAL, in one transaction, after HR's journals of the two months are reversed on Journal entries:
--   update scm.journal_entry_lines l set account_code = b.old_account, sub_department_id = b.old_team
--     from backup.salaries_0562 b where b.what = 'line' and l.id = b.row_id;
--   update scm.journal_entries j set reversed = false, reversed_by_je = null
--     from backup.salaries_0562 b where b.what = 'taken back' and j.id = b.row_id;
--   delete from scm.journal_entry_lines where journal_entry_id in (select row_id from backup.salaries_0562 where what = 'made');
--   delete from scm.journal_entries where id in (select row_id from backup.salaries_0562 where what = 'made');
--   drop table backup.salaries_0562;
--
-- APPLY: production through the GitHub workflow "Apply migrations to production" with only=0562_salaries_sep_oct, the dry run
--   first. Then Upload payroll for September and for October, with HR's two files, and Post.
set local search_path = scm, public, extensions;
set local lock_timeout = '5s';

do $$
declare
  co constant bigint := 1;
  opening_day constant date := '2026-08-31';
  -- The lines as they were checked: entry, document, day, line, account, amounts, department and team.
  written_for constant text := '9f6371ff8eba9b035cd0029a1f073209';
  cleaning uuid;
  dream_crafter uuid;
  found int;
  is_now text;
  why text;
  r record;
  series text;
  num text;
  made uuid;
  n int;
begin
  if to_regclass('backup.salaries_0562') is not null then
    raise exception '0562: backup.salaries_0562 is there already: it ran before. Nothing changed.';
  end if;
  select s.id into cleaning from acc_sub_departments s
   where s.company_id = co and s.department = 'rental' and s.fixed_key is null and s.name ~* '\mclean'
   order by s.active desc, s.sort limit 1;
  select s.id into dream_crafter from acc_sub_departments s where s.company_id = co and s.fixed_key = 'dreamcrafter';

  -- The salary journals, whole: they owe net pay and no money moves. Of the payments, the lines booked as a cost.
  create temp table k0562 on commit drop as
  select j.id as je, j.je_no, j.source_doc_no as doc, j.entry_date as day, m.paid, l.id as line_id, l.line_no, l.account_code,
         l.debit_sen, l.credit_sen, l.department, l.sub_department_id as team,
         case l.account_code when '911-S001' then '410-0090' else '410-0010' end as owed_on,
         case l.account_code when '601-0070' then dream_crafter else l.sub_department_id end as owed_team
    from journal_entries j
    join journal_entry_lines l on l.journal_entry_id = j.id
    cross join lateral (
      select coalesce(bool_or(a.acc_money), false) as paid, bool_or(x.account_code = '410-0010' and x.credit_sen > 0) as owes
        from journal_entry_lines x left join accounts a on a.company_id = co and a.account_code = x.account_code
       where x.journal_entry_id = j.id) m
   where j.company_id = co and j.source_type = 'ACJ' and j.posted and not coalesce(j.reversed, false) and j.reversed_by_je is null
     and j.entry_date between date '2026-09-01' and date '2026-10-31'
     and case when m.paid then l.account_code in ('911-S001', '601-0070') or (l.account_code = '902-S001' and l.sub_department_id = cleaning)
              else m.owes end;
  select count(*), md5(string_agg(concat_ws('|', k.je_no, k.doc, to_char(k.day, 'YYYY-MM-DD'), k.line_no, k.account_code, k.debit_sen,
           k.credit_sen, k.department, coalesce(t.fixed_key, t.name, '')), ',' order by k.je_no collate "C", k.line_no))
    into found, is_now
    from k0562 k left join acc_sub_departments t on t.id = k.team;
  if found = 0 then
    raise notice '0562: none of AutoCount''s salaries of the two months are here: nothing to do';
    return;
  end if;
  if is_now <> written_for then
    raise exception '0562: AutoCount''s lines are not as they were checked (% of 183, %). Nothing changed.', found, is_now;
  end if;
  if dream_crafter is null then
    raise exception '0562: there is no Dream Crafter team. Nothing changed.';
  end if;
  if not exists (select 1 from journal_entries j where j.company_id = co and j.source_type = 'OPENING' and j.entry_date = opening_day
                    and j.posted and not coalesce(j.reversed, false)) then
    raise exception '0562: the opening entry is not on %. Nothing changed.', opening_day;
  end if;
  select string_agg(x.code, ', ' order by x.code) into why
    from (values ('410-0010'), ('410-0090')) x(code)
   where not exists (select 1 from accounts a where a.company_id = co and a.account_code = x.code and a.is_active)
      or exists (select 1 from accounts c where c.company_id = co and c.parent_code = x.code);
  if why is not null then
    raise exception '0562: % cannot be booked to. Nothing changed.', why;
  end if;

  create schema if not exists backup;
  create table backup.salaries_0562 (
    row_id uuid primary key, what text not null check (what in ('taken back', 'made', 'line')), doc text not null,
    old_account text, old_team uuid, sen bigint not null
  );
  insert into backup.salaries_0562
  select k.line_id, 'line', k.doc, k.account_code, k.team, k.debit_sen from k0562 k where k.paid
  union all
  select k.je, 'taken back', k.doc, null, null, sum(k.debit_sen) from k0562 k where not k.paid group by k.je, k.doc;

  -- The two contras, and what was owed for August.
  for r in
    select k.je, k.day, 'ACJ_REVERSAL' as source, k.doc, sum(k.debit_sen) as sen,
           'Reversal of ' || k.je_no || ': AutoCount ' || k.doc || ', the month''s salaries are HR''s (Upload payroll)' as words
      from k0562 k where not k.paid group by k.je, k.je_no, k.day, k.doc
    union all
    select null, opening_day, 'OPENING_SALARIES', 'OPENING-SALARIES', sum(k.debit_sen),
           'Pay of August 2026 owed when the books start: AutoCount had it as a cost when it was paid, in September'
      from k0562 k where k.paid and k.day < date '2026-10-01'
    order by day
  loop
    series := 'JE-' || to_char(r.day, 'YYMM');
    num := next_doc_no_n(series, (select coalesce(max(split_part(j.je_no, '-', 3)::int), 0) from journal_entries j
      where j.je_no ~ ('^' || series || '-[0-9]+$')))::text;
    insert into journal_entries (company_id, je_no, entry_date, source_type, source_doc_no, narration, total_debit_sen, total_credit_sen, reversed_by_je)
    values (co, series || '-' || lpad(num, greatest(4, length(num)), '0'), r.day, r.source, r.doc, r.words, r.sen, r.sen, r.je)
    returning id into made;
    if r.je is null then
      insert into journal_entry_lines (company_id, journal_entry_id, line_no, account_code, debit_sen, credit_sen, notes, department, sub_department_id)
      select co, made, row_number() over (order by s.side, k.day, k.je_no, k.line_no), case s.side when 1 then k.account_code else k.owed_on end,
             case s.side when 1 then k.debit_sen else 0 end, case s.side when 1 then 0 else k.debit_sen end,
             k.doc || ', paid on ' || to_char(k.day, 'FMDD Mon YYYY'), k.department, case s.side when 1 then k.team else k.owed_team end
        from k0562 k cross join (values (1), (2)) s(side)
       where k.paid and k.day < date '2026-10-01';
    else
      insert into journal_entry_lines (company_id, journal_entry_id, line_no, account_code, debit_sen, credit_sen, party_type, party_code, party_name,
                                       notes, department, project_id, unit_id, sub_department_id)
      select co, made, l.line_no, l.account_code, l.credit_sen, l.debit_sen, l.party_type, l.party_code, l.party_name,
             trim('Reversal — ' || coalesce(l.notes, '')), l.department, l.project_id, l.unit_id, l.sub_department_id
        from journal_entry_lines l where l.journal_entry_id = r.je;
    end if;
    update journal_entries set posted = true where id = made;
    update journal_entries set reversed = true, reversed_by_je = made where id = r.je;
    insert into backup.salaries_0562 values (made, 'made', r.doc, null, null, r.sen);
  end loop;

  update journal_entry_lines l set account_code = k.owed_on, sub_department_id = k.owed_team from k0562 k where k.paid and l.id = k.line_id;

  -- Every entry made or changed balances, at what its head says.
  select count(*) into n from journal_entries j
   where (j.id in (select b.row_id from backup.salaries_0562 b where b.what = 'made') or j.id in (select k.je from k0562 k))
     and (not j.posted or (select sum(l.debit_sen) from journal_entry_lines l where l.journal_entry_id = j.id) <> j.total_debit_sen
          or (select sum(l.credit_sen) from journal_entry_lines l where l.journal_entry_id = j.id) <> j.total_credit_sen);
  if n > 0 then
    raise exception '0562: % entries do not balance. Nothing changed.', n;
  end if;
  raise notice '0562: % salary journals taken back; % cost lines of payments are on what is owed, % of them August''s, owed from the opening day',
    (select count(distinct k.je) from k0562 k where not k.paid), (select count(*) from k0562 k where k.paid),
    (select count(*) from k0562 k where k.paid and k.day < date '2026-10-01');
end $$;
