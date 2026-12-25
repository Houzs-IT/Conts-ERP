import { type Env, json, nowIso } from '../../../_lib/db';
import { connectorGate, refuseConnectorSession } from '../../../_lib/aiConnector';
import { appNameFor } from '../../../_lib/mcpAccess';
import { catalogEntry, isDeleteRoute, outsideAddresses } from '../../../_lib/mcpCatalog';
import { approvalTextRefusal } from '../../../_lib/mcpChange';
import { fieldWithRm, withRm } from '../../../_lib/mcpMoney';
import { COMPANY, fieldLabel, valueWords } from '../../../_lib/mcpWords';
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

/** An email, invitation or reply as separate fields: every recipient on its own, the subject, the body. */
export function namedMessage(kind: string, payload: unknown) {
  const p = obj(payload);
  if (kind === 'email') return { from: s(p.fromAddress), to: strs(p.to), cc: strs(p.cc), bcc: strs(p.bcc), subject: s(p.subject), body: s(p.text) };
  if (kind === 'mail_reply') return { from: s(p.mailbox), to: strs(p.recipients ?? p.to), cc: [], bcc: [], subject: /^re:/i.test(s(p.subject)) ? s(p.subject) : `Re: ${s(p.subject)}`, body: s(p.text), threadId: s(p.threadId) };
  if (kind === 'meeting') return { title: s(p.title), start: s(p.start), end: s(p.end), to: strs(p.guestEmails), attendees: strs(p.attendees), body: s(p.notes) };
  return null;
}

/**
 * Whether this action takes a row away, judged by the route itself and not by the word DELETE (recheck, 23 Dec 2026:
 * an archive, a cancel or a merge takes one away too). The approval page keeps such a row out of any "approve
 * everything" control: it is read, shown and approved on its own.
 */
export const removesRows = (method: string, path: string, hasCard: boolean): boolean =>
  hasCard || isDeleteRoute(method, path.split('?')[0]);

type CardRow = { field: string; now: unknown; after?: unknown };
/** The rows a removal's own card holds, and what the same write saves; null when it has none to give (an older waiting
 *  row). */
const cardRows = (removal: { rows?: CardRow[]; saves?: CardRow[] } | null | undefined) => {
  const rows = [...(removal?.rows ?? []), ...(removal?.saves ?? [])];
  return rows.length && rows.every(r => r.after !== undefined)
    ? rows.map(r => ({ field: r.field, now: r.now, after: r.after }))
    : null;
};

/** A change as rows of field / now / after (a removal: every field of the row, after "(removed)"). */
export function changeFields(method: string, before: unknown, after: unknown, removal = false): { field: string; now: unknown; after: unknown }[] | null {
  const b = before && typeof before === 'object' && !Array.isArray(before) ? before as Obj : null;
  if (removal) return Object.entries(b ?? {}).map(([field, now]) => ({ field, now, after: '(removed)' }));
  if (method === 'DELETE') return Object.entries(b ?? {}).map(([field, now]) => ({ field, now, after: '(deleted)' }));
  if (Array.isArray(after)) return null;
  return Object.entries(obj(after)).map(([field, a]) => ({ field, now: b ? (field in b ? b[field] : null) : '(new record)', after: a }));
}

/** The same rows with every amount as RM (mcpMoney.ts), like the chat's card: 12000 reads "RM 120.00 (12000 sen)". */
export const inRm = (actionId: string | null, rows: ReturnType<typeof changeFields>): ReturnType<typeof changeFields> =>
  rows?.map(r => ({ field: r.field, now: fieldWithRm(actionId ?? '', r.field, r.now), after: fieldWithRm(actionId ?? '', r.field, r.after) })) ?? null;

/** The records a bulk money action names, first, as they were when it was proposed (mcpRecords.ts). */
export const withRecords = (records: { rows: { field: string; now: string }[]; total: string } | null | undefined, rows: ReturnType<typeof changeFields>): ReturnType<typeof changeFields> =>
  records?.rows.length ? [{ field: 'Total', now: records.total, after: '(checked again at Approve)' }, ...records.rows.map(r => ({ field: r.field, now: r.now, after: '(in this action)' })), ...(rows ?? [])] : rows;

