-- 0462_owner_report_figures: the Owner Income Report's figures as finance's own reports printed them, for the months
-- those reports are the record (finance, 9 Dec 2026: "just make the historical data (Jan26 - Oct26) on live same as
-- the PDFs I provided, everything including page 1 page 2 and page 3 need to be same"). The ERP works January to
-- September out again from bookings and costs it only partly has (bookings from mid-March, the paid workbook keeping
-- only the payout before August), so its page 2 differs from what finance sent; page 1 differs by a sen here and there.
--
--   owner_report_figures   one row per unit, month and kind (functions/_lib/reportFigures.ts):
--     year    page 2's month row: income, expenses, gross deduction, net income (sen; null prints '-')
--     page1   page 1 of that month's report, and page 2's TOTAL row as printed
--     grr     page 3, the Guaranteed Rent Subsidy Tracker, and page 1's two GRR lines
--   A split pair's rows are on its lead unit (the report names the pair by its lead).
--
-- Filled by data fix 0463 (finance's October 2026 reports). The report reads the table only once it is there.
--
-- APPLY: production through the GitHub workflow "Apply migrations to production" with only=0462, dry run first.
-- REVERSAL (revert the code first, or not: with no rows the report is as before): DROP TABLE pos.owner_report_figures;
--   select demo.sync();
set local search_path = pos;
set local lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS owner_report_figures (
  unit_id     TEXT NOT NULL REFERENCES units(id) ON DELETE CASCADE,
  month       TEXT NOT NULL CHECK (month ~ '^\d{4}-\d{2}$'),
  kind        TEXT NOT NULL CHECK (kind IN ('year', 'page1', 'grr')),
  data        JSONB NOT NULL,
  source      TEXT NOT NULL CHECK (length(source) BETWEEN 1 AND 200),
  created_at  TEXT NOT NULL,
  PRIMARY KEY (unit_id, month, kind)
);

ALTER TABLE owner_report_figures ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON owner_report_figures TO pos_app;
-- Owned by the API's role, as every pos table (0450h, 0457): row security does not hold back the owner.
ALTER TABLE owner_report_figures OWNER TO pos_app;
-- Demo mode mirrors every pos table (0203).
select demo.sync();
