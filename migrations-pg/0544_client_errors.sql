-- 0544_client_errors: what went wrong on people's own screens, so it is known without someone telling IT (26 Dec 2026).
-- Until now a crashed screen only wrote to that browser's console. POST /api/client-errors (functions/api/client-errors.ts)
-- adds one row per kind of fault in a batch; System health counts the last 24 hours (functions/_lib/systemHealth.ts).
--
--   happened_at   when it first happened in that batch (ISO text)
--   kind          crash (a screen could not be drawn) | unhandled | 5xx | slow | timeout
--   page          the screen's address, without the query; ids and long codes in it are written as :id
--   api           the request that failed or was slow, cleaned the same way
--   status        the answer's HTTP status, when there was one
--   message       trimmed, with query strings and email addresses taken out
--   user_label    whose screen it was (as audit_log.actor_label)
--   count         how many times in that batch
--
-- Additive: one new table. RE-RUN: safe (IF NOT EXISTS).
-- APPLY: before the code is published (the deploy stops while a migration is pending).
-- REVERSAL (revert the code first):
--   select demo.drop_views();
--   drop table if exists pos.client_errors;
--   drop table if exists demo.client_errors;
--   select demo.sync();
set local search_path = pos;
set local lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS client_errors (
  id          TEXT PRIMARY KEY,
  happened_at TEXT NOT NULL,
  kind        TEXT NOT NULL,
  page        TEXT NOT NULL,
  api         TEXT,
  status      INTEGER,
  message     TEXT NOT NULL,
  user_label  TEXT,
  count       INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX IF NOT EXISTS client_errors_happened_idx ON client_errors (happened_at);

ALTER TABLE client_errors OWNER TO pos_app;
ALTER TABLE client_errors ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON client_errors TO pos_app;

-- Demo mode mirrors every pos table (0203): it takes the new one. Reports are always written to the real one
-- (DEMO_LIVE in functions/api/_middleware.ts).
select demo.sync();
