-- APPLIED to production on 19 Dec 2026 (16:05 Malaysian time) as migration 0507_cleaning_invoices_team
-- (migrate-production.yml, --only=0507_cleaning_invoices_team, the dry run first, which had it as the only one pending),
-- after #1833 was merged. Kept here, not in migrations-pg: a one-off change of production rows; public.pos_migrations
-- keeps its row. The run ended green ("Applied 1."):
-- "0507: 28 lines of 14 cleaning entries put in Rental, the income in Cleaning; 0 mixed invoices left alone".
-- The engine was deployed after it (deploy-engine-production.yml, part=both, green): from then on a cleaning invoice and
-- the payments on it name their department and team as they are posted.
-- Confirmed before it ran: the owner, 19 Dec 2026, yes to giving the booked ones their team, then to merging #1833.
-- Checked after (read only): the lines written differ from before in their department and team alone, no other line of
-- the ledger moved, and no cleaning invoice in the books is left in Supply chain.
-- 0507_cleaning_invoices_team: the cleaning invoices already in the books go to the team that earned them: Rental, its
-- Cleaning team. The owner, 19 Dec 2026, asked whether the ones already booked should be given the team too: yes.
--
-- Why: cleaning billed to an outside client is a sales invoice of product group CLEANING (engine/backend/src/conts/
-- cleaning-billing.ts). Its entry named no department, and a line that names none reads as Supply chain, so the income
-- showed on the Renovation profit and loss and not on Cleaning's. AutoCount's own cleaning invoices are in Rental, their
-- income in the Cleaning team (0504). From the engine release that comes with this file, a cleaning invoice and the
-- payments on it name their department and team as they are posted (scm/lib/post-si-revenue.ts, acc/payments.ts); this
-- brings the ones posted before it into line.
--
-- What changes: only the department and team of these lines. The income line goes to Rental, Cleaning; the customer's
-- line, and both lines of any payment booked on these invoices, to Rental with no team, as the engine now posts them, so
-- one department's trial balance and aging still net out. No amount, account, date, customer or document changes: the
-- trial balance, the balance sheet and Overall stay as they are. The income leaves Renovation for Rental > Cleaning. The
-- Cleaning P&L page is worked from the cleans and does not change.
--
-- Which lines: the entry of every invoice whose lines are all of group CLEANING, and the payments on it, when the entry
-- is posted and not reversed (a cancelled invoice nets to nothing where it is). Only lines still in Supply chain with no
-- team: a line already placed keeps its place, so running this again changes nothing. No Cleaning team: the income reads
-- as Rental (general), as the engine does it.
--
-- On production on 19 Dec 2026 (read only): every such entry has two lines, both in Supply chain with no team; none has a
-- payment yet; no invoice mixes cleaning with other groups.
-- REVERSAL: the same lines back to department 'supply' with no team.
-- A one-off change of production rows: once applied it moves to docs/data-fixes.
set local search_path = scm, public, extensions;
set local lock_timeout = '5s';

do $$
declare
  co constant bigint := 1;
  team record;
  entries integer;
  mixed integer;
  n integer;
  bad text;
begin
  create temp table inv0507 on commit drop as
  select si.id, si.invoice_number, bool_and(upper(btrim(coalesce(i.item_group, ''))) = 'CLEANING') as all_cleaning
    from sales_invoices si join sales_invoice_items i on i.sales_invoice_id = si.id
   where si.company_id = co
   group by si.id, si.invoice_number
  having bool_or(upper(btrim(coalesce(i.item_group, ''))) = 'CLEANING');
  select count(*) into mixed from inv0507 where not all_cleaning;

  create temp table je0507 on commit drop as
  select j.id, j.je_no from journal_entries j
    join inv0507 v on v.all_cleaning and v.invoice_number = j.source_doc_no
   where j.company_id = co and j.source_type = 'SI' and j.posted and not coalesce(j.reversed, false)
  union
  select j.id, j.je_no from journal_entries j
    join sales_invoice_payments p on p.id::text = j.source_doc_no
    join inv0507 v on v.all_cleaning and v.id = p.sales_invoice_id
   where j.company_id = co and j.source_type = 'SIPAY' and j.posted and not coalesce(j.reversed, false);
  select count(*) into entries from je0507;
  if entries = 0 then
    raise notice '0507: no cleaning invoice in the books (an empty database): nothing to do';
    return;
  end if;

  /* The engine's own rule (conts/sub-departments.ts cleaningTeam): a rental team named for cleaning, one in use first. */
  select id, name into team from acc_sub_departments
   where company_id = co and department = 'rental' and fixed_key is null and name ~* '\mclean'
   order by active desc, sort limit 1;

  update journal_entry_lines l
     set department = 'rental', sub_department_id = case when a.account_type = 'INCOME' then team.id end
    from je0507 j, accounts a
   where l.journal_entry_id = j.id and a.company_id = co and a.account_code = l.account_code
     and l.department = 'supply' and l.sub_department_id is null;
  get diagnostics n = row_count;

  select string_agg(distinct j.je_no, ', ') into bad
    from je0507 j join journal_entry_lines l on l.journal_entry_id = j.id where l.department <> 'rental';
  if bad is not null then
    raise exception '0507: % would still have a line outside Rental; nothing changed', bad;
  end if;
  raise notice '0507: % lines of % cleaning entries put in Rental, the income in %; % mixed invoices left alone',
    n, entries, coalesce(team.name, 'Rental (general)'), mixed;
end $$;
