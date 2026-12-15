-- 0450h_reservation_unit_moves: a guest who moved to another unit part way through a stay (chew, 8 Dec 2026: "有些顾客
-- 他们 booking 后来转 unit，所以那个 income 会算去别的 owner 的 income，我需要可以操作更改 ... 在 owner unit Report 那边更改").
-- HostPlatform keeps the whole booking on the unit it was made for, so the whole payout went to that unit's owner.
--
--   reservation_unit_moves   one row per moved booking: the night the guest moved (moved_on, the first night in the new
--                            unit), the unit they left and the unit they moved to, a note, and who recorded it and when.
--
-- The booking itself is left as HostPlatform has it (the import keeps overwriting its unit, money and dates), so
-- cleaning and the Airbnb reconciliation do not change. The calendar, the dashboards, Performance and the owner portal
-- count each unit's own nights (functions/_lib/unitMoves.ts; chew, 8 Dec 2026: "可以，照建议改"), and a Revenue lock waits
-- for both units while the booking's Airbnb payout is still to confirm. The owners' income: the statement engine
-- (functions/_lib/ownerStatement.ts loadInputs) splits a moved booking by nights, each unit taking its own nights' share
-- of the payout, the last unit the cents left over, so the two add up to the payout. chew's example, HMQEMNCEE5 at Trion,
-- 6 to 18 Nov 2026, host payout RM 1,943.04, moved from B-31-02 to C-20-08 on 10 Nov: B-31-02 RM 1,943.04 / 12 x 4 =
-- RM 647.68, C-20-08 RM 1,943.04 / 12 x 8 = RM 1,295.36. A month whose income is already locked keeps its figures, and the
-- difference reaches the owner as a late change on the next open month (functions/_lib/ownerLocks.ts syncLate), as for
-- any later change to a locked month's stay.
-- Recorded and undone on the Unit report: double-click a stay under Reservation Income in a unit's panel
-- (POST and DELETE /api/reservations/:id/unit-move, by whoever may lock Revenue).
--
-- Numbered 0450h, not 0452: every migrate run stops at 0451 (edited after it ran), and a file sorted before it still
-- applies, as 0450a to 0450g did; the run then ends red at 0451.
--
-- APPLY: production through the GitHub workflow "Apply migrations to production" with only=0450h, dry run first.
-- REVERSAL (revert the code first; it reads the table only once it is there):
--   DROP TABLE pos.reservation_unit_moves;
--   select demo.sync();
set local search_path = pos;
set local lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS reservation_unit_moves (
  id               TEXT PRIMARY KEY,
  -- One move per booking: a second move is recorded after undoing the first.
  reservation_id   TEXT NOT NULL UNIQUE REFERENCES reservations(id) ON DELETE CASCADE,
  moved_on         TEXT NOT NULL CHECK (moved_on ~ '^\d{4}-\d{2}-\d{2}$'),
  from_unit_id     TEXT NOT NULL REFERENCES units(id),
  to_unit_id       TEXT NOT NULL REFERENCES units(id),
  note             TEXT CHECK (note IS NULL OR length(note) <= 500),
  created_by       TEXT NOT NULL,
  created_by_name  TEXT NOT NULL,
  created_at       TEXT NOT NULL,
  CHECK (from_unit_id <> to_unit_id)
);
CREATE INDEX IF NOT EXISTS reservation_unit_moves_from ON reservation_unit_moves (from_unit_id);
CREATE INDEX IF NOT EXISTS reservation_unit_moves_to ON reservation_unit_moves (to_unit_id);

-- Row level security on with no policies, as for every pos table: Supabase's API roles see nothing.
ALTER TABLE reservation_unit_moves ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON reservation_unit_moves TO pos_app;
ALTER TABLE reservation_unit_moves OWNER TO pos_app;

-- Demo mode mirrors every pos table (0203).
select demo.sync();
