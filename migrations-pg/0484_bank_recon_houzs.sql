-- 0484_bank_recon_houzs: what Houzs Century's bank reconciliation needs in The Conts' database (finance, 14 Dec 2026:
-- "I want the conts erp also do like that", erp.houzscentury.com/scm/bank-recon). Brought over from Houzs's
-- engine migrations 20261103T1200, 20261103T1900, 20261109T1700 (the column only) and 20261117T1500.
--
--   scm.acc_settlement_rows.matched_with_row_id   merchant report lines confirmed TOGETHER against several payments
--                                                 point at the group's first line. NULL = a line matched on its own.
--   scm.acc_settlement_rows.not_this              the payments a person said a line is NOT, so matching again never
--                                                 offers them. '[]' for every existing line.
--   scm.acc_settlement_rows.channel               'QR' for a DuitNow QR line on a merchant report, NULL for a card
--                                                 line (every existing line).
--   scm.acc_bank_statement_matches check          two more reasons a bank line was matched: 'amount+document' (the
--                                                 amount and the document number it prints) and 'qr+report' (a QR
--                                                 credit matched to its QR sales).
--
-- Additive and idempotent: three new columns, NULL or empty on every row; nothing is written and nothing posts.
-- Already in The Conts and NOT repeated here: the charge kept off a credit (acc_settlement_receipts.charge_*, 0044).
--
-- REVERSAL:
--   alter table scm.acc_settlement_rows drop column matched_with_row_id, drop column not_this, drop column channel;
--   alter table scm.acc_bank_statement_matches drop constraint acc_bank_match_reason;
--   alter table scm.acc_bank_statement_matches add constraint acc_bank_match_reason
--     check (match_reason is null or match_reason in ('ref', 'amount+date', 'manual', 'amount+name'));

SET search_path = public, scm;

ALTER TABLE scm.acc_settlement_rows
  ADD COLUMN IF NOT EXISTS matched_with_row_id BIGINT
    REFERENCES scm.acc_settlement_rows (id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS acc_settlement_rows_matched_with
  ON scm.acc_settlement_rows (matched_with_row_id)
  WHERE matched_with_row_id IS NOT NULL;

ALTER TABLE scm.acc_settlement_rows
  ADD COLUMN IF NOT EXISTS not_this jsonb NOT NULL DEFAULT '[]'::jsonb;

ALTER TABLE scm.acc_settlement_rows
  ADD COLUMN IF NOT EXISTS channel text;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'acc_settlement_row_channel') THEN
    ALTER TABLE scm.acc_settlement_rows
      ADD CONSTRAINT acc_settlement_row_channel CHECK (channel IS NULL OR channel = 'QR');
  END IF;
END $$;

ALTER TABLE scm.acc_bank_statement_matches DROP CONSTRAINT IF EXISTS acc_bank_match_reason;
ALTER TABLE scm.acc_bank_statement_matches
  ADD CONSTRAINT acc_bank_match_reason
  CHECK (match_reason IS NULL OR match_reason IN ('ref', 'amount+date', 'manual', 'amount+name', 'amount+document', 'qr+report'));
