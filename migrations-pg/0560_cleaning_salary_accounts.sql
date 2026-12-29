-- 0560_cleaning_salary_accounts: accounts for Cleaning's salaries by class, as 0559 has them for renovation's. The month-end
-- salary journal (engine/frontend/src/conts/payrollJournal.ts) books on them; nothing is booked by this file.
--
-- chew, 28 Dec 2026, of renovation's: "要分成operation和management的。 management在expense， operation 在cogs"; then "cleaning也是".
--      670-0030   the cleaners and their supervisors, under CLEANING COST (670-0000): cost of sales
--      915-S001   those who run the cleaning, under SALARY & CONTRIBUTION (900-S001): expenses
-- Each has all that its people cost: pay, the employer's EPF, SOCSO and EIS, and HRDF.
--
-- An account that exists already is left as it is.
--
-- REVERSAL (revert the code first; an account that has entries stays):
--   delete from scm.accounts a where a.company_id = 1 and a.account_code in ('670-0030', '915-S001')
--     and not exists (select 1 from scm.journal_entry_lines l where l.company_id = 1 and l.account_code = a.account_code);
--
-- APPLY: production through the GitHub workflow "Apply migrations to production" with only=0560_cleaning_salary_accounts, the dry
-- run first.

set local lock_timeout = '5s';

insert into scm.accounts (company_id, account_code, account_name, account_type, parent_code, section) values
  (1, '670-0030', 'CLEANING OPERATION SALARIES', 'EXPENSE', '670-0000', 'COST OF GOODS SOLD'),
  (1, '915-S001', 'CLEANING MANAGEMENT SALARIES', 'EXPENSE', '900-S001', 'EXPENSES')
on conflict (company_id, account_code) do nothing;
