-- One row per worker who tapped "Forgot PIN" and has no way to get a reset link, so the office sees who is waiting for a
-- new PIN. The row goes when a new PIN is given or chosen, or when the worker signs in.
-- login_events.result gains 'pin_requested', so requests are counted per connection.
--
-- Optional: the code checks for this table before using it (functions/_lib/pinRequests.ts). Without it, the office
-- route of Forgot PIN tells the worker to call instead.
--
-- REVERSAL (revert the code first):
--   select demo.drop_views();
--   drop table pos.pin_requests;
--   drop table if exists demo.pin_requests;
--   select demo.sync();
--   delete from pos.login_events where result = 'pin_requested';
--   then restore login_events_result_check without 'pin_requested'.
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

ALTER TABLE login_events DROP CONSTRAINT IF EXISTS login_events_result_check;
ALTER TABLE login_events ADD CONSTRAINT login_events_result_check
  CHECK (result IN ('success','wrong_password','locked','2fa_failed','inactive','pin_requested'));

-- Demo mode mirrors every pos table (0203): it takes the new one.
select demo.sync();
