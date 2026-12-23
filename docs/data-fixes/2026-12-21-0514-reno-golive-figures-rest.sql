-- APPLIED to production on 21 Dec 2026 (19:54 Malaysian time) as migration 0514_reno_golive_figures_rest
-- (migrate-production.yml, --only, the dry run first, which had it as the only one pending), after #1859 was merged. Kept
-- here, not in migrations-pg: a one-off change of production rows; public.pos_migrations keeps its row. The run ended green:
-- "0514: 26 contracts corrected; moved 6, posted 4, taken_back 12". No program file changed, so nothing was deployed.
-- Confirmed before it ran: the owner, 21 Dec 2026, to the list of the 26, then to merging #1859.
-- Checked after (read only): the 22 entries are posted and balance, and every contra is paired with its original; 25 accounts
-- hold exactly what is left to bill of their contract, the 26th that and the variation order its sales order does not have; the
-- other 151 renovation contracts, their bills and every payment read as before; the app's own code reads all 177 as the trial
-- did; four live sales orders and Renovation projects show the new figures.
-- 0514_reno_golive_figures_rest: the 26 old renovation contracts left whose go-live figures do not agree with AutoCount's
-- books are put right together. The owner, 21 Dec 2026: "一次改完", to the list of the 26.
--
-- Why: AutoCount booked each old contract whole to an accrual sales account and took its income from there by month-end
-- journals. The ERP carries on from three things (reno_so_contracts): what AutoCount had booked of the contract
-- (golive_contract_sen), the income it had taken (billed_before_golive_sen), and the account. 0511 to 0513 corrected 16
-- contracts; then every contract was checked against AutoCount's own lists. On these 26 one of the three is wrong: the Bill
-- button is missing or would ask for a wrong amount, and ten customers are charged, or credited, twice for what AutoCount had
-- booked already.
--
-- What changes, company 1 only. No money moves. No sales order, bill, payment or income is touched.
--   1. All 26: the income taken before go-live = what AutoCount had booked of the contract, less what it left on its account.
--      Booked ("booked_by") is the figure held now ('same'); or the contract as it stands, where AutoCount had booked its
--      variation orders too ('order'); or what its customer had paid and still owed at go-live ('paid').
--   2. Six are linked to another account than the one AutoCount kept them on: its balance is moved to the contract's account,
--      one journal each, on the day the ERP took over.
--   3. Nine have a variation order posted that AutoCount's figure already held, and one contract AutoCount had booked was
--      entered as new. Those 12 entries are taken back, each by a contra on its own day, as acc/engine.ts reverseJournal does.
--      On four a part was new: it is posted again as one variation entry, on the day of the last entry taken back. The
--      contract entered as new is linked to AutoCount's account.
--   4. A line in each order's History.
-- One contract is left with something to post: AutoCount had billed a variation order its sales order does not have, so finance
-- sees "Post contract" there until it is added.
--
-- Only which contract is which case is written here; every amount is worked out from the books. It stops, and nothing changes,
-- when one of the 26 is no longer a live contract, has been billed, credited or allocated, has an entry on its accounts that is
-- not AutoCount's or its own, or does not come to its sales order; when the figures are not the ones checked on production on
-- 21 Dec 2026 (one fingerprint; a variation order posted since does not matter); or when, at the end, an account does not hold
-- what is left to bill of its contract. On an empty database it does nothing.
--
-- REVERSAL, in one transaction, while none of the 26 is billed (what is billed after this carries on from the new figures):
--   update scm.reno_so_contracts c set billed_before_golive_sen = (h.was->>'billed_before_golive_sen')::bigint,
--          golive_contract_sen = case when h.was ? 'golive_contract_sen' then (h.was->>'golive_contract_sen')::bigint else c.golive_contract_sen end,
--          advance_account_code = coalesce(h.was->>'advance_account_code', c.advance_account_code), updated_at = now()
--     from (select l.so_doc_no, jsonb_object_agg(x->>'field', x->'from') as was from scm.mfg_so_audit_log l, jsonb_array_elements(l.field_changes) x
--            where l.actor_name_snapshot = 'migration 0514' group by l.so_doc_no) h where h.so_doc_no = c.so_doc_no;
--   create temp table k0514_made on commit drop as select j.id, j.reversed_by_je from scm.journal_entries j
--     where j.je_no in (select x->>'to' from scm.mfg_so_audit_log l, jsonb_array_elements(l.field_changes) x
--                        where l.actor_name_snapshot = 'migration 0514' and x->>'field' like 'journal_entry_%');
--   update scm.journal_entries set reversed = false, reversed_by_je = null where id in (select reversed_by_je from k0514_made);
--   delete from scm.journal_entry_lines where journal_entry_id in (select id from k0514_made);
--   delete from scm.journal_entries where id in (select id from k0514_made);
set local search_path = scm, public, extensions;
set local lock_timeout = '5s';

