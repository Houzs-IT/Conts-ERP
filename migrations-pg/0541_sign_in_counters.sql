-- 0541_sign_in_counters: one running count per thing that is limited at sign-in, added up by the database so tries sent
-- together are each counted before any of them is checked (functions/_lib/tries.ts). The key says what is counted:
--
--   address:<ip>                wrong passwords, PINs and codes from one connection in 15 minutes
--   reset:<ip>                  requests for a reset link or a new PIN from one connection in 15 minutes
--   reset-link:<user>           reset links asked for one account in 15 minutes
--   pin:<user>:<network>        wrong PINs for one worker from one network
--   device:<user>:<device>      wrong PINs for one worker on a phone they have signed in on before
--
-- Optional: the code checks for the table before using it. Without it, sign-in limits work as before.
-- Additive: one new table. RE-RUN: safe (IF NOT EXISTS).
-- REVERSAL (revert the code first):
--   select demo.drop_views();
--   drop table if exists pos.sign_in_counters;
--   drop table if exists demo.sign_in_counters;
--   select demo.sync();
set local search_path = pos;
set local lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS sign_in_counters (
  key    TEXT PRIMARY KEY,
  since  TEXT NOT NULL,
  n      INTEGER NOT NULL DEFAULT 0
);

ALTER TABLE sign_in_counters OWNER TO pos_app;
ALTER TABLE sign_in_counters ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON sign_in_counters TO pos_app;

-- Demo mode mirrors every pos table (0203): it takes the new one.
select demo.sync();
