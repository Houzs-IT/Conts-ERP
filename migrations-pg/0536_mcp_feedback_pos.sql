-- 0536_mcp_feedback_pos: the Property OS AI Connector's wrong-answer reports and four new call-log fields (phase 2,
-- owner 16 Dec 2026; functions/_lib/mcpWrongAnswer.ts, mcpStore.ts).
--
--   mcp_calls.question_redacted  the tool's own question / search text with secrets AND values scrubbed, at most 300
--                                characters; the daily cron clears it after 180 days (cronJobs.ts mcpQuestionRetention)
--   mcp_calls.metric_ids         the metric ids an answer was about, where the server knows them
--   mcp_calls.error_class        rate_limited / forbidden / not_found / stale / bad_request / tool_error / no_guide ...
--   mcp_calls.client_version     the AI app's User-Agent, at most 80 characters
--   mcp_feedback                 one row per report_wrong_answer call: the hub ticket it became, or why it did not
--
-- Additive only: four nullable columns and one new table. Timestamps are ISO text written by the code, as in 0378.
-- RE-RUN: safe (IF NOT EXISTS throughout).
-- REVERSAL (revert the code first; mcpStore.ts writes these):
--   drop table if exists pos.mcp_feedback;
--   alter table pos.mcp_calls drop column if exists question_redacted, drop column if exists metric_ids,
--     drop column if exists error_class, drop column if exists client_version;
--   select demo.sync();
-- GRANTS: pos_app owns the table (as 0378), so nothing to re-apply.

set local search_path = pos;
set local lock_timeout = '5s';

ALTER TABLE mcp_calls ADD COLUMN IF NOT EXISTS question_redacted TEXT;
ALTER TABLE mcp_calls ADD COLUMN IF NOT EXISTS metric_ids TEXT[];
ALTER TABLE mcp_calls ADD COLUMN IF NOT EXISTS error_class TEXT;
ALTER TABLE mcp_calls ADD COLUMN IF NOT EXISTS client_version TEXT;
CREATE INDEX IF NOT EXISTS mcp_calls_question_idx ON mcp_calls (created_at) WHERE question_redacted IS NOT NULL;

CREATE TABLE IF NOT EXISTS mcp_feedback (
  id                TEXT PRIMARY KEY,
  call_id           TEXT,
  kind              TEXT NOT NULL,
  metric_id         TEXT,
  mcp_value         TEXT,
  staff_value       TEXT,
  staff_id          TEXT NOT NULL,
  idempotency_key   TEXT NOT NULL,
  hub_ticket_code   TEXT,
  status            TEXT NOT NULL,
  question_redacted TEXT,
  created_at        TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS mcp_feedback_staff_idx ON mcp_feedback (staff_id, created_at);
CREATE INDEX IF NOT EXISTS mcp_feedback_key_idx ON mcp_feedback (idempotency_key);

ALTER TABLE mcp_feedback ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE ON mcp_feedback TO pos_app;
ALTER TABLE mcp_feedback OWNER TO pos_app;

-- Demo mode mirrors every pos table (0203); the connector never runs in Demo mode, so its rows are always real.
select demo.sync();
