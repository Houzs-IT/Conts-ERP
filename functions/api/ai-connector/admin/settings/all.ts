import { type Env, currentActor } from '../../../../_lib/db';
import { actorOf, connectorGate } from '../../../../_lib/aiConnector';
import { switchesAllRoute } from '../../../../_lib/mcpSwitches';
import { pgSwitchStore, readActionsState, switchReadiness } from '../../../../_lib/mcpSwitchStore';

/** POST /api/ai-connector/admin/settings/all { enabled, expected }, management only, from the ERP's own page:
 *  "Turn all on" / "Turn all off" on System > AI Connector. Every switch on the page (Allow AI actions, each write
 *  action and module, High-risk actions) in ONE transaction with their audit rows, and only when the switches it
 *  would change are exactly `expected` (the ones its dialog listed); otherwise nothing changes (409). Never through
 *  the AI Connector: the write catalog excludes it (mcpCatalogData.ts) and the session middleware refuses a
 *  connector token here. The person's yes, their own permissions, Approve for high-risk actions and the daily limits
 *  are untouched (functions/_lib/mcpSwitches.ts). */
export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  let session: Parameters<typeof actorOf>[0] | null = null;
  return switchesAllRoute(request, {
    viaConnector: currentActor()?.via === 'ai_connector',
    gate: async () => {
      const gate = await connectorGate(request, env, true);
      if (gate.response) return gate.response;
      session = gate.session;
      return null;
    },
    readiness: () => switchReadiness(env),
    store: () => pgSwitchStore(env, actorOf(session!)),
    state: () => readActionsState(env),
  });
};
