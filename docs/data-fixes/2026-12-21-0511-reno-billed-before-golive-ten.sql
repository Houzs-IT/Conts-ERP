-- APPLIED to production on 21 Dec 2026 (17:49 Malaysian time) as migration 0511_reno_billed_before_golive_ten
-- (migrate-production.yml, --only with 0510 before it, the dry run first, which had the two as the only ones pending), after
-- #1851 was merged. Kept here, not in migrations-pg: a one-off change of production rows; public.pos_migrations keeps its
-- row. The run ended green: "0511: 10 contracts corrected, 7 down and 3 up". The engine was deployed right after it.
-- Confirmed before it ran: the owner, 21 Dec 2026, to the ten contracts, then to merging #1851.
-- Checked after (read only): the ten hold the figures worked out before the run, the other 167 renovation contracts read as
-- before, and the live sales orders show the Bill button on the right payment, the contract with 0 included. A contract
-- AutoCount had finished (null since 0510) still has none.
-- REVERSAL, while none of the ten is billed again (what is billed after this carries on from the new figure):
--   update scm.reno_so_contracts c set billed_before_golive_sen = (h.field_changes->0->>'from')::bigint, updated_at = now()
--     from scm.mfg_so_audit_log h where h.so_doc_no = c.so_doc_no and h.actor_name_snapshot = 'migration 0511';
-- 0511_reno_billed_before_golive_ten: ten renovation contracts get the income AutoCount had really taken of them before
-- go-live. The owner, 21 Dec 2026: "帮我改", to a list of the ten.
--
-- Why: AutoCount booked each contract whole to its own advance account when it was signed and took its income from there by
-- month-end journals. The ERP carries on from what AutoCount had taken (reno_so_contracts.billed_before_golive_sen), but the
-- upload asked for what was "invoiced before go-live". On seven of the ten the whole contract was typed, so the ERP reads
-- them as billed to the end: there is no Bill button and the rest of their income cannot be booked. On the other three the
-- figure is below what AutoCount took, so billing them to the end would book that part twice.
--
-- What changes, company 1 only: this one figure on ten contracts, and a line in each order's History. Nothing is posted. The
-- contract, the payments, the instalments and the ledger stay as they are.
--   the new figure = what AutoCount booked of the contract, less what AutoCount left on its advance account
--   booked = what AutoCount collected of it (autocount_received_sen) and what its customer still owed at go-live; where
--            finance never gave the first, the contract at go-live
--
-- The figures are worked out from the books here, not typed. It stops, and nothing changes, when one of the ten is no longer
-- a live contract, has been billed, credited or allocated since, or has anything but its own variation orders on its
-- advance account since AutoCount; or when the ten figures are not the ones checked on production on 21 Dec 2026 (one
-- fingerprint). On an empty database it does nothing. It needs 0510: one of the ten had no income taken, so it gets 0.
set local search_path = scm, public, extensions;
set local lock_timeout = '5s';

do $$
declare
  co constant bigint := 1;
  who constant text := 'migration 0511';
  asked constant text := 'the owner, 21 Dec 2026';
  docs constant text[] := array[
    'TC-SO-2605-003', 'TC-SO-2605-005', 'TC-SO-2605-010', 'TC-SO-2608-003', 'TC-SO-2608-005',
    'TC-SO-2610-018', 'TC-SO-2611-044', 'TC-SO-2611-045', 'TC-SO-2611-047', 'TC-SO-2611-051'];
  -- What each of the ten held and what it gets, on production, when this was written.
  written_for constant text := 'ff77f621fa7395599ae84a75bce6887f';
  why text;
  is_now text;
  n int;
  n_down int;
