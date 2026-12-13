-- 0475_mcp_write_catalog: the AI Connector may now propose ANY write in the ERP, as the signed-in person with exactly
-- their permissions (owner, 13 Dec 2026), through the write catalog (functions/_lib/mcpCatalog.ts): propose_change and
-- its named wrappers store the proposal here for 10 minutes, and only confirm_action, after the person said yes, makes
-- the ONE write through the ERP's own route as that person. A high-risk action (delete, cancel, money, access, sending
-- outside) is never done from the chat (security review round 2): confirm_action only sends it for the person's own
-- approval in the ERP (System > AI Connector), where they approve or reject it within 24 hours. Every row the confirmed write leaves in the audit trail
-- says it came through the AI Connector.
--
--   mcp_pending_actions.kind      widened with 'change' (a catalog proposal). 0396 had widened it for the notes.
--   mcp_pending_actions.tier      'normal' | 'high' for a catalog proposal (null for the older named actions, which count
--                                 as normal): the daily limits are counted per tier.
--   mcp_pending_actions.armed_at  when confirm_action sent a high-risk proposal for approval in the ERP (expires_at is
--                                 then 24 hours later); only such a proposal can be approved, by the person who proposed it.
--   mcp_pending_actions.action_id the catalog entry (functions/_lib/mcpCatalogData.ts) a 'change' proposal runs.
--   mcp_tokens.redirect_uri       the return address the sign-in actually used (the ERP names the app by it, never by
--                                 the name the app gave itself; independent review of 4ec5f9a7). Null on older tokens.
--   mcp_oauth_clients.registered_ip_hash  the hashed address an AI app registered from: /register is throttled per
--                                 address and overall (security review, 14 Dec 2026). Index on created_at for the count.
--   pos.audit_row_change()        unchanged from 0473 but for its source: a write stamped with app.via (set local to the
--                                 statement's transaction by functions/_lib/db.ts, 'ai_connector' for a confirmed AI
--                                 Connector write, 'import' for a channel / OTA import or sync, by the person who ran
--                                 it or by System) is recorded with that source instead of 'row' or 'system'. Imports
--                                 before this is applied keep no history row: nothing is backfilled.
--
-- Additive: one CHECK widened, five new nullable columns, one index, one function replaced in place. No row changes.
-- Until this is applied the new tools answer "not set up on this system yet (migration 0475)" (mcpStore.ts
-- changeReady), their switches on System > AI Connector stay disabled, and the older actions and every read are
-- unaffected; the trigger rows of a confirmed write say 'row' until then (the ai_connector audit row says it anyway).
--
-- APPLY: production through the GitHub workflow "Apply migrations to production", dry run first, then only=0475.
-- RE-RUN: safe (drop/add constraint, add column if not exists, create or replace).
-- REVERSAL (revert the code first; the constraint is refused while 'change' rows exist, delete those first):
--   alter table pos.mcp_pending_actions drop constraint if exists mcp_pending_actions_kind_check;
--   alter table pos.mcp_pending_actions add constraint mcp_pending_actions_kind_check
--     check (kind in ('meeting', 'email', 'mail_reply', 'reservation_note', 'cleaning_note'));
--   alter table pos.mcp_pending_actions drop column if exists tier, drop column if exists armed_at,
--     drop column if exists action_id;
--   alter table pos.mcp_oauth_clients drop column if exists registered_ip_hash;
--   alter table pos.mcp_tokens drop column if exists redirect_uri;
--   drop index if exists pos.mcp_oauth_clients_created_idx;
--   re-run the pos.audit_row_change() definition from 0473 (the only difference is the source line);
--   select demo.sync();
-- GRANTS: unchanged (pos_app owns mcp_pending_actions, 0380; the function runs as the caller, as in 0473).

set local search_path = pos;
set local lock_timeout = '5s';

