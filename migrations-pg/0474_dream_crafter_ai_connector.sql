-- 0474_dream_crafter_ai_connector: the Dream Crafter AI Connector, in the supply chain engine (owner, 13 Dec 2026: every
-- Houzs-group system gets the connector; it follows the signed-in employee's own permissions, and every file comes back
-- as the file itself). Staff add Dream Crafter ERP to Claude or ChatGPT and allow it on Property OS; the AI app then
-- reads the ENGINE as that person, read only (engine/backend/src/conts/mcp/). Property OS's own connector (0378) keeps
-- its tables in schema pos and is unchanged; these are the engine's, in schema public, owned by scm_engine like the
-- engine's other tables (0047, 0391), closed to every other role (row level security on, no policy, no grant).
--
--   mcp_oauth_clients   one row per AI app that registered itself (OAuth dynamic client registration).
--   mcp_auth_requests   an open "Allow?" screen (10 minutes), between the AI app's authorize call and the answer.
--   mcp_oauth_codes     one-time authorization codes (PKCE S256), 10 minutes; only the SHA-256 of a code is kept.
--   mcp_tokens          access (1 hour) and refresh (90 days, rotating, re-checked with Property OS) tokens; hashes only.
--   mcp_calls           one row per tool call: who, which app, which tool, what it looked at, the result.
--
-- Table and column names are Houzs ERP's and the Carres engine's (Carres engine migration 2029), so the code stays one
-- port. Timestamps are ISO text written by the code, as in 0391. Additive only: five new tables, nothing else changes.
-- RE-RUN: safe (IF NOT EXISTS throughout).
-- REVERSAL (revert the code first; engine/backend/src/conts/mcp reads every table):
--   drop table if exists public.mcp_calls, public.mcp_tokens, public.mcp_oauth_codes, public.mcp_auth_requests,
--     public.mcp_oauth_clients;
-- GRANTS: none to restore; scm_engine owns the tables.

set local search_path = public, extensions;
set local lock_timeout = '5s';

create table if not exists public.mcp_oauth_clients (
  client_id     text primary key,
  client_name   text,
  redirect_uris text not null,
  created_at    text not null
);

create table if not exists public.mcp_auth_requests (
  id             text primary key,
  client_id      text not null,
  redirect_uri   text not null,
  state          text,
  code_challenge text not null,
  expires_at     text not null
);

create table if not exists public.mcp_oauth_codes (
  code_hash      text primary key,
  client_id      text not null,
  user_id        bigint not null,
  redirect_uri   text not null,
  code_challenge text not null,
  expires_at     text not null,
  used           integer not null default 0
);

create table if not exists public.mcp_tokens (
  id                 text primary key,
  user_id            bigint not null,
  client_id          text not null,
  access_hash        text not null,
  access_expires_at  text not null,
  refresh_hash       text not null,
  refresh_expires_at text not null,
  created_at         text not null,
  last_used_at       text,
  revoked_at         text
);
create index if not exists mcp_tokens_access_idx on public.mcp_tokens (access_hash);
create index if not exists mcp_tokens_refresh_idx on public.mcp_tokens (refresh_hash);
create index if not exists mcp_tokens_user_idx on public.mcp_tokens (user_id);

create table if not exists public.mcp_calls (
  id         text primary key,
  token_id   text,
  user_id    bigint not null,
  client_id  text,
  tool       text not null,
  target     text,
  status     integer,
  ok         integer not null,
  note       text,
  ms         integer,
  created_at text not null
);
create index if not exists mcp_calls_user_idx on public.mcp_calls (user_id, created_at);
create index if not exists mcp_calls_created_idx on public.mcp_calls (created_at);

do $$
declare t text;
begin
  foreach t in array array['mcp_oauth_clients', 'mcp_auth_requests', 'mcp_oauth_codes', 'mcp_tokens', 'mcp_calls'] loop
    execute format('alter table public.%I owner to scm_engine', t);
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public', t);
    if exists (select 1 from pg_roles where rolname = 'anon') then execute format('revoke all on public.%I from anon', t); end if;
    if exists (select 1 from pg_roles where rolname = 'authenticated') then execute format('revoke all on public.%I from authenticated', t); end if;
  end loop;
end $$;
