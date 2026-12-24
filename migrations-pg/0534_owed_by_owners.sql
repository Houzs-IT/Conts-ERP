-- 0534_owed_by_owners: an account for what an owner owes us when a month's final statement leaves a unit short. chew,
-- 21 Dec 2026, on finals below zero: "不应该有负数的" (there should be none). Such a unit is now paid nothing, and what it is
-- short is deducted next month (src/lib/carryOver.ts), so between the two months it stands in the ledger as owed to us:
--      305-0001 OWED BY OWNERS    Dr when the short month is made final, Cr when the later month deducts it.
-- It stands beside 305-0000 OTHER DEBTOR and not under it: 305-0000 is posted to, and an account with others under it cannot
-- be. An account that exists already is left as it is.
--
-- The engine posts to it (engine/backend/src/conts/owner-o2.ts); nothing is booked by this file. Until it has run, what a
-- unit is short stays in 652-0000 or 651-0000, and the month is put right the next time it is recorded.
--
-- REVERSAL (revert the code first; an account that has entries stays):
--   delete from scm.accounts a where a.company_id = 1 and a.account_code = '305-0001'
--     and not exists (select 1 from scm.journal_entry_lines l where l.company_id = 1 and l.account_code = a.account_code);
--
-- APPLY: production through the GitHub workflow "Apply migrations to production" with only=0534_owed_by_owners, the dry run
-- first.

set local lock_timeout = '5s';

insert into scm.accounts (company_id, account_code, account_name, account_type, parent_code, section) values
  (1, '305-0001', 'OWED BY OWNERS', 'ASSET', null, 'CURRENT ASSETS')
on conflict (company_id, account_code) do nothing;
