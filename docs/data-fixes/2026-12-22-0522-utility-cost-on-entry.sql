-- APPLIED to production on 22 Dec 2026 (21:30 Malaysian time) as migration 0522_utility_cost_on_entry
-- (migrate-production.yml, --only=0522_utility_cost_on_entry, the dry run first, which had it as the only one pending),
-- after #1873 was merged; the engine's deploy with #1873's code ended green two minutes later. Kept here, not in
-- migrations-pg: a one-off change of production rows; public.pos_migrations keeps its row. The run ended green: 38
-- journal(s) reversed on their own day, 287 posted, 249 kept. Checked the same evening (read only): no utility request
-- holds a journal it should not or misses one it should, the 536 active UTA journals are each what their request holds,
-- none unposted, and every journal made or reversed is in backup.utility_cost_0522. Finance's unposted drafts for
-- November's utilities were left as they were.
-- 0522_utility_cost_on_entry: a utility bill's cost is booked when the bill goes to finance, in the month the bill is for
-- (engine/backend/src/conts/utility-accrual.ts, from this change); until now it was booked once the bill was paid, on the
-- last day of its printed period. This brings the requests sent before it in line, as the engine's syncUtilityCost does
-- one request at a time. The owner, 22 Dec 2026: "照这样做".
--
-- The rule, as planUtilityCost holds it. A request that stands (SUBMITTED, PART_PAID, PAID, CLOSED) holds, for each day
-- its bills are booked on, one posted journal: source UTA, document "<request no>/<day>", narration "Utilities <request
-- no>: expense against accrual", and for each of its lines on a utility accrual (420-0010 electricity, 420-0020 water,
-- 420-0030 internet, 420-0040 Indah Water), in the request's order, Dr the kind's expense (650-0020, 650-0010, 650-0030,
-- 650-0130) then Cr the accrual, each with the line's unit, its description as the note, department rental. The day: the
-- line's bill date when it falls in the month the line names ("Water 2026-11 ..."), else that month's last day; a line
-- that names no month, its bill date; a line with neither is left out, as is a line of nil and one whose expense account
-- is not on the chart or is switched off. A day before the ledger start is booked on the start (the document keeps the
-- day). A request turned back (REJECTED, WITHDRAWN) or in renovation review holds none.
--
-- What changes, company 1 only:
--   1. Each active UTA journal that is not what its request should hold (its day moves to the bill's month, its lines
--      changed, or its request was turned back) is reversed as the engine's reverseJournal does it, on the original's own
--      day so its month nets to nothing: a posted UTA_REVERSAL with the same document, the lines mirrored
--      ("Reversal - <note>"), reversed_by_je both ways, the original marked reversed.
--   2. Each journal a request should hold and does not is posted, numbered in its own month's JE series.
-- Nothing else is touched: the requests, their lines, payment vouchers and their journals (Dr accrual / Cr bank) stay as
-- they are, as do journals made by hand (finance's unposted drafts for November's utilities stay unposted).
--
-- It stops, and nothing changes, when an active UTA journal is not posted or names no request of this company, a journal
-- it makes does not balance, or when it is done a request does not hold exactly what it should. It runs once: what it did
-- is listed in backup.utility_cost_0522, and it refuses to run when that is there. On an empty database it does nothing.
-- A one-off change of production rows: once applied it moves to docs/data-fixes.
--
-- REVERSAL, in one transaction, while nothing has reversed or changed the journals it made since (what it made goes
-- first: a journal booked again under the same document would otherwise stand twice):
--   delete from scm.journal_entry_lines where journal_entry_id in (select je_id from backup.utility_cost_0522 where kind <> 'reversed');
--   delete from scm.journal_entries where id in (select je_id from backup.utility_cost_0522 where kind <> 'reversed');
--   update scm.journal_entries j set reversed = false, reversed_by_je = null
--     from backup.utility_cost_0522 b where b.kind = 'reversed' and j.id = b.je_id;
--   drop table backup.utility_cost_0522;
set local search_path = scm, public, extensions;
set local lock_timeout = '5s';

