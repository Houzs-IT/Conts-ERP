-- REVERSAL (revert the code first; it reads the column only once it is there):
--   alter table pos.units drop constraint if exists units_pass_key_fee_check;
--   alter table pos.units drop column if exists pass_key_fee;
--   select demo.sync();
--
-- Pass key fee (chew, 4 Dec 2026: "pass key 这个应该去 unit 那边设收费，然后会跟着 task 去算费用"). Star Residences One
-- 1-45-10's owner pays RM 20 each time a guest's pass key is handed over; the owner workbook charged it by hand
-- ("PASS KEY 6 TIMES" in October). Now the unit says what its owner pays:
--   units.pass_key_fee   sen, null when the owner pays nothing for pass keys. Set on the unit's Financials tab, Costs
--                        card (PATCH /api/units/:id { passKeyFee }).
-- Marking a Pass key job "Pass key done" (with its photo) charges it once: an owner-paid expense 'other' "Pass key", dated
-- the guest's check-in day and linked to the job (functions/_lib/passKeyJobs.ts chargePassKey). It is deducted before the
-- split with the statement's Additional Deduction, as the workbook did. A job left not done charges nothing (chew: "可以").
--
-- APPLY: production through the GitHub workflow "Apply migrations to production" with only=0438, dry run first.
set local search_path = pos;
set local lock_timeout = '5s';

alter table units add column if not exists pass_key_fee integer;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'units_pass_key_fee_check') then
    alter table units add constraint units_pass_key_fee_check check (pass_key_fee is null or pass_key_fee between 0 and 10000000);
  end if;
end $$;

-- Demo mode mirrors every pos column (0203): its views take the new one.
select demo.sync();
