-- 0532_bank_match_reasons: a bank line may be matched for three more reasons the engine already writes. Since #1871
-- (Booking.com payouts, reason 'booking.com') and #1858 (a waiting receipt confirmed by its bank line, 'receipt' by hand
-- and 'receipt+name' on its own), both merged on 22 Dec 2026, the check on scm.acc_bank_statement_matches did not know
-- them: the entry or the receipt posted, then the match was refused and the bank line stayed open. No line has any of the
-- three yet (checked 23 Dec 2026). engine/backend/tests/bankMatchReasonConstraint.test.ts now reads every file that writes
-- a match, so the next new reason cannot ship without its migration.
--
-- Nothing is written; the rows there keep their reasons, all of them on the new list.
--
-- REVERSAL (the engine writes the three, so this brings the fault back):
--   update scm.acc_bank_statement_matches set match_reason = 'manual' where match_reason in ('booking.com', 'receipt', 'receipt+name');
--   alter table scm.acc_bank_statement_matches drop constraint acc_bank_match_reason;
--   alter table scm.acc_bank_statement_matches add constraint acc_bank_match_reason
--     check (match_reason is null or match_reason in ('ref', 'amount+date', 'manual', 'amount+name', 'amount+document', 'qr+report'));
--
-- APPLY: production through the GitHub workflow "Apply migrations to production" with only=0532_bank_match_reasons, the dry
-- run first.

set local lock_timeout = '5s';

alter table scm.acc_bank_statement_matches drop constraint if exists acc_bank_match_reason;
alter table scm.acc_bank_statement_matches add constraint acc_bank_match_reason
  check (match_reason is null or match_reason in ('ref', 'amount+date', 'manual', 'amount+name', 'amount+document', 'qr+report', 'booking.com', 'receipt', 'receipt+name'));
