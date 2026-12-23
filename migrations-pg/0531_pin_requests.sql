-- One row per worker who tapped "Forgot PIN" and has no way to get a reset link, so the office sees who is waiting for a
-- new PIN. The row goes when a new PIN is given or chosen, or when the worker signs in.
--
-- Optional: the code checks for this table before using it (functions/_lib/pinRequests.ts). Without it, the office
-- route of Forgot PIN tells the worker to call instead.
--
-- REVERSAL (revert the code first):
--   select demo.drop_views();
--   drop table pos.pin_requests;
--   drop table if exists demo.pin_requests;
--   select demo.sync();
--
-- APPLY: production through the GitHub workflow "Apply migrations to production" with only=0531, dry run first.
set local search_path = pos;
set local lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS pin_requests (
  user_id      TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  requested_at TEXT NOT NULL
);

ALTER TABLE pin_requests OWNER TO pos_app;
ALTER TABLE pin_requests ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON pin_requests TO pos_app;

-- Demo mode mirrors every pos table (0203): it takes the new one.
select demo.sync();
