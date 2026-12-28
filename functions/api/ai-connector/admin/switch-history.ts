import { type Env, currentActor, json } from '../../../_lib/db';
import { connectorGate } from '../../../_lib/aiConnector';
import { historyPage, refuseConnector } from '../../../_lib/mcpSwitches';
import { readSwitchHistory } from '../../../_lib/mcpSwitchStore';

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const refused = refuseConnector(request, currentActor()?.via === 'ai_connector');
  if (refused) return refused;
  const gate = await connectorGate(request, env, true);
  if (gate.response) return gate.response;
  return json(await readSwitchHistory(env, historyPage(new URL(request.url).searchParams.get('page'))));
};