/** The rows as the page shows them: the screens' labels and words. A whole-set row and a named record are already
 *  in words. */
export const inWords = (rows: ReturnType<typeof changeFields>, asIs: (field: string) => boolean): ReturnType<typeof changeFields> =>
  rows?.map(r => (asIs(r.field) ? { field: valueWords('row', r.field), now: valueWords('row', r.now), after: valueWords('row', r.after) }
    : { field: fieldLabel(r.field), now: r.now === '(new record)' || r.now === '(not on this record)' ? r.now : valueWords(r.field, r.now), after: valueWords(r.field, r.after) })) ?? null;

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
      const p = obj(r.payload) as {
        method?: string; path?: string; body?: unknown; shown?: unknown; before?: unknown; label?: string; title?: string; also?: string[];
        removal?: { takes: string; permanent: boolean; part?: boolean; set?: true; afterwards: string; rows?: CardRow[]; saves?: CardRow[] } | null;
        secret?: { kind: string; label: string; min: number; optional?: true } | null;
        planFields?: { field: string; now: unknown; after: unknown }[]; planNote?: string;
        records?: { rows: { field: string; now: string }[]; total: string } | null;
      };
      const named = NAMED[r.kind];
      const status = r.usedAt ? (r.outcome === 'cancelled' ? 'rejected' : r.outcome === 'failed' ? 'failed' : r.outcome === 'done' ? 'approved' : 'running') : r.expiresAt <= now ? 'expired' : 'waiting';
      const message = named ? namedMessage(r.kind, r.payload) : null;
      const method = s(p.method);
      return {
        id: r.id, kind: r.kind, status, action: named ?? p.title ?? e?.summary ?? 'Unknown action', actionId: r.actionId,
        target: named || p.title ? '' : s(p.label), request: `Company: ${COMPANY}`,
        also: named ? [] : p.also ?? [],
        message, outside: message ? outsideAddresses(message.to, 'cc' in message ? message.cc : [], 'bcc' in message ? message.bcc : []) : [],
        // A removal's rows come from the card stored at the proposal, so this page says exactly what the chat said:
        // what each field becomes, including the values this action sends (the guest kept, the reason written down).
        // An older waiting row, stored before the card carried that, falls back to the fields as they were built then.
        fields: named ? null : withRecords(p.records, inWords(cardRows(p.removal) ?? inRm(r.actionId, changeFields(method, p.before, p.shown ?? p.body, !!p.removal)), () => !!p.removal?.set)),
        // The records a trial run says it changes, as they were listed in the chat; or why they could not be listed.
        records: named ? null : p.planFields ?? null,
        recordsNote: named ? null : p.planNote ?? null,
        list: !named && Array.isArray(p.body) ? (withRm(r.actionId ?? '', p.body) as unknown[]).map(x => valueWords('list', x)) : null,
        // A removal: what it takes away, and whether it can be found again afterwards (owner, 22 Dec 2026).
        removal: named ? null : p.removal ?? null,
        // Whether it takes a row away at all, by the route: an archive or a cancel does, not only a DELETE.
        removes: named ? false : removesRows(method, s(p.path), !!p.removal),
        // A password, PIN or door code the person types here; the AI never sent one. Approve needs it.
        needsSecret: named ? null : p.secret ?? null,
        // The same fields the card shows and the approval checks (mcpChange.ts approvalTextRefusal).
        unsafe: approvalTextRefusal(r.kind, r.payload) !== null,
        app: appNameFor(r.redirectUsed, r.redirectUris, r.clientId ?? ''), proposedAt: r.proposedAt, sentAt: r.sentAt, expiresAt: r.expiresAt,
        decidedAt: r.usedAt, result: r.result,
      };
    }),
  });
};
