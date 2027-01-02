-- APPLIED to production on 21 Dec 2026 (14:00 Malaysian time) as migration 0508_autocount_copies
-- (migrate-production.yml, --only=0508_autocount_copies.sql, the dry run first, which had it as the only one pending),
-- after #1842 was merged. Kept here, not in migrations-pg: a one-off change of production rows; public.pos_migrations
-- keeps its row. The run ended green ("Applied 1."): "0508: 18 AutoCount entries taken back, 4 of them posted again for
-- the rest, 5 opening bills cancelled, 6 payments brought over, 4 put against their bill, 2 requests paid". The engine was
-- not deployed again: no engine code came with it.
-- Confirmed before it ran: the owner, 21 Dec 2026, to the list of 13 groups, then to merging #1842.
-- Checked after (read only): October's and November's profit and loss, the bank account, the suppliers' control, what the
-- open bills ask for and the cost of the projects concerned moved by exactly the amounts worked out before the run; every
-- other month, department and project read the same before and after. The 18 entries each have their contra, every entry
-- balances, and no bank line is matched to an entry taken back. The live Renovation profit and loss and Renovation projects
-- show the new figures.
-- REVERSAL, in one transaction and in this order:
--   (1) the six opening vouchers of k0508_paid (numbered OB-<the payment's number>): take what each advance paid off its
--       bill (scm.settle_api_paid_sen(bill, -applied_sen)), delete its allocation, its advance and the voucher, and set the
--       bills' requests back (PART_PAID where the bill still has a payment, else SUBMITTED);
--   (2) the five opening bills of k0508_opening: status back to POSTED;
--   (3) delete the four entries posted again (ACJ, not reversed, the narration ending in "less <ERP bill>"), then the 18
--       contras (ACJ_REVERSAL whose reversed_by_je is one of k0508_back), and set reversed = false, reversed_by_je = null on
--       the 18. The history rows this writes carry the source 'migration' and the name 'migration 0508'.
--   A one-off change of production rows: once applied it moves to docs/data-fixes.
-- 0508_autocount_copies: where AutoCount and the ERP both booked the same paper, the ERP's stays and AutoCount's goes. The
-- owner, 21 Dec 2026: "13 组都拿掉", to a list of 13 groups. Two had a button in the app and are done; these are the rest.
--
-- Why: AutoCount kept the books until 16 Nov 2026 and its entries came in as journals (source type ACJ). Some supplier
-- bills, their payments and two staff claims were in the ERP as well, or were entered there later from the formal invoice,
-- so their cost stands in the ledger twice, and the opening bills AutoCount left ask for money that has been paid since.
--
-- What changes, company 1 only. No money moves. No bank line, no payment made in the ERP and no formal bill is changed,
-- except that four bills are paid now, by money AutoCount had already sent (4).
--   1. 18 AutoCount entries are taken back, each by a contra on its own day, as acc/autocount-journals.ts
--      reverseAutocountJournals does: any later day reads as if they had never come in.
--   2. The ERP's bills hold only a part of four of the 18. The rest of those is posted again under the same document
--      number, on the same day, accounts and project.
--   3. The five opening bills of those purchases are cancelled. An opening bill has no journal of its own.
--   4. Six of AutoCount's payments for those purchases stay in the ledger. Each becomes an opening voucher that holds an
--      advance, as acc/opening-balances.ts importOpeningAdvances makes them (it posts nothing). Four are put against the ERP
--      bill they paid (scm.apply_supplier_advance); the other two wait for finance.
--   5. A payment request paid through one of those four bills follows its bill (conts/claims-voucher-hooks.ts).
--
-- Rows are named by id. Their dates, accounts, amounts, projects, teams and statuses are checked first against what they
-- were on production on 21 Dec 2026 (one fingerprint): if anything moved since, it stops and nothing changes. At the end
-- each supplier's ledger must have moved by exactly what its bills and advances moved by. On an empty database it does nothing.
set local search_path = scm, public, extensions;
set local lock_timeout = '5s';

do $$
declare
  co constant bigint := 1;
  who constant text := 'migration 0508';
  asked constant text := 'the owner, 21 Dec 2026';
  -- What the rows below were, on production, when this was written.
  written_for constant text := '96567c612bf7bc6116692f982f1007d4';
  -- One of the purchases taken back had its opening bill cancelled on 24 Nov 2026, while its entry stayed in the ledger.
  cancelled_before constant uuid := '65ac3321-da61-4b08-b879-ec709a17f55c';
  sides constant text := $q$
    select s.code,
      (select coalesce(sum(l.credit_sen - l.debit_sen), 0) from journal_entry_lines l join journal_entries j on j.id = l.journal_entry_id
        where j.company_id = 1 and j.posted and not coalesce(j.reversed, false) and j.reversed_by_je is null
          and l.party_type = 'SUPPLIER' and l.party_code = s.code) as ledger_sen,
      (select coalesce(sum(p.total_sen - p.paid_sen), 0) from purchase_invoices p
        where p.company_id = 1 and p.supplier_id = s.id and p.status::text not in ('DRAFT', 'CANCELLED'))
      + (select coalesce(sum(a.total_sen - a.paid_sen), 0) from ap_invoices a
        where a.company_id = 1 and a.supplier_id = s.id and a.status not in ('DRAFT', 'CANCELLED'))
      - (select coalesce(sum(v.amount_sen - v.applied_sen), 0) from acc_supplier_advances v
        where v.company_id = 1 and v.supplier_id = s.id::text) as documents_sen
    from suppliers s where s.company_id = 1 and s.code in (select l.party_code from journal_entry_lines l
      where l.party_type = 'SUPPLIER' and l.journal_entry_id in (select je_id from k0508_back union select je_id from k0508_paid))
  $q$;
  is_now text;
  r record;
  docs text;
  why text;
  series text;
  n int;
  contra uuid;
  again uuid;
  pv uuid;
  put bigint;
  n_back int := 0;
  n_again int := 0;
  n_opening int;
  n_advance int := 0;
  n_put int := 0;
  n_request int;
begin
  -- AutoCount's entry, the ERP's documents that hold the same paper, and the ERP bills to take off what is posted again.
  create temp table k0508_back (je_id uuid primary key, held_by text not null, erp uuid[] not null, less uuid[]) on commit drop;
  insert into k0508_back values
    -- two staff claims, each paid back once
    ('23d5cf66-64ac-4a80-8969-722daedbe670', 'voucher', '{99ba7142-2732-456f-9384-422a2327dece}', null),
    ('f630134b-7171-4a61-a9bd-5a153aa11ac0', 'voucher', '{b59219be-28d6-453f-af0c-9a7ec0b80c0b}', null),
    -- a purchase and its payment, both in the ERP
    ('ff2dd238-1740-4838-bcf7-66a9f2f1a333', 'bill', '{0965e68d-9f5e-472e-a05b-c12e2ba83e40}', null),
    ('4f44bb8b-4398-426f-9c18-90e8515ddedc', 'voucher', '{83ecf7a4-cff3-4fe2-a3e9-fb8fa4823d93}', null),
    ('c1f83c9a-7d2c-4bc5-855d-7c571d1a0e5b', 'bill', '{0991798a-884d-48cf-82a6-62092fd9873a}', null),
    ('cc7d7cf7-ef4b-489c-87fc-39f80d766a2f', 'voucher', '{e1d46e87-4123-4610-b2ef-b6a81f55e378}', null),
    ('5e86d110-33e2-4c85-acf2-7a2d0cc2d378', 'bill', '{8580d0ce-4d96-4ff0-97f7-0427ae76f4b8}', null),
    ('6cc2cea3-04fe-467f-92ac-9cc82d341ae5', 'voucher', '{d4389639-0191-4265-8667-afb8436a793a}', null),
    -- two purchases in the ERP; AutoCount paid them together with a third the ERP does not have
    ('3718d8b9-83ce-4d16-9562-58ea0c80c6ab', 'bill', '{e525fee8-d11d-4cd4-888f-e301a8134a2c}', null),
    ('1d7fac0f-30e5-4bb9-be7e-d6e6df81b1d8', 'bill', '{061b7d7c-a7e6-425b-ae57-01c30a85251e}', null),
    ('5abf6f34-ee1d-4e7e-b4af-05be914ebac4', 'voucher', '{8b738b1a-d4a3-43f8-b186-91a6f180d114,789f5f14-ef01-4b05-aad3-ee4554d5bf2d}',
      '{e525fee8-d11d-4cd4-888f-e301a8134a2c,061b7d7c-a7e6-425b-ae57-01c30a85251e}'),
    -- purchases in the ERP that AutoCount had paid in part or whole
    ('0dc739be-d858-4a93-8554-8b59fce779b6', 'bill', '{6dea65cc-76c8-4e12-9b6b-cbb688cefc37}', null),
    ('119dc92d-c694-4df0-baf8-0e5d2f4f3c09', 'bill', '{498721f3-b158-4465-9abc-ac0615d8f761}', null),
    ('3cebc3c9-953c-4d78-9307-345aa7275f61', 'bill', '{e03dd6b3-5f33-424a-82c4-de1261f32ead}', null),
    ('bf610950-6ffc-4b6f-a53b-8404869b5779', 'bill', '{7f9c349e-ac15-46d5-bb0e-87cf1e6573b8}', null),
    -- purchases whose second half alone is a bill in the ERP
    ('47ca7717-5d0b-4a4f-aeaa-25775f310607', 'bill', '{5b747b65-60f2-4df8-a1da-7529cdc4839b}', '{5b747b65-60f2-4df8-a1da-7529cdc4839b}'),
    ('98a6e13d-4ad7-4ca9-b19c-414029bf7649', 'bill', '{aebd9e2c-7d47-4f88-91ca-1d5f16f57355}', '{aebd9e2c-7d47-4f88-91ca-1d5f16f57355}'),
    ('18bab05e-34c3-447f-8297-a3860525488a', 'bill', '{4f248b99-1cdd-4609-ac86-5af73be342f6}', '{4f248b99-1cdd-4609-ac86-5af73be342f6}');

  -- The opening bill AutoCount left for a purchase, and the ERP bill that purchase is on.
  create temp table k0508_opening (pi_id uuid primary key, bill_id uuid not null) on commit drop;
  insert into k0508_opening values
    ('abe33027-2fb5-477d-b395-0f4ec5c0eea5', '6dea65cc-76c8-4e12-9b6b-cbb688cefc37'),
    ('7bda599c-5a2b-4d13-a6c2-9b6791ced2e5', '498721f3-b158-4465-9abc-ac0615d8f761'),
    ('64cbbe30-e600-4dc8-93c0-c998460eeba7', 'e03dd6b3-5f33-424a-82c4-de1261f32ead'),
    ('cab44df3-6800-4703-9224-d4b1376d9dba', '5b747b65-60f2-4df8-a1da-7529cdc4839b'),
    ('77cf8e74-b3d1-4c36-ba6c-15facd5e1ca5', 'aebd9e2c-7d47-4f88-91ca-1d5f16f57355');

  -- AutoCount's payment that stays, and the ERP bill it paid (null: not put against a bill, finance is asked first).
  create temp table k0508_paid (je_id uuid primary key, bill_id uuid) on commit drop;
  insert into k0508_paid values
    ('85632301-3cb2-47b7-989d-3579cfe0f5ff', '6dea65cc-76c8-4e12-9b6b-cbb688cefc37'),
    ('59ad00fd-fd0b-4d78-a971-69a1f9f5337d', '498721f3-b158-4465-9abc-ac0615d8f761'),
    ('8ee4792c-bc6f-48f6-bb2a-44eaf470194b', 'e03dd6b3-5f33-424a-82c4-de1261f32ead'),
    ('9216f4de-9a3b-480c-ac5c-0fb16f1ed0d2', '7f9c349e-ac15-46d5-bb0e-87cf1e6573b8'),
    ('55234b6d-e1b4-4ad6-a251-4ac6c4cb907c', null),
    ('92d89235-2cc2-49ce-8ff9-8bd72c85a671', null);

  if not exists (select 1 from journal_entries j join k0508_back b on b.je_id = j.id) then
    raise notice '0508: none of the entries is there (an empty database): nothing to do';
    return;
  end if;

  perform 1 from journal_entries where id in (select je_id from k0508_back union select je_id from k0508_paid) for update;
  perform 1 from purchase_invoices where id in (select pi_id from k0508_opening) for update;
  perform 1 from ap_invoices where id in (select bill_id from k0508_opening union select bill_id from k0508_paid) for update;
  perform 1 from payment_requests where ap_invoice_id in (select bill_id from k0508_paid) for update;

  -- Every row it rests on, as it was when the owner said yes.
  select md5(string_agg(x.t, E'\n' order by x.t collate "C")) into is_now from (
    select row('entry', j.id, j.company_id, j.source_type, j.entry_date, j.total_debit_sen, j.total_credit_sen, j.posted,
      coalesce(j.reversed, false), j.reversed_by_je)::text as t
    from journal_entries j where j.id in (select je_id from k0508_back union select je_id from k0508_paid)
    union all
    select row('line', l.journal_entry_id, l.line_no, l.account_code, l.debit_sen, l.credit_sen, l.party_type, l.party_code,
      l.department, l.project_id, l.unit_id, l.sub_department_id)::text
    from journal_entry_lines l where l.journal_entry_id in (select je_id from k0508_back union select je_id from k0508_paid)
    union all
    select row('opening bill', p.id, p.company_id, p.supplier_id, p.status, p.opening_balance, p.total_sen, p.paid_sen)::text
    from purchase_invoices p where p.id in (select pi_id from k0508_opening) or p.id = cancelled_before
    union all
    select row('bill', a.id, a.company_id, a.supplier_id, a.status, a.total_sen, a.paid_sen)::text
    from ap_invoices a where a.id in (select unnest(erp) from k0508_back where held_by = 'bill')
    union all
    select row('bill line', l.invoice_id, l.line_no, l.amount_sen, l.project_id)::text
    from ap_invoice_lines l where l.invoice_id in (select unnest(less) from k0508_back)
    union all
    select row('voucher', v.id, v.company_id, v.status, v.total_sen)::text
    from payment_vouchers v where v.id in (select unnest(erp) from k0508_back where held_by = 'voucher')
    union all
    select row('request', q.id, q.ap_invoice_id, q.type, q.status, q.amount_sen)::text
    from payment_requests q where q.ap_invoice_id in (select bill_id from k0508_paid)
  ) x;
  if is_now is distinct from written_for then
    raise exception '0508: the rows are not what they were on 21 Dec 2026 (%); look at them first; nothing changed', is_now;
  end if;

  execute 'create temp table k0508_was on commit drop as ' || sides;

  -- 1 and 2: the entries taken back, and what is left of four of them.
  for r in
    select j.id, j.je_no, j.entry_date, j.source_doc_no, j.narration, j.total_debit_sen as total_sen, b.held_by, b.erp, b.less
    from k0508_back b join journal_entries j on j.id = b.je_id order by j.entry_date, j.je_no
  loop
    if r.held_by = 'bill' then
      select string_agg(a.invoice_number || coalesce(' (' || a.supplier_invoice_ref || ')', ''), ' and ' order by a.invoice_number) into docs
      from ap_invoices a where a.id = any(r.erp);
      why := 'is ' || case when r.less is null then 'the same purchase as' else 'in part' end || ' the ERP bill ' || docs;
    else
      select string_agg(v.pv_number, ' and ' order by v.pv_number) into docs from payment_vouchers v where v.id = any(r.erp);
      why := 'is ' || case when r.less is null then 'the same payment as' else 'in part' end || ' the ERP voucher ' || docs;
    end if;
    why := why || case when r.less is null then ', kept' else '; the rest is posted again' end || ' (' || asked || ')';

    series := 'JE-' || to_char(r.entry_date, 'YYMM');
    n := next_doc_no_n(series, (select coalesce(max(split_part(j.je_no, '-', 3)::int), 0) from journal_entries j
      where j.je_no ~ ('^' || series || '-[0-9]+$')));
    insert into journal_entries (company_id, je_no, entry_date, source_type, source_doc_no, narration, total_debit_sen, total_credit_sen, reversed_by_je)
    values (co, series || '-' || lpad(n::text, greatest(4, length(n::text)), '0'), r.entry_date, 'ACJ_REVERSAL', r.source_doc_no,
      left('Reversal of ' || r.je_no || ': AutoCount ' || r.source_doc_no || ' ' || why, 500), r.total_sen, r.total_sen, r.id)
    returning id into contra;
    insert into journal_entry_lines (company_id, journal_entry_id, line_no, account_code, debit_sen, credit_sen, party_type, party_code,
      party_name, notes, department, project_id, unit_id, sub_department_id)
    select co, contra, row_number() over (order by l.line_no), l.account_code, l.credit_sen, l.debit_sen, l.party_type, l.party_code,
      l.party_name, trim('Reversal — ' || coalesce(l.notes, '')), l.department, l.project_id, l.unit_id, l.sub_department_id
    from journal_entry_lines l where l.journal_entry_id = r.id;
    update journal_entries set posted = true where id = contra;
    update journal_entries set reversed = true, reversed_by_je = contra where id = r.id;
    n_back := n_back + 1;

    if r.less is not null then
      -- One line a side for each project, so what the ERP's bills hold of a project comes off both sides of it.
      if exists (select 1 from journal_entry_lines l where l.journal_entry_id = r.id
                 group by l.project_id, l.debit_sen > 0 having count(*) > 1 or l.project_id is null) then
        raise exception '0508: an entry to post again has more than one line a side on a project; nothing changed';
      end if;
      select string_agg(a.invoice_number, ' and ' order by a.invoice_number) into docs from ap_invoices a where a.id = any(r.less);
      n := next_doc_no_n(series, 0);
      insert into journal_entries (company_id, je_no, entry_date, source_type, source_doc_no, narration, total_debit_sen, total_credit_sen)
      select co, series || '-' || lpad(n::text, greatest(4, length(n::text)), '0'), r.entry_date, 'ACJ', r.source_doc_no,
        left(r.narration || ' · less ' || docs, 500), left_sen, left_sen
      from (select r.total_sen - sum(a.total_sen) as left_sen from ap_invoices a where a.id = any(r.less)) x
      returning id into again;
      insert into journal_entry_lines (company_id, journal_entry_id, line_no, account_code, debit_sen, credit_sen, party_type, party_code,
        party_name, notes, department, project_id, unit_id, sub_department_id)
      select co, again, row_number() over (order by l.line_no), l.account_code,
        case when l.debit_sen > 0 then l.debit_sen - k.sen else 0 end, case when l.credit_sen > 0 then l.credit_sen - k.sen else 0 end,
        l.party_type, l.party_code, l.party_name, l.notes, l.department, l.project_id, l.unit_id, l.sub_department_id
      from journal_entry_lines l
      cross join lateral (select coalesce(sum(b.amount_sen), 0) as sen from ap_invoice_lines b
        where b.invoice_id = any(r.less) and b.project_id = l.project_id) k
      where l.journal_entry_id = r.id and l.debit_sen + l.credit_sen > k.sen;
      if (select sum(l.debit_sen) from journal_entry_lines l where l.journal_entry_id = again)
        is distinct from (select total_debit_sen::bigint from journal_entries where id = again) then
        raise exception '0508: what is left of an entry does not come to its total less the ERP bills; nothing changed';
      end if;
      update journal_entries set posted = true where id = again;
      n_again := n_again + 1;
    end if;
  end loop;

  -- 3: the opening bills.
  update purchase_invoices set status = 'CANCELLED', updated_at = now()
  where id in (select pi_id from k0508_opening) and status::text = 'POSTED' and opening_balance and paid_sen = 0;
  get diagnostics n_opening = row_count;
  insert into entity_audit_log (company_id, entity_type, entity_id, entity_doc_no, action, actor_name_snapshot, field_changes, status_snapshot, source, note)
  select co, 'PURCHASE_INVOICE', p.id::text, p.invoice_number, 'CANCEL', who,
    jsonb_build_array(jsonb_build_object('field', 'status', 'from', 'POSTED', 'to', 'CANCELLED'),
      jsonb_build_object('field', 'totalSen', 'from', null, 'to', p.total_sen)),
    'CANCELLED', 'migration', 'The same purchase is the ERP bill ' || a.invoice_number || ': AutoCount''s copy is taken back (' || asked || ')'
  from k0508_opening k join purchase_invoices p on p.id = k.pi_id join ap_invoices a on a.id = k.bill_id;

  -- 4: AutoCount's payments that stay.
  for r in
    select j.source_doc_no, j.entry_date, l.account_code, s.id as supplier_id, coalesce(s.name, s.code) as payee, sum(l.debit_sen) as sen,
      k.bill_id, (select a.invoice_number from ap_invoices a where a.id = k.bill_id) as bill_no
    from k0508_paid k join journal_entries j on j.id = k.je_id
    join journal_entry_lines l on l.journal_entry_id = j.id and l.party_type = 'SUPPLIER'
    join suppliers s on s.company_id = co and s.code = l.party_code
    group by j.source_doc_no, j.entry_date, l.account_code, s.id, s.name, s.code, k.bill_id order by j.source_doc_no
  loop
    insert into payment_vouchers (company_id, pv_number, voucher_date, payee_name, supplier_id, credit_account_code, purpose, total_sen, status, opening_balance, notes)
    values (co, 'OB-' || r.source_doc_no, r.entry_date, r.payee, r.supplier_id, r.account_code, 'SUPPLIER_PAYMENT', r.sen, 'POSTED', true,
      'Paid in AutoCount before the books moved over: ' || r.source_doc_no
        || coalesce(', put against ' || r.bill_no || '.', ', not put against a bill yet.'))
    returning id into pv;
    insert into acc_supplier_advances (company_id, supplier_id, pv_id, pv_number, amount_sen, applied_sen)
    values (co, r.supplier_id::text, pv::text, 'OB-' || r.source_doc_no, r.sen, 0);
    n_advance := n_advance + 1;
    put := 0;
    if r.bill_id is not null then
      select x.applied into put from apply_supplier_advance(pv, co, jsonb_build_array(jsonb_build_object('ap_invoice_id', r.bill_id, 'amount_sen', r.sen))) x
      where x.ap_invoice_id = r.bill_id;
      if put is distinct from r.sen::bigint then
        raise exception '0508: an ERP bill does not take the whole of the payment AutoCount made for it; nothing changed';
      end if;
      n_put := n_put + 1;
    end if;
    insert into entity_audit_log (company_id, entity_type, entity_id, entity_doc_no, action, actor_name_snapshot, field_changes, status_snapshot, source, note)
    values (co, 'PAYMENT_VOUCHER', pv::text, 'OB-' || r.source_doc_no, 'CREATE', who,
      jsonb_build_array(jsonb_build_object('field', 'totalSen', 'from', null, 'to', r.sen), jsonb_build_object('field', 'advanceAppliedSen', 'from', 0, 'to', put)),
      'POSTED', 'migration', 'AutoCount''s payment ' || r.source_doc_no || ', brought over as paid ahead'
        || coalesce(' and put against ' || r.bill_no, '') || '. No money moved: it is in the ledger already (' || asked || ')');
  end loop;
  if exists (select 1 from k0508_paid k join ap_invoices a on a.id = k.bill_id where a.status <> 'PAID') then
    raise exception '0508: a bill AutoCount''s payment completes is not paid; nothing changed';
  end if;

  -- 5: the requests paid through those bills (a deposit request has its own amount: none is here).
  update payment_requests set status = 'PAID', updated_at = now()
  where ap_invoice_id in (select bill_id from k0508_paid) and type <> 'DEPOSIT' and status in ('SUBMITTED', 'PART_PAID');
  get diagnostics n_request = row_count;

  -- What each supplier is owed: the ledger and the documents moved alike.
  execute 'create temp table k0508_is on commit drop as ' || sides;
  if exists (
    select 1 from k0508_is i join k0508_was w using (code) join suppliers s on s.company_id = co and s.code = i.code
    left join purchase_invoices p on p.id = cancelled_before and p.supplier_id = s.id
    where i.ledger_sen - w.ledger_sen <> i.documents_sen - w.documents_sen - coalesce(p.total_sen, 0)
  ) then
    raise exception '0508: a supplier''s ledger and documents did not move alike; nothing changed';
  end if;
  if (n_back, n_again, n_opening, n_advance, n_put, n_request) is distinct from (18, 4, 5, 6, 4, 2) then
    raise exception '0508: % taken back, % posted again, % opening bills, % advances, % put, % requests: not what was agreed; nothing changed',
      n_back, n_again, n_opening, n_advance, n_put, n_request;
  end if;

  raise notice '0508: % AutoCount entries taken back, % of them posted again for the rest, % opening bills cancelled, % payments brought over, % put against their bill, % requests paid',
    n_back, n_again, n_opening, n_advance, n_put, n_request;
end
$$;
