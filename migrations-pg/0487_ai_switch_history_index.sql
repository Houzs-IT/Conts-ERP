-- 0487_ai_switch_history_index: an index for the AI Connector page's Change history (GET
-- /api/ai-connector/admin/switch-history, functions/_lib/mcpSwitchStore.ts readSwitchHistory). That query reads the
-- settings rows of audit_log newest first (entity_table = 'settings', ORDER BY occurred_at DESC, id DESC, 25 a page);
-- the existing indexes start with entity_table + entity_id or entity_id, so each page sorted every settings row.
-- Index only: no code depends on it. Additive.
-- RE-RUN: safe (IF NOT EXISTS).
-- REVERSAL: DROP INDEX IF EXISTS pos.audit_log_settings_history_idx;
set local search_path = pos;
set local lock_timeout = '5s';

CREATE INDEX IF NOT EXISTS audit_log_settings_history_idx ON audit_log (occurred_at DESC, id DESC) WHERE entity_table = 'settings';
