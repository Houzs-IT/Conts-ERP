-- 0559_salary_accounts: accounts for renovation's salaries and for HRDF owed. The month-end salary journal
-- (engine/frontend/src/conts/payrollJournal.ts) books on them; nothing is booked by this file.
--
-- Renovation's salaries by brand, then by class. chew, 28 Dec 2026: "renovation 的要份brand 然后要分成operation和management的。
-- management在expense， operation 在cogs / for Receipt and payment 和 PNL".
--      606-0010, 606-0020   the people who do the work, under RENOVATION COST (620-0000): cost of sales
--      913-S001, 914-S001   the people who run it, under SALARY & CONTRIBUTION (900-S001): expenses
-- Each has all that its people cost: pay, the employer's EPF, SOCSO and EIS, and HRDF. Both reports print the chart, so they
-- need no more than this.
--
-- HRDF owed. chew, 22 Dec 2026: wages count in the month they are worked for ("算 10 月"), and are owed first and paid back by
-- the payment ("先记欠账，然后 payment 还钱"). Salaries, EPF, SOCSO, EIS, PCB and SKBBK have 410-0010 to 410-0050 and 410-0080
-- for that. HRDF had none and was a cost only when it was paid, a month late.
--      410-0090             Cr at the month's end, Dr when a voucher pays it
--
-- An account that exists already is left as it is.
--
-- REVERSAL (revert the code first; an account that has entries stays, and a heading while it has one under it):
--   delete from scm.accounts a where a.company_id = 1 and a.account_code in ('606-0010', '606-0020', '913-S001', '914-S001', '410-0090')
--     and not exists (select 1 from scm.journal_entry_lines l where l.company_id = 1 and l.account_code = a.account_code);
--   delete from scm.accounts a where a.company_id = 1 and a.account_code = '606-0000'
--     and not exists (select 1 from scm.accounts b where b.company_id = 1 and b.parent_code = a.account_code);
--
-- APPLY: production through the GitHub workflow "Apply migrations to production" with only=0559_salary_accounts, the dry run
-- first.

set local lock_timeout = '5s';

insert into scm.accounts (company_id, account_code, account_name, account_type, parent_code, section) values
  (1, '606-0000', 'RENO - SALARIES (OPERATION)', 'EXPENSE', '620-0000', 'COST OF GOODS SOLD'),
  (1, '606-0010', 'OPERATION SALARIES - THE CONTS', 'EXPENSE', '606-0000', 'COST OF GOODS SOLD'),
  (1, '606-0020', 'OPERATION SALARIES - DREAM CRAFTER', 'EXPENSE', '606-0000', 'COST OF GOODS SOLD'),
  (1, '913-S001', 'RENO MANAGEMENT SALARIES - THE CONTS', 'EXPENSE', '900-S001', 'EXPENSES'),
  (1, '914-S001', 'RENO MANAGEMENT SALARIES - DREAM CRAFTER', 'EXPENSE', '900-S001', 'EXPENSES'),
  (1, '410-0090', 'ACCRUALS - HRDF', 'LIABILITY', '410-0000', 'CURRENT LIABILITIES')
on conflict (company_id, account_code) do nothing;