do $$
declare
  co constant bigint := 1;
  -- The month a line names, read as the engine's /\b(20\d{2})-(0[1-9]|1[0-2])\b/ reads it (ASCII word characters).
  month_re constant text := '(?:^|[^0-9A-Za-z_])(20[0-9]{2}-(?:0[1-9]|1[0-2]))(?:$|[^0-9A-Za-z_])';
  start_day date;
  e record;
  ser text;
  n int;
  made uuid;
  made_no text;
  why text;
  undone int := 0;
  undone_sen bigint := 0;
  booked int := 0;
  booked_sen bigint := 0;
begin
  if to_regclass('backup.utility_cost_0522') is not null then
    raise exception '0522: backup.utility_cost_0522 is there already: it ran before. Nothing changed.';
  end if;
  if not exists (select 1 from payment_request_lines l join payment_requests r on r.id = l.request_id
                  where r.company_id = co and l.account_code in ('420-0010', '420-0020', '420-0030', '420-0040'))
     and not exists (select 1 from journal_entries j where j.company_id = co and j.source_type = 'UTA') then
    raise notice '0522: no utility bills and no utility cost journals (an empty database): nothing to do';
    return;
  end if;

  -- The journals it may reverse, held until it is done.
  perform 1 from journal_entries j
   where j.company_id = co and j.source_type = 'UTA' and not coalesce(j.reversed, false) for update;
  select string_agg(j.je_no, ', ' order by j.je_no) into why
    from journal_entries j
   where j.company_id = co and j.source_type = 'UTA' and not coalesce(j.reversed, false)
     and (not j.posted or not exists (select 1 from payment_requests r
                                       where r.company_id = co and r.request_no = split_part(j.source_doc_no, '/', 1)));
  if why is not null then
    raise exception '0522: % not posted, or naming no request. Nothing changed.', why;
  end if;

  select s.ledger_start_date into start_day from acc_company_settings s where s.company_id = co;

  -- 1. What each request should hold: its lines, each on its day.
  create temp table k0522_line on commit drop as
  select r.id as request_id, r.request_no, l.id as line_id, l.sort, l.account_code as accrual, x.expense,
         l.amount_sen::bigint as sen, l.unit_id, l.description, d.day
    from payment_requests r
    join payment_request_lines l on l.request_id = r.id
    join (values ('420-0010', '650-0020'), ('420-0020', '650-0010'), ('420-0030', '650-0030'), ('420-0040', '650-0130'))
         x(accrual, expense) on x.accrual = l.account_code
    cross join lateral (select substring(coalesce(l.description, '') from month_re) as m) mm
    cross join lateral (select case
        when mm.m is null then l.bill_date
        when l.bill_date is not null and to_char(l.bill_date, 'YYYY-MM') = mm.m then l.bill_date
        else (to_date(mm.m || '-01', 'YYYY-MM-DD') + interval '1 month' - interval '1 day')::date
      end as day) d
   where r.company_id = co
     and r.status in ('SUBMITTED', 'PART_PAID', 'PAID', 'CLOSED')
     and l.amount_sen > 0
     and d.day is not null
     and exists (select 1 from accounts a where a.company_id = co and a.account_code = x.expense and a.is_active is not false);

  -- One journal per request and day; its shape (its lines, order aside) to compare with what is booked.
  create temp table k0522_want on commit drop as
  select l.request_id, l.request_no, l.day,
         l.request_no || '/' || to_char(l.day, 'YYYY-MM-DD') as doc,
         case when start_day is not null and l.day < start_day then start_day else l.day end as entry_date,
         sum(l.sen)::bigint as sen,
         (select string_agg(s.x, ',' order by s.x collate "C")
            from k0522_line q
            cross join lateral (values (q.expense || ':' || q.sen || ':0:' || coalesce(q.unit_id, '')),
                                       (q.accrual || ':0:' || q.sen || ':' || coalesce(q.unit_id, ''))) s(x)
           where q.request_id = l.request_id and q.day = l.day) as shape
    from k0522_line l
   group by l.request_id, l.request_no, l.day;

  -- What is booked now.
  create temp table k0522_had on commit drop as
  select j.id, j.je_no, j.entry_date, j.source_doc_no as doc, j.total_debit_sen::bigint as sen, r.request_no, r.status,
         (select string_agg(x.s, ',' order by x.s collate "C")
            from (select l.account_code || ':' || l.debit_sen || ':' || l.credit_sen || ':' || coalesce(l.unit_id, '') as s
                    from journal_entry_lines l where l.journal_entry_id = j.id) x) as shape
    from journal_entries j
    join payment_requests r on r.company_id = co and r.request_no = split_part(j.source_doc_no, '/', 1)
   where j.company_id = co and j.source_type = 'UTA' and not coalesce(j.reversed, false);

  create temp table k0522_kept on commit drop as
  select h.id, h.doc from k0522_had h
    join k0522_want w on w.doc = h.doc and w.entry_date = h.entry_date and w.shape = h.shape;

  -- Each month's series, numbered on from the highest number in it (as the engine's nextJeNo seeds it).
  create temp table k0522_series on commit drop as
  select s.series, coalesce((select max(split_part(j.je_no, '-', 3)::int) from journal_entries j
                              where j.je_no ~ ('^' || s.series || '-[0-9]+$')), 0) as floor_n
    from (select 'JE-' || to_char(h.entry_date, 'YYMM') as series from k0522_had h
          union select 'JE-' || to_char(w.entry_date, 'YYMM') from k0522_want w) s;

  create schema if not exists backup;
  create table backup.utility_cost_0522 (
    je_id uuid primary key, kind text not null check (kind in ('reversed', 'contra', 'posted')), je_no text not null,
    request_no text not null, entry_date date not null, sen bigint not null
  );

  -- 2. What no longer holds: reversed on its own day.
  for e in select h.* from k0522_had h where not exists (select 1 from k0522_kept k where k.id = h.id)
            order by h.entry_date, h.je_no
  loop
    why := case
      when e.status not in ('SUBMITTED', 'PART_PAID', 'PAID', 'CLOSED') then 'request ' || lower(e.status)
      when exists (select 1 from k0522_want w where w.doc = e.doc) then 'bill changed'
      else 'moved to the month the bill is for'
    end;
    ser := 'JE-' || to_char(e.entry_date, 'YYMM');
    n := next_doc_no_n(ser, (select s.floor_n from k0522_series s where s.series = ser));
    made_no := ser || '-' || lpad(n::text, greatest(4, length(n::text)), '0');
    insert into journal_entries (company_id, je_no, entry_date, source_type, source_doc_no, narration, total_debit_sen,
                                 total_credit_sen, reversed_by_je, posted)
    values (co, made_no, e.entry_date, 'UTA_REVERSAL', e.doc,
            'Reversal of ' || e.je_no || ': utilities ' || e.request_no || ' ' || why, e.sen, e.sen, e.id, false)
    returning id into made;
    insert into journal_entry_lines (company_id, journal_entry_id, line_no, account_code, debit_sen, credit_sen, party_type,
                                     party_code, party_name, notes, department, project_id, unit_id, sub_department_id)
    select co, made, row_number() over (order by l.line_no, l.id), l.account_code, l.credit_sen, l.debit_sen, l.party_type,
           l.party_code, l.party_name, btrim('Reversal — ' || coalesce(l.notes, '')), coalesce(l.department, 'supply'),
           l.project_id, l.unit_id, l.sub_department_id
      from journal_entry_lines l where l.journal_entry_id = e.id;
    update journal_entries set posted = true, posted_at = now() where id = made;
    update journal_entries set reversed = true, reversed_by_je = made where id = e.id;
    insert into backup.utility_cost_0522 values
      (e.id, 'reversed', e.je_no, e.request_no, e.entry_date, e.sen),
      (made, 'contra', made_no, e.request_no, e.entry_date, e.sen);
    undone := undone + 1;
    undone_sen := undone_sen + e.sen;
  end loop;

  -- 3. What is missing: posted.
  for e in select w.* from k0522_want w where not exists (select 1 from k0522_kept k where k.doc = w.doc)
            order by w.entry_date, w.doc
  loop
    ser := 'JE-' || to_char(e.entry_date, 'YYMM');
    n := next_doc_no_n(ser, (select s.floor_n from k0522_series s where s.series = ser));
    made_no := ser || '-' || lpad(n::text, greatest(4, length(n::text)), '0');
    insert into journal_entries (company_id, je_no, entry_date, source_type, source_doc_no, narration, total_debit_sen,
                                 total_credit_sen, posted)
    values (co, made_no, e.entry_date, 'UTA', e.doc, 'Utilities ' || e.request_no || ': expense against accrual', e.sen,
            e.sen, false)
    returning id into made;
    insert into journal_entry_lines (company_id, journal_entry_id, line_no, account_code, debit_sen, credit_sen, notes,
                                     department, unit_id)
    select co, made, (l.k - 1) * 2 + s.side + 1,
           case s.side when 0 then l.expense else l.accrual end,
           case s.side when 0 then l.sen else 0 end,
           case s.side when 0 then 0 else l.sen end,
           l.description, 'rental', l.unit_id
      from (select q.*, row_number() over (order by q.sort, q.line_id) as k
              from k0522_line q where q.request_id = e.request_id and q.day = e.day) l
     cross join (values (0), (1)) s(side);
    update journal_entries set posted = true, posted_at = now() where id = made;
    insert into backup.utility_cost_0522 values (made, 'posted', made_no, e.request_no, e.entry_date, e.sen);
    booked := booked + 1;
    booked_sen := booked_sen + e.sen;
  end loop;

  -- Each journal it made balances, at what its head says.
  select string_agg(b.je_no, ', ' order by b.je_no) into why
    from backup.utility_cost_0522 b
    join journal_entries j on j.id = b.je_id
   where b.kind <> 'reversed'
     and (not j.posted
          or (select coalesce(sum(l.debit_sen), 0) from journal_entry_lines l where l.journal_entry_id = j.id) <> j.total_debit_sen
          or (select coalesce(sum(l.credit_sen), 0) from journal_entry_lines l where l.journal_entry_id = j.id) <> j.total_debit_sen
          or j.total_debit_sen <> j.total_credit_sen);
  if why is not null then
    raise exception '0522: % do not balance. Nothing changed.', why;
  end if;

  -- And now every request holds exactly what it should: the same documents, days and lines, nothing more.
  select string_agg(distinct x.doc, ', ') into why from (
    select coalesce(w.doc, h.doc) as doc
      from k0522_want w
      full join (select j.source_doc_no as doc, j.entry_date,
                        (select string_agg(y.s, ',' order by y.s collate "C")
                           from (select l.account_code || ':' || l.debit_sen || ':' || l.credit_sen || ':' || coalesce(l.unit_id, '') as s
                                   from journal_entry_lines l where l.journal_entry_id = j.id) y) as shape
                   from journal_entries j
                  where j.company_id = co and j.source_type = 'UTA' and not coalesce(j.reversed, false)) h
        on h.doc = w.doc and h.entry_date = w.entry_date and h.shape = w.shape
     where w.doc is null or h.doc is null) x;
  if why is not null then
    raise exception '0522: afterwards these do not hold what they should: %. Nothing changed.', left(why, 2000);
  end if;

  raise notice '0522: % journal(s) reversed on their own day (% sen), % posted (% sen); % kept as they were',
    undone, undone_sen, booked, booked_sen, (select count(*) from k0522_kept);
  for e in select to_char(b.entry_date, 'YYYY-MM') as month,
                  sum(case when b.kind = 'posted' then b.sen else 0 end) as added,
                  sum(case when b.kind = 'contra' then b.sen else 0 end) as taken
             from backup.utility_cost_0522 b group by 1 order by 1
  loop
    raise notice '0522: %: cost + % sen, - % sen', e.month, e.added, e.taken;
  end loop;
end $$;
