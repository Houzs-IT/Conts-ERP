-- The bank list an owner's payout account is picked from (Edit payout details, Add owner, Other accounts), kept by staff
-- on Owners > Banks instead of in code (chew, 2 Dec 2026: "做页面自己维护"). owners.bank_name and
-- owner_bank_accounts.bank_name keep holding the bank's code (MBBE, PBBB, ...), so the seed is the nine codes the screens
-- offered; the name is what the screens and the payouts Excel print. A hidden bank stays on the owners who have it. A
-- name is on the list once, so one bank is not offered under two codes.
--
-- REVERSAL (revert the code first; the screens fall back to the nine built-in banks without the table):
--   DROP TABLE pos.banks;
--   select demo.sync();
set local search_path = pos;

CREATE TABLE IF NOT EXISTS banks (
  code        TEXT PRIMARY KEY CHECK (code ~ '^[A-Z0-9]{2,11}$'),
  name        TEXT NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 60),
  sort_order  INTEGER NOT NULL DEFAULT 0,
  is_active   BOOLEAN NOT NULL DEFAULT true,
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS banks_name_idx ON banks (lower(btrim(name)));
INSERT INTO banks (code, name, sort_order, created_at, updated_at) VALUES
  ('MBBE', 'Maybank', 10, '2026-12-02T00:00:00Z', '2026-12-02T00:00:00Z'),
  ('PBBB', 'Public Bank', 20, '2026-12-02T00:00:00Z', '2026-12-02T00:00:00Z'),
  ('CIBB', 'CIMB', 30, '2026-12-02T00:00:00Z', '2026-12-02T00:00:00Z'),
  ('RHBB', 'RHB', 40, '2026-12-02T00:00:00Z', '2026-12-02T00:00:00Z'),
  ('HLBB', 'Hong Leong Bank', 50, '2026-12-02T00:00:00Z', '2026-12-02T00:00:00Z'),
  ('AMBB', 'AmBank', 60, '2026-12-02T00:00:00Z', '2026-12-02T00:00:00Z'),
  ('BIMB', 'Bank Islam', 70, '2026-12-02T00:00:00Z', '2026-12-02T00:00:00Z'),
  ('UOVB', 'UOB', 80, '2026-12-02T00:00:00Z', '2026-12-02T00:00:00Z'),
  ('OCBC', 'OCBC', 90, '2026-12-02T00:00:00Z', '2026-12-02T00:00:00Z')
ON CONFLICT (code) DO NOTHING;

-- Row level security on with no policies, as for every pos table: Supabase's API roles see nothing.
ALTER TABLE banks ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON banks TO pos_app;
ALTER TABLE banks OWNER TO pos_app;

-- Demo mode mirrors every pos table (0203).
select demo.sync();
