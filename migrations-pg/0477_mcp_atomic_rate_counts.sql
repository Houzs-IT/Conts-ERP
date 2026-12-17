-- 0477_mcp_atomic_rate_counts: atomic limits for the Dream Crafter AI Connector, in the supply chain engine (read
-- hardening, 14 Dec 2026). Before this, both limits were counted from the tables they guard and the row was written
-- afterwards, so calls or registrations arriving at the same moment all saw the same count and all went ahead.
--
--   mcp_call_counts      one row per person: `recent`, the times (ms) of their calls in the last 60 seconds, and
--                        `hours`, their calls per clock hour for the current hour and the 24 before it. A call takes
--                        its place with ONE conditional upsert before it runs (engine/backend/src/conts/mcp/ratelimit.ts
--                        CLAIM_CALL_SQL: 60 in any 60 seconds, under 3,000 in the last 25 clock hours, so never looser
--                        than 3,000 in any 24 hours); the row lock makes parallel calls queue, so they can never
--                        together pass a limit.
--   mcp_register_counts  one row per address ('ip:<address>') and one overall ('all'): the clock hour being counted
--                        and how many AI apps registered in it. /api/mcp/oauth/register claims both and inserts the
--                        client in ONE statement (conts/mcp/store.ts REGISTER_SQL: 10 per address, 200 overall).
--
-- mcp_calls stays the record of every call; it no longer decides the limit. Schema public, owned by scm_engine like
-- the connector's other tables (0474, 0476), closed to every other role (row level security on, no policy, no grant).
-- Timestamps are ISO text written by the code, as in 0474.
--
-- APPLY BEFORE DEPLOYING the engine that reads these tables: the limiter fails closed, so without them every
-- connector call and registration is refused.
--
-- Additive only: two new tables, nothing else changes.
-- RE-RUN: safe (IF NOT EXISTS throughout).
-- REVERSAL (revert the code first; engine/backend/src/conts/mcp/ratelimit.ts and store.ts read these):
--   drop table if exists public.mcp_call_counts;
--   drop table if exists public.mcp_register_counts;
-- GRANTS: none to restore; scm_engine owns the tables.

set local search_path = public, extensions;
set local lock_timeout = '5s';

create table if not exists public.mcp_call_counts (
  user_id bigint   primary key,
  recent  bigint[] not null default '{}',
  hours   jsonb    not null default '{}'::jsonb
);

create table if not exists public.mcp_register_counts (
  bucket text    primary key,
  hour   text    not null,
  n      integer not null default 0
);

do $$
declare t text;
begin
  foreach t in array array['mcp_call_counts', 'mcp_register_counts'] loop
    execute format('alter table public.%I owner to scm_engine', t);
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public', t);
    if exists (select 1 from pg_roles where rolname = 'anon') then execute format('revoke all on public.%I from anon', t); end if;
    if exists (select 1 from pg_roles where rolname = 'authenticated') then execute format('revoke all on public.%I from authenticated', t); end if;
  end loop;
end $$;