begin
  if not exists (select 1 from reno_so_contracts where so_doc_no = any (docs)) then
    raise notice '0511: none of the contracts is there (an empty database): nothing to do';
    return;
  end if;

  create temp table k0511 on commit drop as
  select c.so_doc_no as doc, o.status::text as status, c.billed_before_golive_sen as was, (b.booked_sen - a.left_sen)::bigint as is_sen,
         (select coalesce(sum(i.total_sen), 0) from mfg_sales_order_items i where i.doc_no = c.so_doc_no and not i.cancelled)
           - c.golive_contract_sen as orders_sen, a.since_sen
    from reno_so_contracts c
    join mfg_sales_orders o on o.doc_no = c.so_doc_no and o.company_id = co
    -- Its advance account: what AutoCount left there, and what the ERP has put there since.
    cross join lateral (
      select coalesce(sum(l.credit_sen - l.debit_sen) filter (where j.source_type in ('OPENING', 'ACJ')), 0) as left_sen,
             coalesce(sum(l.credit_sen - l.debit_sen) filter (where j.source_type not in ('OPENING', 'ACJ')), 0) as since_sen
        from journal_entry_lines l join journal_entries j on j.id = l.journal_entry_id
       where j.company_id = co and l.account_code = c.advance_account_code
         and j.posted and not coalesce(j.reversed, false) and j.reversed_by_je is null) a
    cross join lateral (
      select coalesce(c.autocount_received_sen
               + (select coalesce(sum(s.total_sen), 0) from sales_invoices s where s.company_id = co and s.debtor_code = o.debtor_code
                     and s.opening_balance and s.status::text not in ('DRAFT', 'CANCELLED'))
               - (select coalesce(sum(p.amount_sen), 0) from customer_credits p where p.company_id = co and p.debtor_code = o.debtor_code
                     and p.source_type = 'OPENING'),
             c.golive_contract_sen) as booked_sen) b
   where c.company_id = co and c.so_doc_no = any (docs);

  select string_agg(p.doc || ' ' || p.why, '; ' order by p.doc) into why from (
    select d.doc, case
        when k.doc is null then 'is not there'
        when k.status not in ('RENO_CONFIRMED', 'RENO_IN_PROGRESS', 'RENO_COMPLETED') then 'is ' || k.status
        when exists (select 1 from sales_invoices s where s.company_id = co and s.so_doc_no = k.doc and s.status::text <> 'CANCELLED')
          or exists (select 1 from reno_instalment_bills b left join sales_invoices s on s.id = b.sales_invoice_id
                      left join acc_credit_notes t on t.id = b.credit_note_id
                      where b.so_doc_no = k.doc and coalesce(s.status::text, '') <> 'CANCELLED' and coalesce(t.status, '') <> 'CANCELLED')
          then 'has been billed'
        when exists (select 1 from reno_contract_credits t where t.so_doc_no = k.doc) then 'has a credit note'
        when exists (select 1 from reno_revenue_allocations t where t.so_doc_no = k.doc) then 'has income allocated'
        when k.orders_sen <> k.since_sen then 'has more than its variation orders on its advance account'
      end as why
      from unnest(docs) as d (doc) left join k0511 k on k.doc = d.doc) p
   where p.why is not null;
  if why is not null then raise exception '0511: %. Nothing changed.', why; end if;

  select md5(string_agg(doc || '|' || was || '|' || is_sen, ';' order by doc collate "C")) into is_now from k0511;
  if is_now is distinct from written_for then
    raise exception '0511: the figures are not the ones checked (%): something moved since. Nothing changed.', is_now;
  end if;

  update reno_so_contracts c set billed_before_golive_sen = k.is_sen, updated_at = now() from k0511 k where k.doc = c.so_doc_no;
  get diagnostics n = row_count;
  if n <> array_length(docs, 1) then raise exception '0511: % contracts instead of %. Nothing changed.', n, array_length(docs, 1); end if;

  insert into mfg_so_audit_log (so_doc_no, company_id, action, actor_name_snapshot, field_changes, status_snapshot, source, note)
  select k.doc, co, 'golive_correction', who,
         jsonb_build_array(jsonb_build_object('field', 'billed_before_golive_sen', 'from', k.was, 'to', k.is_sen)), k.status, 'migration',
         'Billed before go-live RM ' || to_char(k.was / 100.0, 'FM999,999,990.00') || ' → RM ' || to_char(k.is_sen / 100.0, 'FM999,999,990.00')
           || ': the income AutoCount had taken of it, from the books (' || asked || ')'
    from k0511 k;

  select count(*) into n_down from k0511 where is_sen < was;
  raise notice '0511: % contracts corrected, % down and % up', n, n_down, n - n_down;
end $$;
