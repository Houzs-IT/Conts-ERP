-- How much each AI Connector answer handed over, so that a reading far beyond a day's questions can be noticed
-- (functions/_lib/mcpReadAlarm.ts). It limits nothing. Until this is applied the code keeps no sizes and says nothing.
--
-- REVERSAL:
--   alter table pos.mcp_calls drop column result_chars, drop column result_files;
--   select demo.sync();
-- GRANTS: none needed; pos_app owns the table (0378).

set local search_path = pos;
set local lock_timeout = '5s';

ALTER TABLE mcp_calls ADD COLUMN IF NOT EXISTS result_chars INTEGER, ADD COLUMN IF NOT EXISTS result_files INTEGER;

select demo.sync();
