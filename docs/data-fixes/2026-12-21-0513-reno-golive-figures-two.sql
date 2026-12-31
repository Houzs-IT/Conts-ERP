-- APPLIED to production on 21 Dec 2026 (19:11 Malaysian time) as migration 0513_reno_golive_figures_two
-- (migrate-production.yml, --only=0513_reno_golive_figures_two, the dry run first, which had it as the only one pending),
-- after #1856 was merged. Kept here, not in migrations-pg: a one-off change of production rows; public.pos_migrations
-- keeps its row. The run ended green: "0513: 2 contracts corrected". The engine was not deployed for it: no engine code
-- came with it.
-- Confirmed before it ran: the owner, 21 Dec 2026, "帮我改对" to the two, then "合并" to the pull request.
-- Checked after (read only): the two contracts hold the figures worked out before the run, each with its line in History;
-- the other 175 contracts read the same before and after, and the ledger has no entry from it. The live sales orders and
-- Renovation projects show the new figures, and the one hardly begun has its Bill button.
-- 0513_reno_golive_figures_two: two old renovation contracts get what AutoCount had really billed and collected of them
-- before go-live. The owner, 21 Dec 2026: "帮我改对", to the two.
--
-- Why: AutoCount booked the other old contracts whole when they were signed. These two it never did: it billed some lines of
-- the order by ordinary invoices, to a customer code of its own, and nothing ever went through the contract's advance
-- account. Go-live took the whole contract as it stood then and left the other two figures blank, which reads as billed
-- whole and paid whole (0510). So the sales order and Renovation projects show more billed and more received than AutoCount
-- had, and one of the two, hardly begun, has no Bill button.
--
-- What changes, company 1 only: three figures on each of the two contracts, and a line in each order's History.
--   billed before go-live     the order lines AutoCount had billed, by line number (some were taken out by a VO since; they count)
--   collected before go-live  that, less what its AutoCount customer still owed at go-live, plus what it had paid ahead
--   contract at go-live       what was billed: all that AutoCount booked of it, as scm/lib/renovation-from-order seeds a
--                             contract AutoCount had only begun to bill
-- Nothing is posted. The orders, payments, instalments and the ledger stay as they are. What AutoCount never booked of a
-- contract is then still to post, so finance sees "Post contract" on the sales order, as after any change of a contract.
--
-- The figures are worked out from the books here, not typed. It stops, and nothing changes, when one of the two is no longer
-- a live contract, has been billed, credited or allocated, or has anything on its advance account; or when the figures are
-- not the ones checked on production on 21 Dec 2026 (one fingerprint). On an empty database it does nothing.
-- A one-off change of production rows: once applied it moves to docs/data-fixes.
--
-- REVERSAL, while neither is billed or posted (what is billed after this carries on from the new figures):
--   update scm.reno_so_contracts c set golive_contract_sen = (h.field_changes->0->>'from')::bigint,
--          billed_before_golive_sen = (h.field_changes->1->>'from')::bigint,
--          autocount_received_sen = (h.field_changes->2->>'from')::bigint, updated_at = now()
--     from scm.mfg_so_audit_log h where h.so_doc_no = c.so_doc_no and h.actor_name_snapshot = 'migration 0513';
set local search_path = scm, public, extensions;
set local lock_timeout = '5s';

do $$
declare
  co constant bigint := 1;
  who constant text := 'migration 0513';
  asked constant text := 'the owner, 21 Dec 2026';
  -- What each of the two held and what it gets, on production, when this was written.
  written_for constant text := '7e92c6c8801ea7e80586f332a6f31519';
  why text;
  is_now text;
  n int;
begin
  create temp table k0513_of (doc text primary key, billed_lines int[] not null, ac_customer text not null) on commit drop;
  insert into k0513_of values
    ('TC-SO-2509-005', array[29], '301-M002'),
    ('TC-SO-2511-005', array[1, 2, 3, 4, 5, 6, 7, 8, 16, 18, 19, 20, 21, 22, 23, 24, 30, 31, 32, 34], '301-M023');

  if not exists (select 1 from reno_so_contracts where so_doc_no in (select doc from k0513_of)) then
    raise notice '0513: neither contract is there (an empty database): nothing to do';
    return;
  end if;

  create temp table k0513 on commit drop as
  select t.doc, o.status::text as status, c.advance_account_code as advance, c.golive_contract_sen as was_contract,
         c.billed_before_golive_sen as was_billed, c.autocount_received_sen as was_received,
         b.sen as billed, (b.sen - w.sen)::bigint as received
    from k0513_of t
    join reno_so_contracts c on c.so_doc_no = t.doc and c.company_id = co
    join mfg_sales_orders o on o.doc_no = c.so_doc_no and o.company_id = co
    cross join lateral (
      select coalesce(sum(i.total_sen), 0)::bigint as sen from mfg_sales_order_items i
       where i.doc_no = t.doc and i.line_no = any (t.billed_lines)) b
    -- What its AutoCount customer still owed at go-live, less what it had paid ahead.
    cross join lateral (
      select (select coalesce(sum(s.total_sen), 0) from sales_invoices s where s.company_id = co and s.debtor_code = t.ac_customer
                 and s.opening_balance and s.status::text not in ('DRAFT', 'CANCELLED'))
           - (select coalesce(sum(p.amount_sen), 0) from customer_credits p where p.company_id = co and p.debtor_code = t.ac_customer
                 and p.source_type = 'OPENING') as sen) w;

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
        when exists (select 1 from journal_entry_lines l join journal_entries j on j.id = l.journal_entry_id
                      where j.company_id = co and l.account_code = k.advance) then 'has something on its advance account'
      end as why
      from k0513_of t left join k0513 k on k.doc = t.doc) p
   where p.why is not null;
  if why is not null then raise exception '0513: %. Nothing changed.', why; end if;

  select md5(string_agg(concat_ws('|', doc, coalesce(was_contract::text, '-'), coalesce(was_billed::text, '-'),
                                  coalesce(was_received::text, '-'), billed, received), ';' order by doc collate "C"))
    into is_now from k0513;
  if is_now is distinct from written_for then
    raise exception '0513: the figures are not the ones checked (%): something moved since. Nothing changed.', is_now;
  end if;

  update reno_so_contracts c
     set golive_contract_sen = k.billed, billed_before_golive_sen = k.billed, autocount_received_sen = k.received, updated_at = now()
    from k0513 k where k.doc = c.so_doc_no;
  get diagnostics n = row_count;
  if n <> 2 then raise exception '0513: % contracts instead of 2. Nothing changed.', n; end if;

  insert into mfg_so_audit_log (so_doc_no, company_id, action, actor_name_snapshot, field_changes, status_snapshot, source, note)
  select k.doc, co, 'golive_correction', who,
         jsonb_build_array(
           jsonb_build_object('field', 'golive_contract_sen', 'from', k.was_contract, 'to', k.billed),
           jsonb_build_object('field', 'billed_before_golive_sen', 'from', k.was_billed, 'to', k.billed),
           jsonb_build_object('field', 'autocount_received_sen', 'from', k.was_received, 'to', k.received)),
         k.status, 'migration',
         'Before go-live AutoCount had billed RM ' || to_char(k.billed / 100.0, 'FM999,999,990.00') || ' and collected RM '
           || to_char(k.received / 100.0, 'FM999,999,990.00') || ' of it, not the whole contract of RM '
           || to_char(k.was_contract / 100.0, 'FM999,999,990.00') || ' (from the books; ' || asked || ')'
    from k0513 k;

  raise notice '0513: 2 contracts corrected';
end $$;
