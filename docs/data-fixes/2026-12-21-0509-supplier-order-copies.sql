-- APPLIED to production on 21 Dec 2026 (15:21 Malaysian time) as migration 0509_supplier_order_copies
-- (migrate-production.yml, --only=0509_supplier_order_copies, the dry run first, which had it as the only one pending),
-- after #1844 was merged. Kept here, not in migrations-pg: a one-off change of production rows; public.pos_migrations
-- keeps its row. The run ended green: "0509: 20 entries taken back, 15 posted again, 6 bills cancelled, 14 renumbered, 2
-- made". The engine was not deployed for it: no engine code came with it.
-- Confirmed before it ran: the owner, 21 Dec 2026, to the formal bill staying and the doubled order going, then to merging
-- #1844, with the units of the five formal bills in it.
-- Checked after (read only): the cost of September and October, by department, the suppliers' control and what this
-- supplier's open bills ask for moved by exactly the amounts worked out before the run; November, the company's own lines
-- and every other account read the same before and after. The 20 entries each have their contra, line by line, every open
-- bill is what its entries come to, and every entry of the ledger balances. The live AP invoices, Creditor ageing and
-- Profit and loss show the new numbers and figures.
-- REVERSAL, in one transaction and in this order. The rows this writes in entity_audit_log (actor 'migration 0509') name its
-- bills; its contras are the ACJ_REVERSAL entries on those bills' AutoCount numbers (autocount_pi_no).
--   (1) delete the ACJ entries, not reversed, on a contra's number (or on it with "-2"), then the contras, then set
--       reversed = false, reversed_by_je = null on the entries they were of (a contra's reversed_by_je);
--   (2) delete the two bills with a CREATE row; on the others put each field of field_changes back to its "from"
--       (totalSen is both total_sen and subtotal_sen).
--   A one-off change of production rows: once applied it moves to docs/data-fixes.
-- 0509_supplier_order_copies: a purchase booked on the supplier's order and again on its formal bill keeps the formal bill,
-- and an order whose formal bill is not in the books yet becomes that bill. The owner, 21 Dec 2026: "可以，这样改".
--
-- Why: a supplier's order comes first and its formal bill later, so the staff book the order and enter the formal bill when
-- it comes. In AutoCount one supplier's formal bills went in as second bills beside the orders, and both came over with the
-- books (source type ACJ): the cost and what is owed hold those goods twice. Every order was gone through against the
-- supplier's statement: each of its goods is on one formal bill, to the sen.
--
-- What changes, company 1 only, one supplier, nothing of it paid. No money moves.
--   1. The goods of an order that a formal bill in the books has as well come off the order (k0509_held). Six orders go whole
--      and their bill is cancelled; five keep the goods whose formal bill is not in the books.
--   2. What stays becomes that formal bill: its number, day and amount (k0509_now), so the paper is recognised when it comes
--      in. Two orders came on two such bills each; the second one gets a bill of its own here.
--   3. Five of the formal bills were entered with one unit for all their goods, or with none, where the order has the unit
--      line by line (k0509_unit). Those goods take the order's account, unit, project and team. The amounts stay.
--   4. One formal bill's number lacked a digit.
-- An entry that changes is taken back by a contra on its own day, as acc/autocount-journals.ts reverseAutocountJournals does,
-- and what stays of it is posted again the way that import posts: a line on the supplier and a line on the cost for each of
-- the goods. A bill from before the books started has no entry (the opening journal holds it): only the bill changes.
--
-- Bills are named by id, their goods by AutoCount's line number, which the ledger's lines have too. What they are is checked
-- first against what they were on production on 21 Dec 2026 (one fingerprint): if anything moved since, it stops and nothing
-- changes. At the end the supplier's ledger and bills must both have gone down by exactly what was held twice. On an empty
-- database it does nothing.
set local search_path = scm, public, extensions;
set local lock_timeout = '5s';

do $$
declare
  co constant bigint := 1;
  who constant text := 'migration 0509';
  asked constant text := 'the owner, 21 Dec 2026';
  -- What the rows below were, on production, when this was written.
  written_for constant text := '449b17f48071993d3a0d3dcc802c1615';
  -- The formal bill whose number lacked a digit.
  short_id constant uuid := 'a1fc5ae9-27ea-44ba-b04a-0b811804b669';
  short_was constant text := 'IV/2609/00841';
  short_is constant text := 'IV/2609/000841';
  owed constant text := $q$
    select
      (select coalesce(sum(l.credit_sen - l.debit_sen), 0) from journal_entry_lines l join journal_entries j on j.id = l.journal_entry_id
        where j.company_id = 1 and j.posted and not coalesce(j.reversed, false) and j.reversed_by_je is null
          and l.party_type = 'SUPPLIER' and l.party_code = s.code) as ledger_sen,
      (select coalesce(sum(p.total_sen - p.paid_sen), 0) from purchase_invoices p
        where p.company_id = 1 and p.supplier_id = s.id and p.status::text not in ('DRAFT', 'CANCELLED')) as bills_sen
    from suppliers s where s.id = $1
  $q$;
  is_now text;
  supplier uuid;
  twice bigint;
  before record;
  after record;
  r record;
  series text;
  n int;
  made uuid;
  n_back int := 0;
  n_again int := 0;
  n_cancelled int;
  n_renumbered int;
  n_new int;
begin
  -- The formal bills the books do not have: each one's number, the order's bill it is part or all of, its day, and which of
  -- the order's goods it has.
  create temp table k0509_now (number text primary key, order_id uuid not null, day date not null, lines int[] not null) on commit drop;
  insert into k0509_now values
    ('IV/2610/000533', '731a94fb-750b-45e2-8396-7856fe3a8585', '2026-10-16', '{3}'),
    ('IV/2610/000659', '731a94fb-750b-45e2-8396-7856fe3a8585', '2026-10-21', '{4}'),
    ('IV/2609/001032', 'cd85ae6e-3f1a-460b-b09f-5a7b416467f1', '2026-09-29', '{6,7,8,9,10}'),
    ('IV/2610/000532', '9280a20c-43f3-4fa5-9957-5f77f7ba1d51', '2026-10-16', '{10}'),
    ('IV/2610/000656', 'e2c0d3e4-dade-4558-b64f-32be90117144', '2026-10-21', '{16}'),
    ('IV/2610/000658', '260a9af4-c50f-478d-bf60-7a049651870f', '2026-10-21', '{16}'),
    ('IV/2610/000657', '05a5a55d-3790-4669-8a20-80468935b73e', '2026-10-21', '{14}'),
    ('IV/2609/000368', '6f080aa0-c2f3-4cb6-8793-4549f0251319', '2026-09-09', '{2}'),
    ('IV/2609/000130', '600c7b30-6d09-4223-8059-41b0509b25f6', '2026-09-03', '{2}'),
    ('IV/2609/000021', 'b3fbdd20-1da0-47c3-8c96-f510346abc35', '2026-09-01', '{7,8,10,11,12}'),
    ('IV/2608/000806', '68182148-fd7d-4f2d-90bc-b6443390c9d8', '2026-08-25', '{7,8,9,10,11,12}'),
    ('IV/2608/000936', '6aabab03-02b8-49ae-bb20-4dc8d8921b65', '2026-08-28', '{3,4}'),
    ('IV/2608/000736', '0eb2e592-44e2-41b0-9cef-c6876559f886', '2026-08-21', '{4}'),
    ('IV/2609/000555', '0eb2e592-44e2-41b0-9cef-c6876559f886', '2026-09-14', '{3}'),
    ('IV/2609/000169', '0c475ca5-e3ec-4bc6-b56d-d47a8d9f84e9', '2026-09-04', '{2}'),
    ('IV/2609/000168', '37e089eb-cd99-4148-93c1-09318d8f599a', '2026-09-04', '{6,7,8,9,10}');

  -- The formal bills the books have, and the order whose goods each one holds as well.
  create temp table k0509_held (formal_id uuid primary key, order_id uuid not null) on commit drop;
  insert into k0509_held values
    ('b3fb179f-274c-41d5-ab4e-45d671e718fd', '90840356-b6af-44f4-80ba-17fbd419ebce'),
    ('204a65ae-8e22-4952-b0f2-e7c42a62a14f', '904149aa-c034-4805-a2e8-da022c30663d'),
    ('5c58fadb-fc1f-458d-ba5f-a4892f854286', 'd6e41242-bf7e-45bb-8927-2a7bece541ac'),
    ('a1fc5ae9-27ea-44ba-b04a-0b811804b669', '9280a20c-43f3-4fa5-9957-5f77f7ba1d51'),
    ('422acb2f-c853-4281-9142-6a4c440bfa6a', 'e2c0d3e4-dade-4558-b64f-32be90117144'),
    ('ff0ed3dd-3e36-405d-8158-2ba38f0f1f4d', 'e2c0d3e4-dade-4558-b64f-32be90117144'),
    ('58158e39-913d-42fd-817d-c9eea89e184b', 'ba0ccef9-2c9c-444b-a55d-d41a7b5d7f43'),
    ('052daf22-c223-4a98-bb89-c066032f30fb', 'ba0ccef9-2c9c-444b-a55d-d41a7b5d7f43'),
    ('31368414-a249-478a-ac92-b10d6dccb537', 'ba0ccef9-2c9c-444b-a55d-d41a7b5d7f43'),
    ('0bed72ee-95a7-4841-b358-bf16973c356d', '260a9af4-c50f-478d-bf60-7a049651870f'),
    ('7cbbc488-d520-401e-aa4d-126f01ddc70c', '05a5a55d-3790-4669-8a20-80468935b73e'),
    ('973fb3da-6238-4467-814f-b38e71c54405', '1e0a70f2-2259-4a33-b9d5-74775c775c27'),
    ('dd3e24e1-5457-4e00-9a4b-8249ed6b5c21', 'b3fbdd20-1da0-47c3-8c96-f510346abc35'),
    ('37490be8-7d70-4f75-bf6d-c1e03bef08b0', '807890fe-244d-4743-9f46-c76b313647f7');

  -- A formal bill's line, and the line of the order that has its unit. One line is two of the order's: it is split.
  create temp table k0509_unit (formal_id uuid not null, line int not null, order_id uuid not null, order_line int not null) on commit drop;
  insert into k0509_unit values
    ('a1fc5ae9-27ea-44ba-b04a-0b811804b669', 10, '9280a20c-43f3-4fa5-9957-5f77f7ba1d51', 11),
    ('a1fc5ae9-27ea-44ba-b04a-0b811804b669', 15, '9280a20c-43f3-4fa5-9957-5f77f7ba1d51', 16),
    ('422acb2f-c853-4281-9142-6a4c440bfa6a', 8, 'e2c0d3e4-dade-4558-b64f-32be90117144', 17),
    ('422acb2f-c853-4281-9142-6a4c440bfa6a', 10, 'e2c0d3e4-dade-4558-b64f-32be90117144', 13),
    ('422acb2f-c853-4281-9142-6a4c440bfa6a', 10, 'e2c0d3e4-dade-4558-b64f-32be90117144', 18),
    ('ff0ed3dd-3e36-405d-8158-2ba38f0f1f4d', 2, 'e2c0d3e4-dade-4558-b64f-32be90117144', 11),
    ('973fb3da-6238-4467-814f-b38e71c54405', 2, '1e0a70f2-2259-4a33-b9d5-74775c775c27', 2),
    ('37490be8-7d70-4f75-bf6d-c1e03bef08b0', 2, '807890fe-244d-4743-9f46-c76b313647f7', 2);

  create temp table k0509_bill on commit drop as
  select order_id as id, true as is_order from k0509_now union select order_id, true from k0509_held union select formal_id, false from k0509_held;

  if not exists (select 1 from purchase_invoices where id in (select id from k0509_bill)) then
    raise notice '0509: none of the bills is there (an empty database): nothing to do';
    return;
  end if;

  perform 1 from purchase_invoices where id in (select id from k0509_bill) for update;
  create temp table k0509_entry on commit drop as
  select p.id as bill_id, j.id as je_id, j.entry_date as day
  from purchase_invoices p join journal_entries j on j.company_id = co and j.source_type = 'ACJ' and j.source_doc_no = p.autocount_pi_no
  where p.id in (select id from k0509_bill);
  perform 1 from journal_entries where id in (select je_id from k0509_entry) for update;

  -- Every row it rests on, as it was when the owner said yes.
  select md5(string_agg(x.t, E'\n' order by x.t collate "C")) into is_now from (
    select row('bill', p.id, p.company_id, p.supplier_id, p.invoice_number, p.supplier_invoice_ref, p.linked_ac_docno, p.autocount_pi_no,
      p.invoice_date, p.due_date, p.status, p.opening_balance, p.subtotal_sen, p.tax_sen, p.total_sen, p.paid_sen, p.notes)::text as t
    from purchase_invoices p where p.id in (select id from k0509_bill)
    union all
    select row('goods', l.pi_no, l.line_no, l.account_code, l.debit_sen, l.credit_sen, l.description)::text
    from acc_autocount_pi_lines l
    where l.company_id = co and l.pi_no in (select p.autocount_pi_no from purchase_invoices p where p.id in (select id from k0509_bill))
    union all
    select row('entry', j.id, j.company_id, j.source_type, j.source_doc_no, j.entry_date, j.total_debit_sen, j.total_credit_sen, j.posted,
      coalesce(j.reversed, false), j.reversed_by_je)::text
    from journal_entries j where j.id in (select je_id from k0509_entry)
    union all
    select row('line', l.journal_entry_id, l.line_no, l.account_code, l.debit_sen, l.credit_sen, l.party_type, l.party_code,
      l.department, l.project_id, l.unit_id, l.sub_department_id)::text
    from journal_entry_lines l where l.journal_entry_id in (select je_id from k0509_entry)
    union all
    select row('paid', a.pi_id, a.pv_id, a.amount_sen)::text from pv_allocations a where a.pi_id in (select id from k0509_bill)
    union all
    select row('credited', a.purchase_invoice_id, a.note_id, a.amount_sen)::text
    from acc_credit_note_allocations a where a.purchase_invoice_id in (select id from k0509_bill)
  ) x;
  if is_now is distinct from written_for then
    raise exception '0509: the rows are not what they were on 21 Dec 2026 (%); look at them first; nothing changed', is_now;
  end if;

  select p.supplier_id into strict supplier from purchase_invoices p where p.id = short_id;
  if exists (
    select 1 from (
      select a.supplier_invoice_ref as ref from ap_invoices a where a.company_id = co and a.supplier_id = supplier and a.status <> 'CANCELLED'
      union all
      select p.supplier_invoice_ref from purchase_invoices p where p.company_id = co and p.supplier_id = supplier and p.status::text <> 'CANCELLED'
    ) x where upper(regexp_replace(x.ref, '\s', '', 'g')) in (select number from k0509_now)
  ) then
    raise exception '0509: a formal bill one of these orders becomes was entered since; nothing changed';
  end if;

  -- What comes off an order is, to the sen, what the formal bills that hold it come to; the rest is on the bills it becomes.
  if exists (
    select 1 from purchase_invoices o
    where o.id in (select id from k0509_bill where is_order) and o.total_sen
      <> (select coalesce(sum(f.total_sen), 0) from k0509_held h join purchase_invoices f on f.id = h.formal_id where h.order_id = o.id)
       + (select coalesce(sum(l.debit_sen), 0) from k0509_now k join acc_autocount_pi_lines l
            on l.company_id = co and l.pi_no = o.autocount_pi_no and l.line_no = any (k.lines) where k.order_id = o.id)
  ) then
    raise exception '0509: an order does not come to its formal bills; nothing changed';
  end if;

  select sum(f.total_sen) into twice from k0509_held h join purchase_invoices f on f.id = h.formal_id;
  execute owed into strict before using supplier;

  -- 4, first, so that everything below names the bill by its right number.
  update purchase_invoices set invoice_number = short_is, supplier_invoice_ref = short_is, updated_at = now()
  where id = short_id and invoice_number = short_was;
  insert into entity_audit_log (company_id, entity_type, entity_id, entity_doc_no, action, actor_name_snapshot, field_changes, status_snapshot, source, note)
  values (co, 'PURCHASE_INVOICE', short_id::text, short_was, 'UPDATE', who,
    jsonb_build_array(jsonb_build_object('field', 'invoiceNumber', 'from', short_was, 'to', short_is),
      jsonb_build_object('field', 'supplierInvoiceRef', 'from', null, 'to', short_is)),
    'POSTED', 'migration', 'The number lacked a digit: this is how the supplier''s statement has it (' || asked || ')');

  -- The entries that change: an order's, unless all of it stays on one bill of the entry's own day; and those of 3.
  create temp table k0509_back on commit drop as
  select e.bill_id, e.je_id, e.day, b.is_order from k0509_entry e join k0509_bill b on b.id = e.bill_id
  where case when b.is_order then not exists (
      select 1 from k0509_now k where k.order_id = e.bill_id and k.day = e.day and not exists (
        select 1 from journal_entry_lines l where l.journal_entry_id = e.je_id and l.debit_sen > 0 and l.line_no <> all (k.lines)))
    else e.bill_id in (select formal_id from k0509_unit) end;

  -- The goods to post again: on which bill and day, and the line that has their account, amount, unit, project and team
  -- (their own, or the order's).
  create temp table k0509_again on commit drop as
  select b.je_id, k.number, k.day, l.id as line_id, l.line_no, l.id as from_line
  from k0509_back b join k0509_now k on k.order_id = b.bill_id
  join journal_entry_lines l on l.journal_entry_id = b.je_id and l.line_no = any (k.lines)
  union all
  select b.je_id, p.invoice_number, b.day, l.id, l.line_no, coalesce(o.id, l.id)
  from k0509_back b join purchase_invoices p on p.id = b.bill_id
  join journal_entry_lines l on l.journal_entry_id = b.je_id and l.debit_sen > 0
  left join k0509_unit u on u.formal_id = b.bill_id and u.line = l.line_no
  left join k0509_entry e on e.bill_id = u.order_id
  left join journal_entry_lines o on o.journal_entry_id = e.je_id and o.line_no = u.order_line
  where not b.is_order;
  if (select count(*) from k0509_again where from_line <> line_id) <> (select count(*) from k0509_unit)
    or exists (select 1 from k0509_again a join journal_entry_lines l on l.id = a.line_id join journal_entry_lines f on f.id = a.from_line
               group by l.id, l.debit_sen having sum(f.debit_sen) <> l.debit_sen or min(f.debit_sen) = 0) then
    raise exception '0509: the order''s lines do not come to the formal bill''s; nothing changed';
  end if;

  -- 1, 2 and 3 in the ledger: the contra first, then what stays, a bill at a time.
  for r in
    select b.je_id, j.je_no, j.source_doc_no, j.narration, x.number, x.day, x.sen, x.nth,
      case when b.is_order then
        'was booked on the supplier''s order ' || p.linked_ac_docno
          || coalesce(' and again on the formal bill ' || h.numbers, '')
          || coalesce(case when h.numbers is null then '; posted again as ' else '; the rest is posted again as ' end || k.numbers, '')
      else 'is posted again with the units its goods have on the supplier''s order ' || u.numbers end || ' (' || asked || ')' as why
    from k0509_back b join journal_entries j on j.id = b.je_id join purchase_invoices p on p.id = b.bill_id
    cross join lateral (select string_agg(f.invoice_number, ', ' order by f.invoice_number) as numbers
      from k0509_held h join purchase_invoices f on f.id = h.formal_id where h.order_id = b.bill_id) h
    cross join lateral (select string_agg(k.number, ', ' order by k.number) as numbers from k0509_now k where k.order_id = b.bill_id) k
    cross join lateral (select string_agg(distinct o.linked_ac_docno, ', ') as numbers
      from k0509_unit u join purchase_invoices o on o.id = u.order_id where u.formal_id = b.bill_id) u
    cross join lateral (
      select null::text as number, b.day, j.total_debit_sen::bigint as sen, 0 as nth
      union all
      select a.number, a.day, sum(f.debit_sen), row_number() over (order by a.day, a.number)::int
      from k0509_again a join journal_entry_lines f on f.id = a.from_line where a.je_id = b.je_id group by a.number, a.day
    ) x
    order by j.entry_date, j.je_no, x.nth
  loop
    series := 'JE-' || to_char(r.day, 'YYMM');
    n := next_doc_no_n(series, (select coalesce(max(split_part(j.je_no, '-', 3)::int), 0) from journal_entries j
      where j.je_no ~ ('^' || series || '-[0-9]+$')));
    insert into journal_entries (company_id, je_no, entry_date, source_type, source_doc_no, narration, total_debit_sen, total_credit_sen, reversed_by_je)
    values (co, series || '-' || lpad(n::text, greatest(4, length(n::text)), '0'), r.day,
      case when r.nth = 0 then 'ACJ_REVERSAL' else 'ACJ' end, r.source_doc_no || case when r.nth > 1 then '-' || r.nth else '' end,
      left(case when r.nth = 0 then 'Reversal of ' || r.je_no || ': AutoCount ' || r.source_doc_no || ' ' || r.why
        else split_part(r.narration, ' · ', 1) || ' · ' || (select f.notes from k0509_again a join journal_entry_lines f on f.id = a.line_id
          where a.je_id = r.je_id and a.number = r.number order by a.line_no limit 1) || ' · formal bill ' || r.number end, 500),
      r.sen, r.sen, case when r.nth = 0 then r.je_id end)
    returning id into made;
    if r.nth = 0 then
      insert into journal_entry_lines (company_id, journal_entry_id, line_no, account_code, debit_sen, credit_sen, party_type, party_code,
        party_name, notes, department, project_id, unit_id, sub_department_id)
      select co, made, row_number() over (order by l.line_no), l.account_code, l.credit_sen, l.debit_sen, l.party_type, l.party_code,
        l.party_name, trim('Reversal — ' || coalesce(l.notes, '')), l.department, l.project_id, l.unit_id, l.sub_department_id
      from journal_entry_lines l where l.journal_entry_id = r.je_id;
      update journal_entries set posted = true where id = made;
      update journal_entries set reversed = true, reversed_by_je = made where id = r.je_id;
      n_back := n_back + 1;
    else
      insert into journal_entry_lines (company_id, journal_entry_id, line_no, account_code, debit_sen, credit_sen, party_type, party_code,
        party_name, notes, department, project_id, unit_id, sub_department_id)
      select co, made, row_number() over (order by side.cost, a.line_no, f.line_no), case when side.cost then f.account_code else s.account_code end,
        case when side.cost then f.debit_sen else 0 end, case when side.cost then 0 else f.debit_sen end,
        case when not side.cost then s.party_type end, case when not side.cost then s.party_code end, case when not side.cost then s.party_name end,
        case when f.debit_sen = l.debit_sen then l.notes else f.notes end, f.department, f.project_id, f.unit_id,
        case when side.cost then f.sub_department_id end
      from k0509_again a join journal_entry_lines l on l.id = a.line_id join journal_entry_lines f on f.id = a.from_line
      cross join (values (false), (true)) side(cost)
      cross join (select distinct c.account_code, c.party_type, c.party_code, c.party_name from journal_entry_lines c
        where c.journal_entry_id = r.je_id and c.party_type = 'SUPPLIER') s
      where a.je_id = r.je_id and a.number = r.number;
      if (select sum(l.debit_sen) from journal_entry_lines l where l.journal_entry_id = made) is distinct from r.sen then
        raise exception '0509: what is posted again does not come to its goods; nothing changed';
      end if;
      update journal_entries set posted = true where id = made;
      n_again := n_again + 1;
    end if;
  end loop;

  -- The bills. An order whose goods are all on formal bills in the books is cancelled.
  insert into entity_audit_log (company_id, entity_type, entity_id, entity_doc_no, action, actor_name_snapshot, field_changes, status_snapshot, source, note)
  select co, 'PURCHASE_INVOICE', p.id::text, p.invoice_number, 'CANCEL', who,
    jsonb_build_array(jsonb_build_object('field', 'status', 'from', p.status, 'to', 'CANCELLED')),
    'CANCELLED', 'migration', 'Booked on the supplier''s order and again on the formal bill ' || (select string_agg(f.invoice_number, ', ' order by f.invoice_number)
      from k0509_held h join purchase_invoices f on f.id = h.formal_id where h.order_id = p.id) || ' (' || asked || ')'
  from purchase_invoices p where p.id in (select order_id from k0509_held) and p.id not in (select order_id from k0509_now);
  update purchase_invoices set status = 'CANCELLED', updated_at = now()
  where id in (select order_id from k0509_held) and id not in (select order_id from k0509_now);
  get diagnostics n_cancelled = row_count;

  -- What stays becomes its formal bill. The order's bill takes the first; another gets a bill of its own.
  create temp table k0509_goods on commit drop as
  select k.number, k.order_id, k.day, row_number() over (partition by k.order_id order by k.day, k.number) as nth, g.sen::int as sen,
    g.goods || ' · first booked as ' || p.linked_ac_docno || coalesce('; the rest of it is on ' || (
      select string_agg(x.number, ', ' order by x.number) from (
        select f.invoice_number as number from k0509_held h join purchase_invoices f on f.id = h.formal_id where h.order_id = k.order_id
        union all select o.number from k0509_now o where o.order_id = k.order_id and o.number <> k.number) x), '') as notes
  from k0509_now k join purchase_invoices p on p.id = k.order_id
  cross join lateral (select sum(l.debit_sen) as sen, string_agg(l.description, ', ' order by l.line_no) as goods
    from acc_autocount_pi_lines l where l.company_id = co and l.pi_no = p.autocount_pi_no and l.line_no = any (k.lines)) g;

  insert into entity_audit_log (company_id, entity_type, entity_id, entity_doc_no, action, actor_name_snapshot, field_changes, status_snapshot, source, note)
  select co, 'PURCHASE_INVOICE', p.id::text, p.invoice_number, 'UPDATE', who,
    (select jsonb_agg(jsonb_build_object('field', c.field, 'from', c.was, 'to', c.becomes) order by c.ord) from (values
      (1, 'invoiceNumber', to_jsonb(p.invoice_number), to_jsonb(g.number)), (2, 'supplierInvoiceRef', to_jsonb(p.supplier_invoice_ref), to_jsonb(g.number)),
      (3, 'invoiceDate', to_jsonb(p.invoice_date), to_jsonb(g.day)), (4, 'dueDate', to_jsonb(p.due_date), to_jsonb(g.day)),
      (5, 'totalSen', to_jsonb(p.total_sen), to_jsonb(g.sen)), (6, 'notes', to_jsonb(p.notes), to_jsonb(g.notes))) c(ord, field, was, becomes)
      where c.was is distinct from c.becomes),
    p.status::text, 'migration', 'Booked on the supplier''s order; now its formal bill, as the supplier''s statement has it (' || asked || ')'
  from k0509_goods g join purchase_invoices p on p.id = g.order_id where g.nth = 1;
  update purchase_invoices p set invoice_number = g.number, supplier_invoice_ref = g.number, invoice_date = g.day, due_date = g.day,
    subtotal_sen = g.sen, total_sen = g.sen, notes = g.notes, updated_at = now()
  from k0509_goods g where g.order_id = p.id and g.nth = 1;
  get diagnostics n_renumbered = row_count;

  with new_bills as (
    insert into purchase_invoices (company_id, invoice_number, supplier_invoice_ref, linked_ac_docno, autocount_pi_no, opening_balance, status,
      supplier_id, invoice_date, due_date, currency, exchange_rate, subtotal_sen, total_sen, paid_sen, notes, created_by)
    select co, g.number, g.number, g.number, p.autocount_pi_no, true, 'POSTED', p.supplier_id, g.day, g.day, p.currency, p.exchange_rate,
      g.sen, g.sen, 0, g.notes, p.created_by
    from k0509_goods g join purchase_invoices p on p.id = g.order_id where g.nth > 1
    returning id, invoice_number, invoice_date, total_sen
  )
  insert into entity_audit_log (company_id, entity_type, entity_id, entity_doc_no, action, actor_name_snapshot, field_changes, status_snapshot, source, note)
  select co, 'PURCHASE_INVOICE', b.id::text, b.invoice_number, 'CREATE', who,
    jsonb_build_array(jsonb_build_object('field', 'invoiceDate', 'from', null, 'to', b.invoice_date), jsonb_build_object('field', 'totalSen', 'from', null, 'to', b.total_sen)),
    'POSTED', 'migration', 'A second formal bill of an order that was booked as one, as the supplier''s statement has it (' || asked || ')'
  from new_bills b;
  get diagnostics n_new = row_count;

  -- 3 on the bills: a word in their history.
  insert into entity_audit_log (company_id, entity_type, entity_id, entity_doc_no, action, actor_name_snapshot, status_snapshot, source, note)
  select co, 'PURCHASE_INVOICE', p.id::text, p.invoice_number, 'UPDATE', who, p.status::text, 'migration',
    'In the ledger, ' || (select string_agg(distinct l.notes, ', ') from k0509_unit u join journal_entry_lines l on l.journal_entry_id = b.je_id and l.line_no = u.line
      where u.formal_id = p.id) || ': the unit is the one on the supplier''s order. The amounts stay (' || asked || ')'
  from k0509_back b join purchase_invoices p on p.id = b.bill_id where not b.is_order;

  -- What the supplier is owed: the ledger and the bills went down alike, by what was held twice.
  execute owed into strict after using supplier;
  if (before.ledger_sen - after.ledger_sen, before.bills_sen - after.bills_sen) is distinct from (twice, twice) then
    raise exception '0509: the supplier''s ledger and bills did not both go down by what was held twice; nothing changed';
  end if;
  if (n_back, n_again, n_cancelled, n_renumbered, n_new) is distinct from (20, 15, 6, 14, 2) then
    raise exception '0509: % taken back, % posted again, % bills cancelled, % renumbered, % made: not what was agreed; nothing changed',
      n_back, n_again, n_cancelled, n_renumbered, n_new;
  end if;

  raise notice '0509: % entries taken back, % posted again, % bills cancelled, % renumbered, % made', n_back, n_again, n_cancelled, n_renumbered, n_new;
end
$$;
