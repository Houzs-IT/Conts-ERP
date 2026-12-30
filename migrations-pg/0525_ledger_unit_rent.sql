-- 0525_ledger_unit_rent: the Unit report reads a long-term unit's rent from its tenants as the books have it. chew, 22
-- Dec 2026, asked whether a long-term unit let to tenants earns the rent they paid or a monthly amount written in its
-- contract (as a rent to rent does): "A 实际收到的钱" (the money actually received).
--
-- Property OS cannot read the ledger itself (row level security on scm.journal_entries and its lines, as 0220 found for
-- payment requests), so this gives it what the report needs and nothing more: for each unit, day and document, the rent
-- booked on Long Term Income (550-0060) in the Rental department, credit less debit, as the books count it: posted, and
-- on neither side of a reversal pair (engine/backend/src/acc/reversal-pairs.ts countsInTheBooks), in the company's books
-- (company 1, the only one). The P&L reads the same lines for its Rental split (engine/backend/src/conts/
-- pnl-rental-split.ts unitRent) and leaves out a unit's rent the Unit report already counts, so it counts once.
--
--   pos.ledger_unit_rent(p_from date, p_to date)   read only, security definer: unit_id, entry_date, doc_no, amount_sen
--                                                  for each unit, day and document with entry_date in [p_from, p_to).
--
-- Nothing is written. Without it Property OS reads no rent for a long-term unit (functions/_lib/unitReport.ts
-- ledgerUnitRent looks for the function first), as before.
--
-- REVERSAL: drop function pos.ledger_unit_rent(date, date);
--
-- APPLY: production through the GitHub workflow "Apply migrations to production" with only=0525_ledger_unit_rent, the
-- dry run first.

set local lock_timeout = '5s';

create or replace function pos.ledger_unit_rent(p_from date, p_to date)
returns table (unit_id text, entry_date date, doc_no text, amount_sen bigint)
language sql stable security definer
set search_path = ''
as $$
  select l.unit_id::text, j.entry_date, coalesce(j.source_doc_no, j.je_no)::text,
         sum(coalesce(l.credit_sen, 0) - coalesce(l.debit_sen, 0))::bigint
    from scm.journal_entry_lines l
    join scm.journal_entries j on j.id = l.journal_entry_id
   where j.company_id = 1 and j.posted and not coalesce(j.reversed, false) and j.reversed_by_je is null
     and l.account_code = '550-0060' and l.department = 'rental' and l.unit_id is not null
     and j.entry_date >= p_from and j.entry_date < p_to
   group by l.unit_id, j.entry_date, coalesce(j.source_doc_no, j.je_no)
$$;

revoke all on function pos.ledger_unit_rent(date, date) from public;
grant execute on function pos.ledger_unit_rent(date, date) to pos_app;
