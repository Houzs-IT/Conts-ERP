-- 0457_grr_units_history: Package D (PS YGRR, "Split + yearly minimum"), what the statement engine needs besides the
-- contract to work the guarantee out as finance's Guaranteed Rent Subsidy Tracker does (finance, 9 Dec 2026).
--
--   grr_units     a unit whose guarantee is not simply its own contract's:
--                 grr_key         units with the same key share one guarantee, worked out on the two together (the
--                                 split units C-12-10 and C-30-10, A + B: "both units combine together and calculate").
--                                 A unit with no row is its own key (its id).
--                 year_starts_on  the guarantee year's first day when it is not the contract's start (D-26-13: profit
--                                 sharing runs Sep 2026 - Aug 2027 while the contract and its guarantee dates stay
--                                 1 Jul 2026 - 30 Jun 2029: "may internally calculate based on this duration but dont
--                                 change the guarantee start date"). Later years run from the same day each year.
--   grr_history   what the owner had each month of the guarantee year before the ERP worked the guarantee out
--                 (before November 2026), as finance's tracker shows it: the month's share (Monthly Rental) and what
--                 was paid before O2 (the share and any top-up). By grr_key. The engine reads these months from here,
--                 not from the statements, so the November statements carry on from the trackers finance sent.
--
-- Filled by data fix 0458 (finance's October 2026 trackers). The engine (functions/_lib/ownerStatement.ts grrHistory)
-- reads both tables only once they are there.
--
-- APPLY: production through the GitHub workflow "Apply migrations to production" with only=0457, dry run first.
-- REVERSAL (revert the code first; it reads the tables only once they are there):
--   DROP TABLE pos.grr_history; DROP TABLE pos.grr_units;
--   select demo.sync();
set local search_path = pos;
set local lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS grr_units (
  unit_id         TEXT PRIMARY KEY REFERENCES units(id) ON DELETE CASCADE,
  grr_key         TEXT NOT NULL CHECK (length(grr_key) BETWEEN 1 AND 100),
  year_starts_on  TEXT CHECK (year_starts_on IS NULL OR year_starts_on ~ '^\d{4}-\d{2}-\d{2}$'),
  note            TEXT CHECK (note IS NULL OR length(note) <= 500),
  created_at      TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS grr_units_key ON grr_units (grr_key);

CREATE TABLE IF NOT EXISTS grr_history (
  grr_key     TEXT NOT NULL CHECK (length(grr_key) BETWEEN 1 AND 100),
  month       TEXT NOT NULL CHECK (month ~ '^\d{4}-\d{2}$'),
  share       INTEGER NOT NULL,
  received    INTEGER NOT NULL,
  source      TEXT NOT NULL CHECK (length(source) BETWEEN 1 AND 200),
  created_at  TEXT NOT NULL,
  PRIMARY KEY (grr_key, month)
);

ALTER TABLE grr_units ENABLE ROW LEVEL SECURITY;
ALTER TABLE grr_history ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON grr_units TO pos_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON grr_history TO pos_app;
-- Owned by the API's role, as every pos table (0450h): row security does not hold back the owner, so the API reads
-- the rows (CI, 9 Dec 2026: the engine saw none while the tables belonged to the migrating role).
ALTER TABLE grr_units OWNER TO pos_app;
ALTER TABLE grr_history OWNER TO pos_app;
-- Demo mode mirrors every pos table (0203): its views take the new ones.
select demo.sync();
