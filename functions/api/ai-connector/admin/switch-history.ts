import { type Env, currentActor, json } from '../../../_lib/db';
import { connectorGate } from '../../../_lib/aiConnector';
import { historyPage, refuseConnector } from '../../../_lib/mcpSwitches';
import { readSwitchHistory } from '../../../_lib/mcpSwitchStore';

/** GET /api/ai-connector/admin/switch-history?page=, management only: "Change history" on System > AI Connector.
 *  Every AI action switch change from the audit log, newest first, 25 a page (page clamped to 1..400):
 *  { page, pageSize, total, changes: [{ id, at, by, key, name, before, after, note }] }. */
export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const refused = refuseConnector(request, currentActor()?.via === 'ai_connector');
  if (refused) return refused;
  const gate = await connectorGate(request, env, true);
  if (gate.response) return gate.response;
  return json(await readSwitchHistory(env, historyPage(new URL(request.url).searchParams.get('page'))));
};
