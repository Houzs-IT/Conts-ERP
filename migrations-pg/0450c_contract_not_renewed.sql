-- REVERSAL (revert the code first; it reads the column only once it is there):
--   alter table pos.owner_contracts drop constraint if exists owner_contracts_not_renewed_check;
--   alter table pos.owner_contracts drop column if exists not_renewed;
--   select demo.sync();
--
-- A contract can end for good on its end date (chew, 7 Dec 2026, of 8TH-A2907, A-29-07 at 8th Stellar, a long-term let
-- whose RM 2,500 rent the company paid until July 2026: "付到7月罢了"). A long-term let or a guaranteed rent whose end date
-- has passed runs on until it is renewed (owner, 19 Nov 2026: the workbook pays lapsed contracts their rent), so an end
-- date alone could not stop it:
--   owner_contracts.not_renewed   1 when the contract ended for good on its end date: no rent after it. Ticked as "Not
--                                 renewed" beside the end date on the unit's Contract tab (PUT /api/units/:id/contract
--                                 { notRenewed }), on a rent only: a long-term let, a guaranteed rent, a rent to rent.
-- The statement then pays a long-term let's rent up to its end date and a guaranteed rent to its end month, and nothing
-- after (functions/_lib/ownerStatement.ts rentRunsOn, endedBefore). 0, the default, leaves every contract as it was.
--
-- Numbered 0450c, not 0453: every migrate run stops at 0451 (edited after it ran), and a file sorted before it still
-- applies, as 0450a and 0450b did; the run then ends red at 0451.
--
-- APPLY: production through the GitHub workflow "Apply migrations to production" with only=0450c, dry run first.
set local search_path = pos;
set local lock_timeout = '5s';

alter table owner_contracts add column if not exists not_renewed integer not null default 0;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'owner_contracts_not_renewed_check') then
    alter table owner_contracts add constraint owner_contracts_not_renewed_check check (not_renewed in (0, 1));
  end if;
end $$;

-- Demo mode mirrors every pos column (0203): its views take the new one.
select demo.sync();
