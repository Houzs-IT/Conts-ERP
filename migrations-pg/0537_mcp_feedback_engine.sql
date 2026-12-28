-- 0537_mcp_feedback_engine: the Dream Crafter AI Connector's wrong-answer reports and four new call-log fields, in the
-- supply chain engine (phase 2, owner 16 Dec 2026; engine/backend/src/conts/mcp/wrong-answer.ts, store.ts).
--
--   mcp_calls.question_redacted  the tool's own question / search text with secrets AND values scrubbed, at most 300
--                                characters; cleared after 180 days (store.ts clearOldQuestions, run with the log write)
--   mcp_calls.metric_ids         the metric ids an answer was about, where the server knows them
--   mcp_calls.error_class        rate_limited / forbidden / not_found / bad_request / tool_error / no_guide ...
--   mcp_calls.client_version     the AI app's User-Agent, at most 80 characters
--   mcp_feedback                 one row per report_wrong_answer call: the hub ticket it became, or why it did not
--
-- Schema public, owned by scm_engine like the connector's other tables (0474, 0477), closed to every other role (row
-- level security on, no policy, no grant). Timestamps are ISO text written by the code, as in 0474.
-- Additive only: four nullable columns and one new table.
-- RE-RUN: safe (IF NOT EXISTS throughout).
-- REVERSAL (revert the code first; engine/backend/src/conts/mcp reads these):
--   drop table if exists public.mcp_feedback;
--   alter table public.mcp_calls drop column if exists question_redacted, drop column if exists metric_ids,
--     drop column if exists error_class, drop column if exists client_version;
-- GRANTS: none to restore; scm_engine owns the tables.

set local search_path = public, extensions;
set local lock_timeout = '5s';

alter table public.mcp_calls add column if not exists question_redacted text;
alter table public.mcp_calls add column if not exists metric_ids text[];
alter table public.mcp_calls add column if not exists error_class text;
alter table public.mcp_calls add column if not exists client_version text;
create index if not exists mcp_calls_question_idx on public.mcp_calls (created_at) where question_redacted is not null;

create table if not exists public.mcp_feedback (
  id                text primary key,
  call_id           text,
  kind              text not null,
  metric_id         text,
  mcp_value         text,
  staff_value       text,
  staff_id          bigint not null,
  idempotency_key   text not null,
  hub_ticket_code   text,
  status            text not null,
  question_redacted text,
  created_at        text not null
);
create index if not exists mcp_feedback_staff_idx on public.mcp_feedback (staff_id, created_at);
create index if not exists mcp_feedback_key_idx on public.mcp_feedback (idempotency_key);

do $$
begin
  execute 'alter table public.mcp_feedback owner to scm_engine';
  execute 'alter table public.mcp_feedback enable row level security';
  execute 'revoke all on public.mcp_feedback from public';
  if exists (select 1 from pg_roles where rolname = 'anon') then execute 'revoke all on public.mcp_feedback from anon'; end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then execute 'revoke all on public.mcp_feedback from authenticated'; end if;
end $$;
