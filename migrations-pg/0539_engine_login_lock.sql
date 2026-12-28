-- 0539_engine_login_lock: the supply chain server's password sign-in locks an account for 15 minutes after ten wrong
-- passwords in a row (engine/backend/src/services/login-lock.ts).
--
--   users.failed_login_count   passwords tried in a row without a right one, counted before each is checked.
--   users.login_locked_until   ISO time; while it is in the future password sign-in for the account is refused (429).
--
-- Schema public, owned by scm_engine like the engine's other tables (0045). Additive: one column with a default and one
-- nullable column; no backfill. Until this is applied the code signs people in as before and keeps no count.
-- RE-RUN: safe (IF NOT EXISTS).
-- REVERSAL:
--   alter table public.users drop column if exists login_locked_until;
--   alter table public.users drop column if exists failed_login_count;
set local search_path = public;
set local lock_timeout = '5s';

alter table public.users add column if not exists failed_login_count integer not null default 0;
alter table public.users add column if not exists login_locked_until text;
