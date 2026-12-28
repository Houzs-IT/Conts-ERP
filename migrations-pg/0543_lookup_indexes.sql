-- Lookup indexes for growth (performance, 25 Dec 2026). Indexes only: no table, column or row changes, so nothing
-- reads differently. Each column is searched by itself and only had an index led by another column, or none.
--   reservations_check_in_idx          arrivals on a day
--   expenses_incurred_on_idx           costs of a month across all units
--   reviews_reservation_idx            a reservation's review (guest page, review replies)
--   utility_bill_scans_expense_idx     the scan behind a recorded bill
--   payouts_owner_idx                  an owner's payouts
--   maintenance_issues_source_task_idx damage reported from a clean
--
-- Plain CREATE INDEX: scripts/migrate-pg.mjs runs each file in one transaction, where CONCURRENTLY is not allowed.
-- lock_timeout stops it from waiting behind a long write.
--
-- APPLY: production through the GitHub workflow "Apply migrations to production" with only=0543, dry run first (staging first).
-- REVERSAL: drop index if exists pos.reservations_check_in_idx, pos.expenses_incurred_on_idx, pos.reviews_reservation_idx,
--   pos.utility_bill_scans_expense_idx, pos.payouts_owner_idx, pos.maintenance_issues_source_task_idx;
set local search_path = pos;
set local lock_timeout = '5s';

CREATE INDEX IF NOT EXISTS reservations_check_in_idx ON reservations (check_in);
CREATE INDEX IF NOT EXISTS expenses_incurred_on_idx ON expenses (incurred_on);
CREATE INDEX IF NOT EXISTS reviews_reservation_idx ON reviews (reservation_id) WHERE reservation_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS utility_bill_scans_expense_idx ON utility_bill_scans (expense_id) WHERE expense_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS payouts_owner_idx ON payouts (owner_id);
CREATE INDEX IF NOT EXISTS maintenance_issues_source_task_idx ON maintenance_issues (source_task_id) WHERE source_task_id IS NOT NULL;
