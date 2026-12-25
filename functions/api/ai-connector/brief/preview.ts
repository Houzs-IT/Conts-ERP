import { type Env, fail, json } from '../../../_lib/db';
import { briefGate } from '../../../_lib/aiBrief';
import { isMonday, mytNow } from '../../../_lib/mcpProactive';
import { buildBrief, withPersonToken } from '../../../_lib/mcpProactiveRun';

/** GET /api/ai-connector/brief/preview[?gaps=1]: the person's brief as it stands now, built AS them (their own
 *  short-lived connector token, revoked straight after) and shown on the page. The morning notice opens it. Only ever
 *  their own (session.userId). */
export const onRequestGet: PagesFunction<Env> = async ({ request, env, waitUntil }) => {
  const g = await briefGate(request, env, true);
  if (g.response) return g.response;
  const { person } = g;
  const withGaps = new URL(request.url).searchParams.get('gaps') === '1' || isMonday(mytNow());
  const c = { request, env, waitUntil };
  const built = await withPersonToken(c, person.session.userId, (id, token) => buildBrief(c, id, token, { withGaps }));
  if (!built) return fail('FORBIDDEN', 'The AI Connector is not turned on for your account.', 403);
  if (!built.ok) return fail('UPSTREAM', `The brief could not be built: ${built.message}`, 502);
  return json({ title: built.title, items: built.items, sections: built.sections, gaps: built.gaps, notes: built.notes });
};
