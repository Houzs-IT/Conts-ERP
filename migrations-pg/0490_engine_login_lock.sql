-- 0490_engine_login_lock: a per-account lock for the supply chain engine's password sign-in (security finding DC-03,
-- 15 Dec 2026). POST /api/auth/login (engine/backend/src/routes/auth.ts) only limited 10 tries per email and address,
-- so guesses spread over many addresses never stopped.
--
--   users.failed_login_count   wrong passwords in a row. Raised in one UPDATE ... RETURNING, so parallel guesses each
--                              count; set back to 0 by a correct password and when the lock starts.
--   users.login_locked_until   ISO time; while it is in the future the engine refuses password sign-in for the account
--                              (429, the same answer as the per-address limit). Set for 15 minutes after 10 wrong
--                              passwords in a row.
--
-- Schema public, owned by scm_engine like the engine's other tables (0045). Additive: one column with a default and
-- one nullable column; no backfill. The engine deploy reads both, so apply this first (deploy-engine-production.yml
-- refuses while it is pending).
-- RE-RUN: safe (IF NOT EXISTS).
-- REVERSAL (revert the engine code first; routes/auth.ts reads both):
--   alter table public.users drop column if exists login_locked_until;
--   alter table public.users drop column if exists failed_login_count;
set local search_path = public;
set local lock_timeout = '5s';

alter table public.users add column if not exists failed_login_count integer not null default 0;
alter table public.users add column if not exists login_locked_until text;
