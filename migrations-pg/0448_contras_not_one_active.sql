-- 0448_contras_not_one_active: a document's contras no longer count as its "one active entry", so a posted document can
-- be edited (reversed and posted again) more than once (chew, 4 Dec 2026, on TC-API-2610-028: "the ap invoice only can
-- change once, then same error again").
--
-- Why: acc_je_one_active_source (0296) keeps one posted, not reversed entry per company, source type and document. A
-- contra (source type X_REVERSAL, acc/rules.ts REVERSAL_SOURCE) is posted and is never itself reversed, so the first
-- edit of a posted AP invoice left one live API_REVERSAL entry for that invoice, and the second edit's contra was
-- refused by the index: "The operation was rolled back". The same held for every document that is edited by reverse
-- and post again (AP invoices, receipts, credit notes, payments, ...).
-- The index exists so a document is never booked twice; a contra cannot be: the engine finds the entry it voids by
-- reversed_by_je, and voids only an entry not yet reversed (acc/engine.ts reverseJournal). So contras leave the index;
-- the original postings keep it exactly as before.
--
-- Only the index changes: no entry, amount or report moves. Rebuilt under the same name (acc/engine.ts postJournal reads
-- the name in a duplicate-key error). Narrowing the index's WHERE can only drop entries from it, so the rebuild cannot
-- fail on existing rows.
--
-- The notice counts contras that are not posted while the entry they void is marked reversed: a second edit made
-- outside a transaction before this, whose contra the index refused while the original was still flagged. Each one
-- leaves the original's amount counted beside the new posting; the count says whether any need putting right.
--
-- REVERSAL: drop index scm.acc_je_one_active_source; create unique index acc_je_one_active_source on scm.journal_entries
--   (coalesce(company_id, 1), source_type, source_doc_no) where posted and coalesce(reversed, false) = false and
--   source_doc_no is not null;   (fails if a document already has two live contras: they have to stay)
--
-- APPLY: production through the GitHub workflow "Apply migrations to production" with only=0448, dry run first.
set local search_path = scm, public, extensions;
set local lock_timeout = '5s';

drop index if exists scm.acc_je_one_active_source;
create unique index acc_je_one_active_source on scm.journal_entries (coalesce(company_id, 1), source_type, source_doc_no)
  where posted and coalesce(reversed, false) = false and source_doc_no is not null and source_type not like '%\_REVERSAL';

do $$
declare n integer;
begin
  select count(*) into n
    from scm.journal_entries c
    join scm.journal_entries o on o.id = c.reversed_by_je
   where c.source_type like '%\_REVERSAL' and not c.posted and coalesce(o.reversed, false);
  raise notice '0448: % contra(s) not posted while the entry they void is marked reversed', n;
end $$;
