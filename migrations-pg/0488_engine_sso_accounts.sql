-- 0488_engine_sso_accounts: marks the supply chain engine's accounts that Property OS owns (security finding DC-02,
-- 15 Dec 2026). An engine account made by the Property OS sign-on (engine/backend/src/conts/sso.ts) had no mark, so
-- the engine's Forgot password sent it a reset link like any other account, and the person kept a standalone engine
-- login after being switched off in Property OS.
--
--   users.sso_source   'conts' when Property OS owns the account. The engine then refuses password sign-in, Forgot
--                      password, reset links and invitations for it (engine/backend/src/routes/auth.ts), and Property
--                      OS ends its access when the person is switched off, signed out everywhere, has the password
--                      reset or is removed (POST /api/conts-sso/end). The sign-on sets it on every account it makes or
--                      signs in, so accounts not covered by the backfill below are marked at their next sign-on.
--
-- BACKFILL: accounts the sign-on made before this mark: no invitation (invited_at and invited_by empty, which the
-- sign-on never sets) and no password. An account with a password and no invitation is NOT marked here: it may be a
-- sign-on account that already took a password through Forgot password, or one made another way. To review them
-- (read only):
--   select id, email, status, last_login_at from public.users
--    where sso_source is null and invited_at is null and invited_by is null and password_hash is not null;
--
-- Schema public, owned by scm_engine like the engine's other tables (0045). Additive: one nullable column.
-- RE-RUN: safe (IF NOT EXISTS; the backfill only fills empty values).
-- REVERSAL (revert the engine code first; conts/sso.ts, conts/sso-account.ts and routes/auth.ts read it):
--   alter table public.users drop column if exists sso_source;
set local search_path = public;
set local lock_timeout = '5s';

alter table public.users add column if not exists sso_source text;

update public.users
   set sso_source = 'conts'
 where sso_source is null
   and invited_at is null
   and invited_by is null
   and password_hash is null;
