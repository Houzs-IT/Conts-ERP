-- 0577_content_reports: a staff member reporting a project chat message, or the person who wrote it
-- (POST /api/supply-chain/content-report). One row per report; the same person reports the same thing once.
-- Until it is applied the report still reaches the people with Full on Users and roles as a notice; only the
-- stored row is missing.
--
-- Additive: one new table. RE-RUN: safe (IF NOT EXISTS).
-- APPLY: production through the GitHub workflow "Apply migrations to production" with only=0577, dry run first.
-- REVERSAL (revert the code first):
--   select demo.drop_views();
--   drop table if exists pos.content_reports;
--   drop table if exists demo.content_reports;
--   select demo.sync();
set local search_path = pos;
set local lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS content_reports (
  id            TEXT PRIMARY KEY,
  reporter_id   TEXT NOT NULL,
  reported_id   TEXT,
  reported_name TEXT NOT NULL,
  company       TEXT NOT NULL,
  source        TEXT NOT NULL,
  ref           TEXT NOT NULL,
  about         TEXT NOT NULL,
  reason        TEXT NOT NULL,
  note          TEXT,
  excerpt       TEXT,
  created_at    TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS content_reports_once ON content_reports (reporter_id, source, ref, about);

ALTER TABLE content_reports OWNER TO pos_app;
ALTER TABLE content_reports ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON content_reports TO pos_app;

select demo.sync();
