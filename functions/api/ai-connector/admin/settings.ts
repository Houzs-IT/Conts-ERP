import { type Env, currentActor, fail, json } from '../../../_lib/db';
import { actorOf, connectorGate } from '../../../_lib/aiConnector';
import { actionsEnabled, catalogSwitches, changeReady, mcpActionsReady, writeKindsReady, writeSwitches } from '../../../_lib/mcpStore';
import { HIGH_SWITCH_KEY, WRITE_MODULES, isWriteModule, moduleSwitchKey } from '../../../_lib/mcpCatalog';
import { WRITE_ACTIONS, writeSettingKey, type WriteAction } from '../../../_lib/mcpWrite';
import { MAIN_SWITCH_KEY, refuseConnector, refuseOtherOrigin, setSwitches } from '../../../_lib/mcpSwitches';
import { pgSwitchStore } from '../../../_lib/mcpSwitchStore';

/** POST /api/ai-connector/admin/settings, management only:
 *  { actionsEnabled: boolean }  the main switch "Allow AI actions (meetings, email)" (owner, 26 Nov 2026; default off).
 *                               On: a connected AI app may propose a meeting or an email, and do it only after the
 *                               person confirms it in the chat (functions/_lib/mcpActions.ts). Off: every proposal and
 *                               confirmation is refused, the write actions below included.
 *  { action, enabled }          round 4b: one write action's own switch (action = mail_reply | note; default off),
 *                               effective only while the main switch is on (functions/_lib/mcpWrite.ts). Needs
 *                               migration 0396.
 *  { writeModule, enabled }     the write catalog (13 Dec 2026): one module's switch (mcp.write.<module>; default off):
 *                               a connected AI app may propose any write of that module, done only after the person
 *                               confirms (functions/_lib/mcpChange.ts). Needs migration 0475.
 *  { writeHigh, enabled }       writeHigh: true. The high-risk switch (mcp.write.high; default off): deletes, cancels,
 *                               money, sending outside, each also needing its module's switch, and never done from the chat:
 *                               the person approves each in the ERP (api/ai-connector/approvals).
 *  Each change and its audit row (ai_connector.switch, shown in Change history) are ONE transaction; a switch that is
 *  already so writes nothing (functions/_lib/mcpSwitches.ts). Only from the ERP's own page, never through the AI
 *  Connector. Every switch at once: settings/all.ts. */
export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const refused = refuseConnector(request, currentActor()?.via === 'ai_connector') ?? refuseOtherOrigin(request);
  if (refused) return refused;
  const gate = await connectorGate(request, env, true);
  if (gate.response) return gate.response;
  const { session } = gate;
  const setOne = (key: string, enabled: boolean) => setSwitches(pgSwitchStore(env, actorOf(session)), { keys: [key], enabled, expected: null, note: null });
  const body = await request.json<{ actionsEnabled?: unknown; action?: unknown; enabled?: unknown; writeModule?: unknown; writeHigh?: unknown }>().catch(() => null);
  if (body && (body.writeModule !== undefined || body.writeHigh !== undefined)) {
    if (body.writeHigh !== undefined ? body.writeHigh !== true : !isWriteModule(body.writeModule)) {
      return fail('VALIDATION', `Say which module: ${WRITE_MODULES.join(', ')}; or writeHigh: true.`, 422);
    }
    if (typeof body.enabled !== 'boolean') return fail('VALIDATION', 'Say whether it is allowed.', 422);
    if (body.enabled && !((await mcpActionsReady(env)) && (await changeReady(env)))) {
      return fail('NOT_CONFIGURED', 'AI write actions are not set up on this system yet: their database update (migration 0475) has not been applied.', 503);
    }
    const key = body.writeHigh === true ? HIGH_SWITCH_KEY : moduleSwitchKey(body.writeModule as typeof WRITE_MODULES[number]);
    await setOne(key, body.enabled);
    return json({ ok: true, writeCatalog: await catalogSwitches(env) });
  }
  if (body && body.action !== undefined) {
    if (!(WRITE_ACTIONS as readonly unknown[]).includes(body.action)) return fail('VALIDATION', `Say which AI action: ${WRITE_ACTIONS.join(' or ')}.`, 422);
    if (typeof body.enabled !== 'boolean') return fail('VALIDATION', 'Say whether that AI action is allowed.', 422);
    const action = body.action as WriteAction;
    if (body.enabled && !(await writeKindsReady(env))) {
      return fail('NOT_CONFIGURED', 'This AI action is not set up on this system yet: its database update (migration 0396) has not been applied.', 503);
    }
    await setOne(writeSettingKey(action), body.enabled);
    return json({ ok: true, writeActions: await writeSwitches(env) });
  }
  if (typeof body?.actionsEnabled !== 'boolean') return fail('VALIDATION', 'Say whether AI actions are allowed.', 422);
  if (body.actionsEnabled && !(await mcpActionsReady(env))) {
    return fail('NOT_CONFIGURED', 'AI actions are not set up on this system yet: their database update (migration 0380) has not been applied.', 503);
  }
  await setOne(MAIN_SWITCH_KEY, body.actionsEnabled);
  return json({ ok: true, actionsEnabled: await actionsEnabled(env) });
};
