import { type Env, json, nowIso } from '../../../_lib/db';
import { connectorGate, refuseConnectorSession } from '../../../_lib/aiConnector';
import { appNameFor } from '../../../_lib/mcpAccess';
import { catalogEntry, hasUnsafeText, outsideAddresses } from '../../../_lib/mcpCatalog';
import { changeReady, listApprovals } from '../../../_lib/mcpStore';

/**
 * GET /api/ai-connector/approvals: the signed-in person's own high-risk AI actions (and emails, invitations and Mail
 * Center replies going outside the company) sent for approval (security review
 * round 2, 14 Dec 2026). A high-risk action is never done from the chat: confirm_action only sends it here, and the
 * person who proposed it approves or rejects it in the ERP (POST ./[id]). Each shows the action, its target, every
 * field before -> after in full, the AI app it came from (named by the return address its sign-in used), when, and
 * when it expires. Only the person's own rows (session.userId).
 *
 * Independent review of 4ec5f9a7, item 4: the card is built from the STORED structured payload (field / now / after;
 * recipients as a list; the subject; the body as its own block), never from the proposal's free-text summary, and a row
 * whose text carries a hidden or control character is marked `unsafe` (no Approve button; the approval refuses it too).
 */
/** The named actions that wait here when they go outside the company (the Connect rule). */
const NAMED: Record<string, string> = { email: 'Send an email outside the company', meeting: 'Invite people outside the company to a meeting', mail_reply: 'Reply in Mail Center outside the company' };

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === 'object' && !Array.isArray(v) ? v as Obj : {});
const strs = (v: unknown): string[] => (Array.isArray(v) ? v.map(x => String(x ?? '')) : v === undefined || v === null || v === '' ? [] : [String(v)]);
const s = (v: unknown) => (v === undefined || v === null ? '' : String(v));

/** Any text anywhere in a value with a hidden or control character (tab and newline aside). */
function unsafeIn(v: unknown, depth = 0): boolean {
  if (depth > 20) return true;
  if (typeof v === 'string') return hasUnsafeText(v);
  if (Array.isArray(v)) return v.some(x => unsafeIn(x, depth + 1));
  if (v && typeof v === 'object') return Object.entries(v as Obj).some(([k, x]) => hasUnsafeText(k) || unsafeIn(x, depth + 1));
  return false;
}

/** An email, invitation or reply as separate fields: every recipient on its own, the subject, the body. */
export function namedMessage(kind: string, payload: unknown) {
  const p = obj(payload);
  if (kind === 'email') return { from: s(p.fromAddress), to: strs(p.to), cc: strs(p.cc), bcc: strs(p.bcc), subject: s(p.subject), body: s(p.text) };
  if (kind === 'mail_reply') return { from: s(p.mailbox), to: strs(p.recipients ?? p.to), cc: [], bcc: [], subject: /^re:/i.test(s(p.subject)) ? s(p.subject) : `Re: ${s(p.subject)}`, body: s(p.text), threadId: s(p.threadId) };
  if (kind === 'meeting') return { title: s(p.title), start: s(p.start), end: s(p.end), to: strs(p.guestEmails), attendees: strs(p.attendees), body: s(p.notes) };
  return null;
}

/** A change as rows of field / now / after (a delete: every field of the record, after "(deleted)"). */
export function changeFields(method: string, before: unknown, after: unknown): { field: string; now: unknown; after: unknown }[] | null {
  const b = before && typeof before === 'object' && !Array.isArray(before) ? before as Obj : null;
  if (method === 'DELETE') return Object.entries(b ?? {}).map(([field, now]) => ({ field, now, after: '(deleted)' }));
  if (Array.isArray(after)) return null;
  return Object.entries(obj(after)).map(([field, a]) => ({ field, now: b ? (field in b ? b[field] : null) : '(new record)', after: a }));
}

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const refused = refuseConnectorSession(request);
  if (refused) return refused;
  const gate = await connectorGate(request, env, false);
  if (gate.response) return gate.response;
  if (!(await changeReady(env))) return json({ data: [] });
  const now = nowIso();
  const rows = await listApprovals(env, gate.session.userId);
  return json({
    data: rows.map(r => {
      const e = catalogEntry(r.actionId ?? '');
      const p = obj(r.payload) as { method?: string; path?: string; body?: unknown; before?: unknown; label?: string };
      const named = NAMED[r.kind];
      const status = r.usedAt ? (r.outcome === 'cancelled' ? 'rejected' : r.outcome === 'failed' ? 'failed' : r.outcome === 'done' ? 'approved' : 'running') : r.expiresAt <= now ? 'expired' : 'waiting';
      const message = named ? namedMessage(r.kind, r.payload) : null;
      const method = s(p.method);
      return {
        id: r.id, kind: r.kind, status, action: named ?? e?.summary ?? r.actionId ?? 'Unknown action', actionId: r.actionId,
        target: named ? '' : s(p.label), request: named ? '' : `${method} ${s(p.path)}`.trim(),
        message, outside: message ? outsideAddresses(message.to, 'cc' in message ? message.cc : [], 'bcc' in message ? message.bcc : []) : [],
        fields: named ? null : changeFields(method, p.before, p.body), list: !named && Array.isArray(p.body) ? p.body : null,
        unsafe: unsafeIn(r.payload),
        app: appNameFor(r.redirectUsed, r.redirectUris, r.clientId ?? ''), proposedAt: r.proposedAt, sentAt: r.sentAt, expiresAt: r.expiresAt,
        decidedAt: r.usedAt, result: r.result,
      };
    }),
  });
};
