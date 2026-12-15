-- 0486_dream_crafter_ai_main_switch: the main "Allow AI actions" switch for the Dream Crafter AI Connector, in the
-- supply chain engine (owner, 14 Dec 2026: one AI Connector page for every system). Until now the engine had only the
-- module switches (mcp.write.<module>) and the high-risk one (mcp.write.high). From this release a write also needs
-- the main switch, app_settings key mcp.write.enabled (engine/backend/src/conts/mcp/write/flow.ts MAIN_SWITCH), which
-- is off when its row is missing.
--
-- So that nothing changes for people at deploy, the main switch row is written once, on the first run:
--   any module or the high-risk switch on now  -> {"value":true}, with one audit_events row (the action the Settings
--                                                 page writes, so it shows in Change history and Settings > Activity)
--   every switch off                           -> {"value":false}, no audit row (nothing changes: off is the default)
-- Either way the row then exists, so a re-run never changes it: an admin's later choice is kept, and a module switched
-- on later never turns the main switch on by itself.
--
-- Also an index for Change history (GET /api/settings/ai-connector/switch-history): the switch rows of audit_events,
-- newest first.
--
-- APPLY BEFORE DEPLOYING the engine that checks the main switch: without this row every AI write that was switched on
-- would be refused as "AI actions are switched off" until an admin turned the main switch on.
--
-- Additive: one row in app_settings, at most one in audit_events, one partial index.
-- RE-RUN: safe (the row is inserted only while missing; IF NOT EXISTS on the index).
-- REVERSAL (revert the code first):
--   delete from public.app_settings where key = 'mcp.write.enabled';
--   drop index if exists public.audit_events_ai_switch_idx;
-- GRANTS: none.

set local search_path = public, extensions;
set local lock_timeout = '5s';

with already_on as (
  select exists (
    select 1 from public.app_settings
     where key like 'mcp.write.%' and key <> 'mcp.write.enabled'
       and (value ~ '^\s*(true|1|"true"|"1")\s*$' or value ~ '"value"\s*:\s*(true|1|"true"|"1")\s*[,}]')
  ) as on_now
),
seeded as (
  insert into public.app_settings (key, value, updated_at, updated_by)
  select 'mcp.write.enabled', case when on_now then '{"value":true}' else '{"value":false}' end,
         to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS'), null
    from already_on
  on conflict (key) do nothing
  returning key, value
)
insert into public.audit_events (actor_id, actor_email, action, entity_type, entity_id, summary, meta)
select null, null, 'settings.ai_connector_write', 'app_setting', key, key || ' set to on (migration 0486: a module switch was already on)',
       json_build_object('key', key, 'value', true, 'before', false, 'note', 'Migration 0486')::text
  from seeded where value = '{"value":true}';

create index if not exists audit_events_ai_switch_idx on public.audit_events (created_at desc, id desc)
  where action = 'settings.ai_connector_write';