ALTER TABLE mcp_pending_actions DROP CONSTRAINT IF EXISTS mcp_pending_actions_kind_check;
ALTER TABLE mcp_pending_actions ADD CONSTRAINT mcp_pending_actions_kind_check
  CHECK (kind IN ('meeting', 'email', 'mail_reply', 'reservation_note', 'cleaning_note', 'change'));
ALTER TABLE mcp_pending_actions ADD COLUMN IF NOT EXISTS tier TEXT;
ALTER TABLE mcp_pending_actions DROP CONSTRAINT IF EXISTS mcp_pending_actions_tier_check;
ALTER TABLE mcp_pending_actions ADD CONSTRAINT mcp_pending_actions_tier_check CHECK (tier IS NULL OR tier IN ('normal', 'high'));
ALTER TABLE mcp_pending_actions ADD COLUMN IF NOT EXISTS armed_at TEXT;
ALTER TABLE mcp_pending_actions ADD COLUMN IF NOT EXISTS action_id TEXT;
-- Security review (14 Dec 2026): /api/mcp/oauth/register is throttled per address; the address is kept hashed only.
ALTER TABLE mcp_oauth_clients ADD COLUMN IF NOT EXISTS registered_ip_hash TEXT;
CREATE INDEX IF NOT EXISTS mcp_oauth_clients_created_idx ON mcp_oauth_clients (created_at);
-- Independent review of 4ec5f9a7: the return address each sign-in used, so the ERP names the app by it.
ALTER TABLE mcp_tokens ADD COLUMN IF NOT EXISTS redirect_uri TEXT;

-- tg_argv[0]: the record the history belongs to (its audit entity_table); tg_argv[1]: the column holding its id.
create or replace function pos.audit_row_change() returns trigger language plpgsql as $$
declare
  o jsonb; n jsonb; b jsonb := '{}'::jsonb; a jsonb := '{}'::jsonb; k text;
  actor text := nullif(current_setting('app.actor_id', true), '');
  quiet constant text[] := array['updated_at', 'last_login_at', 'failed_attempts', 'locked_until', 'totp_last_step'];
begin
  if tg_table_schema <> 'pos' then return null; end if;
  begin
    if tg_op <> 'INSERT' then o := to_jsonb(old); end if;
    if tg_op <> 'DELETE' then n := to_jsonb(new); end if;
    if tg_op = 'UPDATE' then
      for k in select jsonb_object_keys(n) loop
        if not (k = any(quiet)) and (o -> k) is distinct from (n -> k) then
          b := b || jsonb_build_object(k, o -> k);
          a := a || jsonb_build_object(k, n -> k);
        end if;
      end loop;
      if a = '{}'::jsonb then return null; end if;
    elsif tg_op = 'INSERT' then
      a := n - quiet;
    else
      b := o - quiet;
    end if;
    insert into pos.audit_log (actor_id, actor_label, action, entity_table, entity_id, before_state, after_state, source, occurred_at, on_behalf_of)
    values (
      actor,
      case when actor is null then 'System' else coalesce(nullif(current_setting('app.actor_label', true), ''), 'Unknown') end,
      tg_table_name || '.' || lower(tg_op),
      tg_argv[0],
      coalesce(coalesce(n, o) ->> tg_argv[1], '?'),
      case when b = '{}'::jsonb then null else pos.audit_mask(b)::text end,
      case when a = '{}'::jsonb then null else pos.audit_mask(a)::text end,
      coalesce(nullif(current_setting('app.via', true), ''), case when actor is null then 'system' else 'row' end),
      to_char(clock_timestamp() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      nullif(current_setting('app.on_behalf_of', true), ''));
  exception when others then
    raise warning 'audit_row_change: %.% % not recorded: %', tg_table_schema, tg_table_name, tg_op, sqlerrm;
  end;
  return null;
end $$;

-- Demo mode mirrors every pos column (0203). The connector's own requests never run in Demo mode, so its rows are real.
select demo.sync();
