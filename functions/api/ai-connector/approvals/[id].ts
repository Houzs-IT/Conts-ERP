import { type Env, audit, fail, json } from '../../../_lib/db';
import { actorOf, connectorGate, refuseConnectorSession } from '../../../_lib/aiConnector';
import { dispatchRequest } from '../../../_lib/mcpDispatch';
import { approveChange, rejectChange, type ApprovalDeps } from '../../../_lib/mcpChange';
import { runApprovedNamed, type Runner } from '../../../_lib/mcpActionTools';
import { dryRun } from '../../../_lib/mcpPreview';
import { actionsEnabled, approvePendingHigh, catalogSwitches, changeReady, finishPendingAction, rejectPendingHigh } from '../../../_lib/mcpStore';

/**
 * POST /api/ai-connector/approvals/:id { decision: 'approve' | 'reject' }: the person approves or rejects THEIR OWN
 * high-risk AI action in the ERP, signed in as themselves (security review round 2, 14 Dec 2026). Approve claims it
 * once (double-click safe: a second click finds nothing), with the day's high-risk limit in the same SQL step, checks
 * the switches and that the record has not changed since it was proposed, then makes the ONE call through the ERP's
 * own route as the signed-in person (its permission and company checks run as for any click). Reject never runs it.
 * An email, meeting invitation or Mail Center reply going outside the company (the Connect rule) is sent the same way,
 * as the signed-in person (Mail Center's and Meetings' own checks apply). An expired one cannot be approved. Each is in the audit trail: who, when, and the write's before and after.
 */
export const onRequestPost: PagesFunction<Env> = async ({ request, env, params, waitUntil }) => {
  const refused = refuseConnectorSession(request);
  if (refused) return refused;
  const gate = await connectorGate(request, env, false);
  if (gate.response) return gate.response;
  const { session } = gate;
  const body = await request.json<{ decision?: unknown; secret?: unknown }>().catch(() => null);
  const decision = body?.decision;
  // The password, PIN or door code the person typed on the card itself (owner, 22 Dec 2026): used for the one write and
  // dropped. It never reaches the pending row, the audit trail or the AI app.
  const typed = typeof body?.secret === 'string' ? body.secret : undefined;
  if (decision !== 'approve' && decision !== 'reject') return fail('VALIDATION', 'Choose Approve or Reject.', 422);
  if (!(await changeReady(env))) return fail('NOT_CONFIGURED', 'AI write actions are not set up on this system yet (migration 0475).', 503);
  const id = String(params.id ?? '');
  if (!/^mcpx_[A-Za-z0-9_-]{16,40}$/.test(id)) return fail('NOT_FOUND', 'That AI action does not exist.', 404);

  const origin = new URL(request.url).origin;
  // The signed-in person's own session, never the connector's token: the same cookie their browser sent.
  // `tx`: a previewed action's run (mcpPreview.ts): its transaction, and no work kept for after the answer.
  const asPerson = (method: string, path: string, b?: unknown, key = `mcp-approve-${id}`, tx?: Env) => dispatchRequest(new Request(origin + path, {
    method,
    headers: {
      cookie: request.headers.get('cookie') ?? '', accept: 'application/json', 'user-agent': request.headers.get('user-agent') ?? 'ERP',
      ...(b !== undefined ? { 'content-type': 'application/json' } : {}), ...(method !== 'GET' ? { 'idempotency-key': key } : {}),
    },
    body: b === undefined ? undefined : JSON.stringify(b),
  }), tx ?? env, tx ? () => {} : waitUntil);
  const readAs = async (path: string, q?: Record<string, unknown>) => {
    const qs = q && Object.keys(q).length ? `?${new URLSearchParams(Object.entries(q).map(([k, v]) => [k, String(v)]))}` : '';
    const res = await asPerson('GET', path + qs);
    const v = await res.json().catch(() => null);
    return res.ok ? { ok: true as const, status: res.status, value: v } : { ok: false as const, status: res.status, message: `HTTP ${res.status}` };
  };
  // The named actions (email, meeting, Mail Center reply) as the signed-in person: no connector permit, their session.
  const runner: Runner = {
    env, origin, userId: session.userId, waitUntil,
    call: (method, path, o) => asPerson(method, path, o.body, `mcp-${o.actionId}`),
    read: readAs,
  };

  const d: ApprovalDeps = {
    switches: async () => ({ main: await actionsEnabled(env), ...(await catalogSwitches(env)) }),
    read: readAs,
    write: async (_cid, req) => {
      const res = await asPerson(req.method, req.path, req.body);
      return { status: res.status, body: await res.json().catch(() => null) };
    },
    audit: row => audit(env, { ...actorOf(session), ...row, source: 'web' }),
    claim: cid => approvePendingHigh(env, cid, session.userId),
    reject: cid => rejectPendingHigh(env, cid, session.userId),
    finishPending: (cid, outcome, result) => finishPendingAction(env, cid, outcome, result),
    runNamed: (kind, cid, payload) => runApprovedNamed(runner, { label: session.fullName || session.email }, kind, cid, payload),
    preview: (req, commitKey) => dryRun(env, tx => asPerson(req.method, req.path, req.body, commitKey ? `mcp-approve-${id}` : `mcp-preview-${crypto.randomUUID()}`, tx), commitKey),
  };
  const o = decision === 'approve' ? await approveChange(d, id, typed) : await rejectChange(d, id);
  if (!o.ok) return fail(o.status === 404 ? 'NOT_FOUND' : o.status === 409 ? 'CONFLICT' : o.status === 403 ? 'FORBIDDEN' : 'FAILED', o.message ?? 'Not done.', o.status >= 400 ? o.status : 400);
  return json({ ok: true, partly: o.body?.partly === true, message: String(o.body?.message ?? 'Done.') });
};
