-- REVERSAL (revert the code first):
--   select demo.drop_views();
--   drop table pos.cleaner_kpi_credits, pos.cleaner_kpi_reviews, pos.cleaner_kpi_months;
--   drop table if exists demo.cleaner_kpi_credits, demo.cleaner_kpi_reviews, demo.cleaner_kpi_months;
--   select demo.sync();
--
-- APPLY: production through the GitHub workflow "Apply migrations to production" with only=0564, dry run first.
set local search_path = pos;
set local lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS cleaner_kpi_months (
  month       TEXT PRIMARY KEY CHECK (month ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  uploaded_at TEXT,
  approved_at TEXT,
  approved_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  results     JSONB,
  CHECK ((approved_at IS NULL) = (results IS NULL))
);

CREATE TABLE IF NOT EXISTS cleaner_kpi_reviews (
  id                  TEXT PRIMARY KEY,
  confirmation_code   TEXT NOT NULL UNIQUE,
  month               TEXT NOT NULL REFERENCES cleaner_kpi_months(month),
  published_on        TEXT NOT NULL,
  check_in            TEXT NOT NULL,
  check_out           TEXT NOT NULL,
  listing_name        TEXT NOT NULL,
  overall             INTEGER NOT NULL CHECK (overall BETWEEN 1 AND 5),
  cleanliness         INTEGER NOT NULL CHECK (cleanliness BETWEEN 1 AND 5),
  comment             TEXT NOT NULL DEFAULT '',
  cleanliness_comment TEXT NOT NULL DEFAULT '',
  private_note        TEXT NOT NULL DEFAULT '',
  host_reply          TEXT,
  scores              JSONB NOT NULL DEFAULT '[]',
  tags                JSONB NOT NULL DEFAULT '[]',
  category_comments   JSONB NOT NULL DEFAULT '[]',
  reservation_id      TEXT REFERENCES reservations(id) ON DELETE SET NULL,
  unit_id             TEXT REFERENCES units(id) ON DELETE SET NULL,
  task_id             TEXT REFERENCES tasks(id) ON DELETE SET NULL,
  cleaned_on          TEXT,
  problem             TEXT CHECK (problem IN ('no_booking', 'several_bookings', 'no_clean', 'no_cleaner')),
  assigned_by         TEXT,
  left_out_reason     TEXT,
  left_out_by         TEXT,
  updated_at          TEXT NOT NULL,
  CHECK (month = left(published_on, 7))
);
CREATE INDEX IF NOT EXISTS cleaner_kpi_reviews_month_idx ON cleaner_kpi_reviews (month);
CREATE INDEX IF NOT EXISTS cleaner_kpi_reviews_reservation_idx ON cleaner_kpi_reviews (reservation_id) WHERE reservation_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS cleaner_kpi_credits (
  review_id  TEXT NOT NULL REFERENCES cleaner_kpi_reviews(id) ON DELETE CASCADE,
  cleaner_id TEXT NOT NULL REFERENCES cleaners(id),
  PRIMARY KEY (review_id, cleaner_id)
);
CREATE INDEX IF NOT EXISTS cleaner_kpi_credits_cleaner_idx ON cleaner_kpi_credits (cleaner_id);

ALTER TABLE cleaner_kpi_months OWNER TO pos_app;
ALTER TABLE cleaner_kpi_months ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON cleaner_kpi_months TO pos_app;
ALTER TABLE cleaner_kpi_reviews OWNER TO pos_app;
ALTER TABLE cleaner_kpi_reviews ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON cleaner_kpi_reviews TO pos_app;
ALTER TABLE cleaner_kpi_credits OWNER TO pos_app;
ALTER TABLE cleaner_kpi_credits ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON cleaner_kpi_credits TO pos_app;

select demo.sync();
