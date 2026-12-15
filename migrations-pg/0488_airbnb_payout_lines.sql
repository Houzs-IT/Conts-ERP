-- 0488_airbnb_payout_lines: which Airbnb payout each uploaded line was paid in (finance, 15 Dec 2026: "is it able to get
-- the breakdown of incomes for these payouts?", then a journal entry from that breakdown later).
--
-- Airbnb's transaction CSV lists a Payout line and, under it, the lines that payout pays (reservations, adjustments,
-- resolution payouts, cancellation fees, credits). The upload kept the lines but not their order, so a payout could not
-- be broken down. Now each line names its payout by the payout line's dedupe_key, which is the same whenever the file is
-- uploaded again, so uploading a month's files once more fills it in for lines already there.
--
--   airbnb_transactions.payout_key   the dedupe_key of the Payout line above this line in its file. NULL for a Payout
--                                    line, a line above every payout, and every line uploaded before this migration.
--
-- Additive and idempotent: one new column, NULL on every existing row; nothing is written and nothing posts.
--
-- REVERSAL (revert the code first). The demo views read every column, so they are dropped first and rebuilt last:
--   select demo.drop_views();
--   drop index if exists pos.airbnb_transactions_payout_key_idx;
--   alter table pos.airbnb_transactions drop column payout_key;
--   select demo.sync();
-- GRANTS: none - a new column on an existing table keeps the table's grants.
set local search_path = pos;
set local lock_timeout = '5s';

ALTER TABLE airbnb_transactions ADD COLUMN IF NOT EXISTS payout_key TEXT;
CREATE INDEX IF NOT EXISTS airbnb_transactions_payout_key_idx ON airbnb_transactions (payout_key) WHERE payout_key IS NOT NULL;

select demo.sync();