do $$
declare
  co constant bigint := 1;
  who constant text := 'migration 0514';
  asked constant text := 'the owner, 21 Dec 2026';
  -- The day the ERP took over from AutoCount: before any entry of the ERP's own on these contracts.
  took_over constant date := date '2026-11-17';
  -- What each of the 26 held and what it gets, on production, when this was written.
  written_for constant text := 'd3f250f5c07dd223f99abbf27719fb68';
  why text;
  is_now text;
  r record;
  series text;
  n int;
  made uuid;
  made_no text;
begin
  create temp table k0514_of (
    doc text primary key,
    booked_by text not null check (booked_by in ('same', 'order', 'paid')),
    ac_customer text,                       -- 'paid': the customer code AutoCount kept it under (none: it owed nothing)
    ac_account text,                        -- where AutoCount kept it, when that is not the account it is linked to
    relink boolean not null default false,  -- link it there; else AutoCount's balance comes to the account it is linked to
    undo text[] not null default '{}',      -- its entries that AutoCount had booked already
    again boolean not null default false,   -- a part of those was new
    vo_missing boolean not null default false  -- AutoCount had billed a variation order the sales order does not have
  ) on commit drop;
  -- Only the income taken was given wrong (on one the contract too: its variation order was booked by AutoCount).
  insert into k0514_of (doc, booked_by) values
    ('TC-SO-2603-001', 'order'), ('TC-SO-2603-002', 'same'), ('TC-SO-2603-009', 'same'), ('TC-SO-2603-010', 'same'),
    ('TC-SO-2604-002', 'same'), ('TC-SO-2604-005', 'same'), ('TC-SO-2604-006', 'same'), ('TC-SO-2605-008', 'same'),
    ('TC-SO-2607-003', 'same'), ('TC-SO-2609-002', 'same');
  -- AutoCount kept it on another account.
  insert into k0514_of (doc, booked_by, ac_account, vo_missing) values
    ('TC-SO-2603-008', 'same', '480-A012', false), ('TC-SO-2603-012', 'same', '480-T001', false),
    ('TC-SO-2603-013', 'order', '408-A005', false), ('TC-SO-2604-009', 'same', '480-E002', false),
    ('TC-SO-2606-003', 'paid', '480-A008', true), ('TC-SO-2610-068', 'same', '481-S032', false);
  -- AutoCount's figure already held a variation order posted since.
  insert into k0514_of (doc, booked_by, ac_customer, undo, again) values
    ('TC-SO-2604-008', 'paid', '301-M103', array['TC-SO-2604-008-1'], true),
    ('TC-SO-2605-007', 'same', null, array['TC-SO-2605-007-1'], false),
    ('TC-SO-2606-002', 'order', null, array['TC-SO-2606-002-1'], false),
    ('TC-SO-2607-001', 'order', null, array['TC-SO-2607-001-1'], false),
    ('TC-SO-2607-002', 'paid', '301-M140', array['TC-SO-2607-002-1'], true),
    ('TC-SO-2608-004', 'order', null, array['TC-SO-2608-004-1'], false),
    ('TC-SO-2610-006', 'paid', '301-M154', array['TC-SO-2610-006-1'], true),
    ('TC-SO-2610-012', 'order', null, array['TC-SO-2610-012-1'], false),
    ('TC-SO-2610-022', 'order', null, array['TC-SO-2610-022-1'], false);
  -- Entered as new, though AutoCount had booked it.
  insert into k0514_of (doc, booked_by, ac_customer, ac_account, relink, undo, again) values
    ('TC-SO-2611-050', 'paid', '302-M003', '481-A022', true, array['TC-SO-2611-050', 'TC-SO-2611-050-1', 'TC-SO-2611-050-2'], true);

  if not exists (select 1 from reno_so_contracts where so_doc_no in (select doc from k0514_of)) then
    raise notice '0514: none of the contracts is there (an empty database): nothing to do';
    return;
  end if;
  perform 1 from reno_so_contracts where so_doc_no in (select doc from k0514_of) for update;

  create temp table k0514 on commit drop as
  select t.*, o.status::text as status, i.sen as order_sen,
         c.golive_contract_sen as was_booked, c.billed_before_golive_sen as was_billed, c.advance_account_code as was_account,
         b.booked, b.booked - e.left_sen as billed, case when t.relink then t.ac_account else c.advance_account_code end as account,
         e.left_sen, e.undone, e.n_undone, e.n_other, i.sen - b.booked - e.kept as rest
    from k0514_of t
    join reno_so_contracts c on c.so_doc_no = t.doc and c.company_id = co
    join mfg_sales_orders o on o.doc_no = t.doc and o.company_id = co
    -- The contract as it stands (acc/reno-ledger contractPostedSen).
    cross join lateral (
      select coalesce(sum(x.total_sen), 0)::bigint as sen from mfg_sales_order_items x
       where x.doc_no = t.doc and not coalesce(x.cancelled, false) and coalesce(x.item_code, '') <> 'RENO-CREDIT') i
    -- What counts on its accounts: AutoCount's own, the contract's entries taken back, its other ones, and anything else.
    cross join lateral (
      select coalesce(sum(x.sen) filter (where x.is_of = 'autocount'), 0)::bigint as left_sen,
             coalesce(sum(x.sen) filter (where x.is_of = 'undone'), 0)::bigint as undone,
             count(distinct x.id) filter (where x.is_of = 'undone') as n_undone,
             coalesce(sum(x.sen) filter (where x.is_of = 'kept'), 0)::bigint as kept,
             count(*) filter (where x.is_of = 'other') as n_other
        from (
          select j.id, l.credit_sen - l.debit_sen as sen, case
              when j.source_type in ('OPENING', 'ACJ') and l.account_code = coalesce(t.ac_account, c.advance_account_code) then 'autocount'
              when j.source_type not in ('RCON', 'RVO') or l.account_code <> c.advance_account_code then 'other'
              when j.source_doc_no = any (t.undo) then 'undone'
              when j.source_doc_no = t.doc or j.source_doc_no like t.doc || '-%' then 'kept'
              else 'other' end as is_of
            from journal_entry_lines l join journal_entries j on j.id = l.journal_entry_id
           where j.company_id = co and l.account_code in (c.advance_account_code, t.ac_account)
             and j.posted and not coalesce(j.reversed, false) and j.reversed_by_je is null) x) e
    cross join lateral (
      select (case t.booked_by
          when 'same' then c.golive_contract_sen
          when 'order' then i.sen - e.kept
          else c.autocount_received_sen
               + (select coalesce(sum(s.total_sen), 0) from sales_invoices s where s.company_id = co and s.debtor_code = t.ac_customer
                     and s.opening_balance and s.status::text not in ('DRAFT', 'CANCELLED'))
               - (select coalesce(sum(p.amount_sen), 0) from customer_credits p where p.company_id = co and p.debtor_code = t.ac_customer
                     and p.source_type = 'OPENING')
        end)::bigint as booked) b;

  select string_agg(p.doc || ' ' || p.why, '; ' order by p.doc) into why from (
    select t.doc, case
        when k.doc is null then 'is not there'
        when k.status not in ('RENO_CONFIRMED', 'RENO_IN_PROGRESS', 'RENO_COMPLETED') then 'is ' || k.status
        when exists (select 1 from sales_invoices s where s.company_id = co and s.so_doc_no = k.doc and s.status::text <> 'CANCELLED')
          or exists (select 1 from reno_instalment_bills b left join sales_invoices s on s.id = b.sales_invoice_id
                      left join acc_credit_notes c on c.id = b.credit_note_id
                      where b.so_doc_no = k.doc and coalesce(s.status::text, '') <> 'CANCELLED' and coalesce(c.status, '') <> 'CANCELLED')
          then 'has been billed'
        when exists (select 1 from reno_contract_credits c where c.so_doc_no = k.doc) then 'has a credit note'
        when exists (select 1 from reno_revenue_allocations a where a.so_doc_no = k.doc) then 'has income allocated'
        when k.n_undone <> cardinality(t.undo) then 'does not have the entries to take back'
        when k.n_other > 0 then 'has entries on its accounts that are not AutoCount''s or its own'
        -- One shares its account with a contract billed whole, which has nothing left on it.
        when exists (select 1 from reno_so_contracts c where c.company_id = co and c.so_doc_no <> k.doc
                      and c.advance_account_code in (k.was_account, k.ac_account)
                      and (c.golive_contract_sen is null or coalesce(c.billed_before_golive_sen, c.golive_contract_sen) <> c.golive_contract_sen))
          then 'shares its account with a contract that is not billed whole'
        when t.ac_account is not null and k.left_sen <= 0 then 'has nothing on AutoCount''s account'
        when (k.rest <> 0) is distinct from (t.again or t.vo_missing) then 'does not come to its sales order'
      end as why
      from k0514_of t left join k0514 k on k.doc = t.doc) p
   where p.why is not null;
  if why is not null then raise exception '0514: %. Nothing changed.', why; end if;

  select md5(string_agg(concat_ws('|', doc, coalesce(was_booked::text, '-'), coalesce(was_billed::text, '-'), was_account,
                                  booked, billed, account, left_sen, undone, rest), ';' order by doc collate "C"))
    into is_now from k0514;
  if is_now is distinct from written_for then
    raise exception '0514: the figures are not the ones checked (%): something moved since. Nothing changed.', is_now;
  end if;

  -- 2 and 3: the ledger, by day.
  create temp table k0514_made (doc text not null, step text not null, je_no text not null, of_no text) on commit drop;
  for r in
    select 'moved' as step, k.doc, took_over as on_day, 'MANUAL' as source_type, k.doc as source_doc_no, null::uuid as of_je, null::text as of_no,
           k.left_sen as sen, k.ac_account as from_account, k.account,
           'Accrual sales of ' || k.doc || ' moved from ' || k.ac_account || ', where AutoCount kept it, to ' || k.account as says
      from k0514 k where k.ac_account is not null and not k.relink
    union all
    select 'taken_back', k.doc, j.entry_date, j.source_type || '_REVERSAL', j.source_doc_no, j.id, j.je_no,
           j.total_debit_sen, null, null, 'Reversal of ' || j.je_no || ': AutoCount had booked it already'
      from k0514 k join journal_entries j on j.company_id = co and j.source_type in ('RCON', 'RVO') and j.source_doc_no = any (k.undo)
       and j.posted and not coalesce(j.reversed, false) and j.reversed_by_je is null
    union all
    -- Numbered on from every change ever posted on the contract, as acc/reno-ledger postContractChange does.
    select 'posted', k.doc, j.entry_date, 'RVO', k.doc || '-' || (
             select max(substr(v.source_doc_no, length(k.doc) + 2)::int) + 1 from journal_entries v
              where v.company_id = co and v.source_type = 'RVO' and v.source_doc_no ~ ('^' || k.doc || '-[0-9]+$')),
           j.id, null, k.rest, null, k.account,
           'Renovation contract ' || k.doc || case when k.rest > 0 then ' increased' else ' reduced' end || ' by variation, the part AutoCount had not booked'
      from k0514 k cross join lateral (
        select x.id, x.entry_date from journal_entries x
         where x.company_id = co and x.source_type in ('RCON', 'RVO') and x.source_doc_no = any (k.undo)
           and x.posted and not coalesce(x.reversed, false) and x.reversed_by_je is null
         order by x.entry_date desc, x.je_no desc limit 1) j
     where k.again
     order by on_day, step desc, doc, of_no
  loop
    series := 'JE-' || to_char(r.on_day, 'YYMM');
    n := next_doc_no_n(series, (select coalesce(max(split_part(j.je_no, '-', 3)::int), 0) from journal_entries j
      where j.je_no ~ ('^' || series || '-[0-9]+$')));
    made_no := series || '-' || lpad(n::text, greatest(4, length(n::text)), '0');
    insert into journal_entries (company_id, je_no, entry_date, source_type, source_doc_no, narration, total_debit_sen, total_credit_sen, reversed_by_je)
    values (co, made_no, r.on_day, r.source_type, r.source_doc_no, r.says || ' (' || asked || ')', abs(r.sen), abs(r.sen),
      case when r.step = 'taken_back' then r.of_je end)
    returning id into made;

    if r.step = 'moved' then
      insert into journal_entry_lines (company_id, journal_entry_id, line_no, account_code, debit_sen, credit_sen, department)
      values (co, made, 1, r.from_account, r.sen, 0, 'supply'), (co, made, 2, r.account, 0, r.sen, 'supply');
    elsif r.step = 'taken_back' then
      insert into journal_entry_lines (company_id, journal_entry_id, line_no, account_code, debit_sen, credit_sen, party_type, party_code,
        party_name, notes, department, project_id, unit_id, sub_department_id)
      select co, made, l.line_no, l.account_code, l.credit_sen, l.debit_sen, l.party_type, l.party_code, l.party_name, l.notes, l.department,
             l.project_id, l.unit_id, l.sub_department_id
        from journal_entry_lines l where l.journal_entry_id = r.of_je;
    else
      -- The customer and the account of the entry it takes the place of: the customer is debited when the contract grew.
      insert into journal_entry_lines (company_id, journal_entry_id, line_no, account_code, debit_sen, credit_sen, party_type, party_code, party_name, department)
      select co, made, case when x.debit then 1 else 2 end, case when l.party_type is null then r.account else l.account_code end,
             case when x.debit then abs(r.sen) else 0 end, case when x.debit then 0 else abs(r.sen) end,
             l.party_type, l.party_code, l.party_name, l.department
        from journal_entry_lines l cross join lateral (select (l.party_type is not null) = (r.sen > 0) as debit) x
       where l.journal_entry_id = r.of_je;
    end if;
    update journal_entries set posted = true, posted_at = now() where id = made;
    if r.step = 'taken_back' then
      update journal_entries set reversed = true, reversed_by_je = made where id = r.of_je;
    end if;
    insert into k0514_made values (r.doc, r.step, made_no, r.of_no);
  end loop;

  -- 1: the figures and the account.
  update reno_so_contracts c
     set golive_contract_sen = k.booked, billed_before_golive_sen = k.billed, advance_account_code = k.account, updated_at = now()
    from k0514 k where k.doc = c.so_doc_no;
  get diagnostics n = row_count;
  if n <> 26 then raise exception '0514: % contracts instead of 26. Nothing changed.', n; end if;

  -- 4: the History.
  insert into mfg_so_audit_log (so_doc_no, company_id, action, actor_name_snapshot, field_changes, status_snapshot, source, note)
  select k.doc, co, 'golive_correction', who,
         (select jsonb_agg(jsonb_build_object('field', f.field, 'from', f.was, 'to', f.became) order by f.place, f.became::text) from (
            select 1 as place, 'golive_contract_sen' as field, to_jsonb(k.was_booked) as was, to_jsonb(k.booked) as became where k.was_booked is distinct from k.booked
            union all select 2, 'billed_before_golive_sen', to_jsonb(k.was_billed), to_jsonb(k.billed)
            union all select 3, 'advance_account_code', to_jsonb(k.was_account), to_jsonb(k.account) where k.was_account <> k.account
            union all select 4, 'journal_entry_' || m.step, to_jsonb(m.of_no), to_jsonb(m.je_no) from k0514_made m where m.doc = k.doc) f),
         k.status, 'migration',
         'Before go-live AutoCount had booked RM ' || to_char(k.booked / 100.0, 'FM999,999,990.00') || ' of this contract and taken RM '
           || to_char(k.billed / 100.0, 'FM999,999,990.00') || ' of it to income'
           || coalesce('. ' || (select string_agg(m.of_no, ', ' order by m.of_no) from k0514_made m where m.doc = k.doc and m.step = 'taken_back')
                || ' taken back: AutoCount had it already', '')
           || coalesce('. ' || (select m.je_no from k0514_made m where m.doc = k.doc and m.step = 'posted') || ' posts the part AutoCount had not booked', '')
           || coalesce('. ' || (select m.je_no from k0514_made m where m.doc = k.doc and m.step = 'moved') || ' moves its balance from ' || k.ac_account
                || ', where AutoCount kept it', '')
           || case when k.relink then '. Linked to ' || k.account || ', where AutoCount kept it' else '' end
           || case when k.vo_missing then '. AutoCount had billed a variation order this order does not have yet' else '' end
           || ' (from the books; ' || asked || ')'
    from k0514 k;

  -- Read again: each account holds what is left to bill of its contract, and the other one (AutoCount's, or the one it leaves) nothing.
  select string_agg(k.doc, ', ' order by k.doc) into why from k0514 k
    cross join lateral (
      select coalesce(sum(l.credit_sen - l.debit_sen) filter (where l.account_code = k.account), 0) as own_sen,
             coalesce(sum(l.credit_sen - l.debit_sen) filter (where l.account_code <> k.account), 0) as other_sen
        from journal_entry_lines l join journal_entries j on j.id = l.journal_entry_id
       where j.company_id = co and l.account_code in (k.account, k.was_account, k.ac_account)
         and j.posted and not coalesce(j.reversed, false) and j.reversed_by_je is null) a
   where a.own_sen <> k.order_sen - k.billed - case when k.vo_missing then k.rest else 0 end or a.other_sen <> 0;
  if why is not null then raise exception '0514: % would not hold what is left to bill on its account. Nothing changed.', why; end if;

  select string_agg(s.step || ' ' || s.n, ', ' order by s.step) into is_now from (select m.step, count(*) as n from k0514_made m group by m.step) s;
  if is_now is distinct from 'moved 6, posted 4, taken_back 12' then raise exception '0514: the entries made are %. Nothing changed.', is_now; end if;
  raise notice '0514: 26 contracts corrected; journal entries: %', is_now;
end $$;
