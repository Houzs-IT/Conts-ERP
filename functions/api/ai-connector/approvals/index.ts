import { type Env, json, nowIso } from '../../../_lib/db';
import { connectorGate } from '../../../_lib/aiConnector';
import { appForRedirect } from '../../../_lib/mcpAccess';
import { catalogEntry } from '../../../_lib/mcpCatalog';
import { changeReady, listApprovals } from '../../../_lib/mcpStore';

/**
 * GET /api/ai-connector/approvals: the signed-in person's own high-risk AI actions sent for approval (security review
 * round 2, 14 Dec 2026). A high-risk action is never done from the chat: confirm_action only sends it here, and the
 * person who proposed it approves or rejects it in the ERP (POST ./[id]). Each shows the action, its target, every
 * field before -> after in full, the AI app it came from (named by its return address), when, and when it expires.
 * Only the person's own rows (session.userId).
 */
export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const gate = await connectorGate(request, env, false);
  if (gate.response) return gate.response;
  if (!(await changeReady(env))) return json({ data: [] });
  const now = nowIso();
  const rows = await listApprovals(env, gate.session.userId);
  return json({
    data: rows.map(r => {
      const e = catalogEntry(r.actionId ?? '');
      const p = (r.payload ?? {}) as { method?: string; path?: string; body?: unknown; before?: unknown; label?: string };
      const status = r.usedAt ? (r.outcome === 'cancelled' ? 'rejected' : r.outcome === 'failed' ? 'failed' : r.outcome === 'done' ? 'approved' : 'running') : r.expiresAt <= now ? 'expired' : 'waiting';
      return {
        id: r.id, status, action: e?.summary ?? r.actionId ?? 'Unknown action', actionId: r.actionId, target: p.label ?? '',
        request: `${p.method ?? ''} ${p.path ?? ''}`.trim(), summary: r.summary, before: p.before ?? null, after: p.body ?? null,
        app: appForRedirect(r.redirectUris[0] ?? '') ?? 'An unknown app', proposedAt: r.proposedAt, sentAt: r.sentAt, expiresAt: r.expiresAt,
        decidedAt: r.usedAt, result: r.result,
      };
    }),
  });
};
