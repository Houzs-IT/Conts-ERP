-- 0503_airbnb_payout_journals: the journal entry for each Airbnb payout, and the accounts it posts to (finance, 18 Dec
-- 2026: "i want a function to create a journal entry based on the payout breakdown"; codes given the same day, 810-0030
-- "for all the rest first, then let me change it if anything afterwards").
--
--   airbnb_journal_accounts   the account each part of a payout posts to. key: a slot (bank: the transfer; stay: a
--                             reservation's money; host_fee: a host cancellation fee; other: a line with no booking,
--                             e.g. the quarterly rebate) or an income type's id (company income takes its sub-type's
--                             code, else its type's). Finance changes them; a type with no row takes Others' code.
--   airbnb_payout_journals    the entry made for a payout (by the payout line's dedupe_key): its number in the books,
--                             when and by whom. The entry itself is in the books (scm.journal_entries, source ABNB).
--
-- Additive and idempotent: two new tables; nothing posts until finance makes an entry.
--
-- REVERSAL (revert the code first):
--   select demo.drop_views();
--   drop table if exists pos.airbnb_payout_journals;
--   drop table if exists pos.airbnb_journal_accounts;
--   select demo.sync();
set local search_path = pos;
set local lock_timeout = '5s';

select demo.drop_views();

CREATE TABLE IF NOT EXISTS airbnb_journal_accounts (
  key           TEXT PRIMARY KEY CHECK (length(trim(key)) > 0),
  account_code  TEXT NOT NULL CHECK (length(trim(account_code)) > 0),
  updated_by    TEXT REFERENCES users(id) ON DELETE SET NULL,
  updated_at    TEXT NOT NULL
);
INSERT INTO airbnb_journal_accounts (key, account_code, updated_at) VALUES
  ('bank',               '310-0010', '2026-12-18T00:00:00Z'),
  ('stay',               '550-0010', '2026-12-18T00:00:00Z'),
  ('host_fee',           '660-0020', '2026-12-18T00:00:00Z'),
  ('other',              '810-0030', '2026-12-18T00:00:00Z'),
  ('ait-aircover',       '800-0020', '2026-12-18T00:00:00Z'),
  ('ait-additional',     '810-0030', '2026-12-18T00:00:00Z'),
  ('ait-early-late',     '800-0010', '2026-12-18T00:00:00Z'),
  ('ait-pickup',         '550-0080', '2026-12-18T00:00:00Z'),
  ('ait-others',         '810-0030', '2026-12-18T00:00:00Z'),
  ('ait-compensation',   '810-0030', '2026-12-18T00:00:00Z'),
  ('ait-recovered',      '810-0030', '2026-12-18T00:00:00Z'),
  ('ait-cancelled-paid', '810-0020', '2026-12-18T00:00:00Z')
ON CONFLICT (key) DO NOTHING;

CREATE TABLE IF NOT EXISTS airbnb_payout_journals (
  payout_key  TEXT PRIMARY KEY,
  month       TEXT NOT NULL,
  doc_no      TEXT NOT NULL UNIQUE,
  je_no       TEXT NOT NULL,
  je_id       TEXT,
  total_sen   BIGINT NOT NULL,
  posted_by   TEXT REFERENCES users(id) ON DELETE SET NULL,
  posted_at   TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS airbnb_payout_journals_month_idx ON airbnb_payout_journals (month);

GRANT SELECT, INSERT, UPDATE, DELETE ON airbnb_journal_accounts, airbnb_payout_journals TO pos_app;

select demo.sync();
