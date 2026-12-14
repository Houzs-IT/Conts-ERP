-- 0476_dream_crafter_ai_write_actions: write actions for the Dream Crafter AI Connector, in the supply chain engine
-- (owner, 13 Dec 2026: every write function usable through the AI connector, as the signed-in employee with exactly their
-- permissions and company scope, confirm first then do). engine/backend/src/conts/mcp/write/ stores each proposal here;
-- confirm_action claims it ONCE (UPDATE ... WHERE used_at IS NULL AND expires_at > now RETURNING) and only then makes
-- the one write through the engine's own route as the person. Nothing else in this table is a business record.
--
--   mcp_pending_actions   one proposal: whose (person, token, AI app), which catalog action, the exact method, path and
--                         body confirm_action sends, the record as it read "before" and its fingerprint (a change made
--                         in between refuses the confirm as stale), 10 minutes to live, and what happened (running /
--                         done + route status / stale / cancelled). A high-tier change is never made from the chat:
--                         confirm_action sets outcome 'awaiting' (24 hours) and it runs only when the person who
--                         proposed it clicks Approve in the app (decided_by / decided_at), or is rejected there.
--   mcp_write_counts      the daily write limit (30 normal, 10 high per person per Malaysia day), one atomic upsert.
--   mcp_doc_pdf_copies    the latest printed PDF of each document (PDF option (c)).
--
-- Same table and column names as the Carres engine's mirror (Carres engine migration 2029 family), so the framework
-- folder stays one port. Schema public, owned by scm_engine like the connector's other tables (0474), closed to every
-- other role (row level security on, no policy, no grant). Timestamps are ISO text written by the code, as in 0474.
-- Property OS's own pos.mcp_pending_actions (0380, 0396) is a different table in schema pos and is not touched.
-- The audit row of each confirmed write goes to the engine's existing public.audit_events (action 'ai_connector.<id>',
-- meta.via = 'ai_connector', before / after): no change to that table.
--
-- Security review 12 (13 Dec 2026): mcp_oauth_clients (0474) gains registered_ip, the address a client registered
-- from, so /api/mcp/oauth/register can be throttled per address (and overall) from the table itself, plus an index on
-- created_at for those counts.
--
-- Additive only: three new tables, two nullable columns, four indexes.
-- RE-RUN: safe (IF NOT EXISTS throughout).
-- REVERSAL (revert the code first; engine/backend/src/conts/mcp/write and conts/mcp/store.ts read these):
--   drop table if exists public.mcp_pending_actions;
--   drop table if exists public.mcp_write_counts;
--   drop table if exists public.mcp_doc_pdf_copies;   (and the R2 objects under doc-pdfs/ in POD_BUCKET)
--   drop index if exists public.mcp_oauth_clients_created_idx;
--   alter table public.mcp_oauth_clients drop column if exists registered_ip;
--   alter table public.mcp_tokens drop column if exists redirect_uri;
-- GRANTS: none to restore; scm_engine owns the table.

set local search_path = public, extensions;
set local lock_timeout = '5s';

create table if not exists public.mcp_pending_actions (
  id              text primary key,
  user_id         bigint not null,
  token_id        text,
  client_id       text,
  action_id       text not null,
  tier            text not null check (tier in ('normal', 'high')),
  method          text not null check (method in ('POST', 'PUT', 'PATCH', 'DELETE')),
  path            text not null,
  body            text,
  before_json     text,
  before_hash     text not null default '',
  summary         text,
  app_name        text,
  created_at      text not null,
  expires_at      text not null,
  used_at         text,
  outcome         text,
  status          integer,
  note            text,
  awaiting_since  text,
  decided_by      bigint,
  decided_at      text
);
create index if not exists mcp_pending_actions_user_idx on public.mcp_pending_actions (user_id, used_at);
create index if not exists mcp_pending_actions_expires_idx on public.mcp_pending_actions (expires_at);
create index if not exists mcp_pending_actions_awaiting_idx on public.mcp_pending_actions (user_id, outcome) where used_at is null;

-- The daily write limit, one row per person, Malaysia day and tier. A write reserves its place with ONE conditional
-- upsert (insert, or n = n + 1 only while n is under the limit, RETURNING n): the row lock makes parallel confirms
-- queue on it, so they can never take more places than the limit (security review round 2, item C).
create table if not exists public.mcp_write_counts (
  user_id bigint not null,
  day     text   not null,
  tier    text   not null check (tier in ('normal', 'high')),
  n       integer not null default 0,
  primary key (user_id, day, tier)
);

-- PDF option (c), owner 13 Dec 2026: the latest PDF the screen printed for each document. One row per document (kind
-- + number), replaced by each print; the bytes are in R2 (POD_BUCKET, doc-pdfs/<kind>/<number>.pdf). What the
-- AI connector needs to return it to a person who may see it: the company, the document's version when it was drawn
-- (to say plainly when the document changed since), who printed it and when, the size, and whether it may show cost.
create table if not exists public.mcp_doc_pdf_copies (
  doc_kind        text not null,
  doc_number      text not null,
  company_id      bigint,
  doc_version     text,
  printed_by      bigint not null,
  printed_by_name text not null default '',
  printed_at      text not null,
  size_bytes      integer not null,
  shows_cost      integer not null default 0,
  r2_key          text not null,
  primary key (doc_kind, doc_number)
);

alter table public.mcp_oauth_clients add column if not exists registered_ip text;
-- The return address a connection was authorised through, so the AI app is named by it (never by client_name).
alter table public.mcp_tokens add column if not exists redirect_uri text;
create index if not exists mcp_oauth_clients_created_idx on public.mcp_oauth_clients (created_at);

do $$
begin
  execute 'alter table public.mcp_pending_actions owner to scm_engine';
  execute 'alter table public.mcp_write_counts owner to scm_engine';
  execute 'alter table public.mcp_doc_pdf_copies owner to scm_engine';
  execute 'alter table public.mcp_doc_pdf_copies enable row level security';
  execute 'revoke all on public.mcp_doc_pdf_copies from public';
  execute 'alter table public.mcp_write_counts enable row level security';
  execute 'revoke all on public.mcp_write_counts from public';
  execute 'alter table public.mcp_pending_actions enable row level security';
  execute 'revoke all on public.mcp_pending_actions from public';
  if exists (select 1 from pg_roles where rolname = 'anon') then execute 'revoke all on public.mcp_pending_actions from anon'; execute 'revoke all on public.mcp_write_counts from anon'; execute 'revoke all on public.mcp_doc_pdf_copies from anon'; end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then execute 'revoke all on public.mcp_pending_actions from authenticated'; execute 'revoke all on public.mcp_write_counts from authenticated'; execute 'revoke all on public.mcp_doc_pdf_copies from authenticated'; end if;
end $$;
