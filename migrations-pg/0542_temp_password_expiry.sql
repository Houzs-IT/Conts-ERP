-- 0542_temp_password_expiry: a temporary password or first PIN stops working 7 days after it was made
-- (functions/_lib/tempPassword.ts). Ones already waiting get 7 days from the day this is applied.
--
--   users.temp_password_expires_at   when it stops working; read only while must_change_password is on
--
-- Optional: without the column, temporary passwords work as before.
-- Additive. RE-RUN: safe (IF NOT EXISTS; only rows with no date are filled).
-- REVERSAL (revert the code first):
--   select demo.drop_views();
--   alter table pos.users drop column if exists temp_password_expires_at;
--   alter table demo.users drop column if exists temp_password_expires_at;
--   select demo.sync();
set local search_path = pos;
set local lock_timeout = '5s';

ALTER TABLE users ADD COLUMN IF NOT EXISTS temp_password_expires_at TEXT;

UPDATE users SET temp_password_expires_at = to_char((now() + interval '7 days') at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
 WHERE must_change_password = 1 AND temp_password_expires_at IS NULL;

select demo.sync();
