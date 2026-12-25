-- 0540_engine_session_ref: which Property OS browser opened a supply chain session.
--
--   sessions.sso_ref   a fingerprint of the Property OS session the sign-on came from (functions/_lib/scmEngine.ts
--                      sessionRef), so signing out there ends the sessions that browser opened here and no others.
--
-- Schema public, owned by scm_engine like the engine's other tables (0045). Additive: one nullable column, no backfill;
-- a session opened before this has none and runs out by itself within about a day.
-- RE-RUN: safe (IF NOT EXISTS).
-- REVERSAL:
--   alter table public.sessions drop column if exists sso_ref;
set local search_path = public;
set local lock_timeout = '5s';

alter table public.sessions add column if not exists sso_ref text;
