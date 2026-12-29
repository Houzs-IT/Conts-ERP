-- REVERSAL (revert the code first):
--   select demo.drop_views();
--   drop table pos.review_handled;
--   drop table if exists demo.review_handled;
--   select demo.sync();
--
-- APPLY: production through the GitHub workflow "Apply migrations to production" with only=0572, dry run first.
set local search_path = pos;
set local lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS review_handled (
  review_id  TEXT PRIMARY KEY,
  handled_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  handled_at TEXT NOT NULL
);

ALTER TABLE review_handled OWNER TO pos_app;
ALTER TABLE review_handled ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON review_handled TO pos_app;

select demo.sync();
