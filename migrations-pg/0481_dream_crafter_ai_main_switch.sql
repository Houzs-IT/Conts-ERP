-- 0481_dream_crafter_ai_main_switch: the main "Allow AI actions" switch for the Dream Crafter AI Connector, in the
-- supply chain engine (owner, 14 Dec 2026: one AI Connector page for every system). Until now the engine had only the
-- module switches (mcp.write.<module>) and the high-risk one (mcp.write.high). From this release a write also needs
-- the main switch, app_settings key mcp.write.enabled (engine/backend/src/conts/mcp/write/flow.ts MAIN_SWITCH), which
-- is off when its row is missing.
--
-- So that nothing changes for people at deploy: when any module or the high-risk switch is on now, the main switch is
-- set on, with one audit_events row (the same action the Settings page writes, so it shows in Change history and in
-- Settings > Activity). When every switch is off, nothing is written and the main switch stays off (its default).
--
-- APPLY BEFORE DEPLOYING the engine that checks the main switch: without this row every AI write that was switched on
-- would be refused as "AI actions are switched off" until an admin turned the main switch on.
--
-- Data only: no table or column changes. One row in app_settings and one in audit_events at most.
-- RE-RUN: safe. The row is only inserted while it is missing, so an admin's later choice is never overwritten.
-- REVERSAL (revert the code first):
--   delete from public.app_settings where key = 'mcp.write.enabled';
-- GRANTS: none.

set local search_path = public, extensions;
set local lock_timeout = '5s';

with already_on as (
  select 1 from public.app_settings
   where key like 'mcp.write.%' and key <> 'mcp.write.enabled'
     and (value ~ '^\s*(true|1|"true"|"1")\s*$' or value ~ '"value"\s*:\s*(true|1|"true"|"1")\s*[,}]')
   limit 1
),
seeded as (
  insert into public.app_settings (key, value, updated_at, updated_by)
  select 'mcp.write.enabled', '{"value":true}', to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS'), null
   where exists (select 1 from already_on)
  on conflict (key) do nothing
  returning key
)
insert into public.audit_events (actor_id, actor_email, action, entity_type, entity_id, summary, meta)
select null, null, 'settings.ai_connector_write', 'app_setting', key, key || ' set to on (migration 0481: a module switch was already on)',
       json_build_object('key', key, 'value', true, 'before', false, 'note', 'Migration 0481')::text
  from seeded;
