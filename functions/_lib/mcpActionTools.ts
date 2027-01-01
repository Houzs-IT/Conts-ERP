/**
 * AI Connector tools added 26 Nov 2026 (owner): the confirm-first actions (propose_meeting, propose_email,
 * confirm_action, cancel_action), document_flow and get_pdf. Called from mcpServer.ts callTool, which logs every call in
 * mcp_calls. The pure rules (validation, the write fence, flow shaping) are in mcpActions.ts.
 *
 * Every read here goes through the same readValue as erp_get (path gate, in-process GET as the person, credential
 * stripping). The only writes are confirm_action's, through the ERP's own endpoints as the person, fenced by the
 * write catalog entry a single-use permit names (mcpCatalog.ts, mcpActions.ts, mcpInner.ts, functions/api/_middleware.ts).
 */
import { SEES_NOTHING, type Sees, redactForRole, seesFrom, serverFault } from './mcpRedact';
import { type Env, all, audit } from './db';
import { sessionState } from './auth';
import { accessFor, levelAt, refusalFor } from './access';
import { MCP_ACTION_HEADER, MCP_INNER_HEADER, grantActionPermit, mcpInnerSecret } from './mcpInner';
import { dispatchRequest } from './mcpDispatch';
import { scmEngineConfigured } from './scmEngine';
import {
  ACTIONS_OFF, NAMED_ENTRY, conflictText, outsideRecipients, proposeEmail, proposeMeeting, reservationFlow,
  statementFlow, stayMonths, unitOwner, validConfirmationId, type EmailPayload, type MeetingDirectory, type MeetingPayload,
  NOT_OPEN_TEXT, settledAnswer,
} from './mcpActions';
import { parseFetchId } from './mcpQuick';
import {
  actionsEnabled, armPending, catalogSwitches, cancelPendingAction, changeReady, consumePendingChange, createPendingChange, peekPending, consumePendingAction, settledAction, createPendingAction, finishPendingAction, mcpActionsReady,
  peekPendingKind, writeKindsReady, writeSwitches, type McpIdentity,
} from './mcpStore';
import { confirmWrite, proposeWrite, runMailReply, type WriteDeps } from './mcpWrite';
import { OUTSIDE_APPROVAL_NOTE, RELAYED_REASON, approvalReplyText, catalogEntry, fenceAdmits, payloadTextRefusal, switchRefusal } from './mcpCatalog';
import { CHANGE_TOOL_NAMES, confirmChange, runChangeTool, type ChangeDeps, type ChangeOutcome } from './mcpChange';
import { BAD_PART, filePart, partArg, safeName, type FileItem } from './mcpFileParts';
import { dryRun } from './mcpPreview';
import { TEXT_TOO_LARGE, scrubTextFile } from './mcpGetDocument';
import { engineFetch } from './systemUpgrade';

/** A tool's content: text, or a file itself (mcpFileParts.ts): an image item, or a resource with its bytes as a blob. */
export type ToolContent = { type: 'text'; text: string } | FileItem;
type ToolResult = { content: ToolContent[]; isError?: boolean };
const text = (t: string, isError = false): ToolResult => ({ content: [{ type: 'text', text: t }], ...(isError ? { isError: true } : {}) });
export type Outcome = { result: ToolResult; status: number; note: string; target: string };
const done = (body: unknown, target: string, note = ''): Outcome => ({ result: text(typeof body === 'string' ? body : JSON.stringify(body)), status: 200, note, target });
const refuse = (msg: string, status: number, target: string, note = ''): Outcome => ({ result: text(msg, true), status, note: note || msg.slice(0, 120), target });

export type ReadValue =
  | { ok: true; status: number; value: unknown; removed: string[]; target: string }
  | { ok: false; status: number; message: string; note: string; target: string };

export interface ToolCtx {
  request: Request; env: Env; waitUntil: (p: Promise<unknown>) => void; id: McpIdentity; token: string; origin: string;
  read: (path: string, q?: Record<string, unknown>) => Promise<ReadValue>;
}

export const ACTION_TOOL_NAMES = [...CHANGE_TOOL_NAMES, 'propose_meeting', 'propose_email', 'confirm_action', 'cancel_action', 'document_flow', 'get_pdf', 'propose_mail_reply', 'propose_note'];

const CONFIRM_NOTE = 'Show this summary to the person and ask them to confirm. Only call confirm_action after they explicitly say yes. It lapses in 10 minutes.';
const enc = encodeURIComponent;

/** One request through the API in-process as the person (mcpDispatch.ts). A write carries the action id the middleware
 *  needs a permit for; nothing else can make one. */
async function inner(c: ToolCtx, method: string, path: string, o: { body?: unknown; actionId?: string; env?: Env } = {}): Promise<Response> {
  const headers: Record<string, string> = {
    authorization: `Bearer ${c.token}`, [MCP_INNER_HEADER]: mcpInnerSecret(), accept: 'application/json', 'user-agent': 'Conts AI Connector',
  };
  if (o.actionId) { headers[MCP_ACTION_HEADER] = o.actionId; headers['idempotency-key'] = `mcp-${o.actionId}`; }
  if (o.body !== undefined) headers['content-type'] = 'application/json';
  // A dry run (mcpPreview.ts) passes its own env, the rolled-back transaction, and keeps no work for after the answer.
  return dispatchRequest(new Request(c.origin + path, { method, headers, body: o.body === undefined ? undefined : JSON.stringify(o.body) }), o.env ?? c.env, o.env ? () => {} : c.waitUntil);
}

/** What the person sees (mcpRedact.ts seesFrom); levels that cannot be read see nothing extra. */
export async function seesOf(c: ToolCtx): Promise<Sees> {
  const gate = gateFor(c.env, c.id.user.id);
  try {
    const [f, g] = await Promise.all([gate.level('finance'), gate.level('guests')]);
    return seesFrom(c.id.user.role, f, g);
  } catch (e) { console.error('AI Connector: levels could not be read; masking', e); return SEES_NOTHING; }
}

/** A new dated price row on a cleaning item carries the cleaner pay it kept: left off the card without the grant. */
async function withoutCleanerPay<T extends { table: string; before: Record<string, unknown> | null; after: Record<string, unknown> | null }>(c: ToolCtx, changes: T[]): Promise<T[]> {
  if (!changes.some(change => change.table === 'service_item_prices')) return changes;
  if (c.id.user.role === 'management' || (await gateFor(c.env, c.id.user.id).level('cleaningPay')) !== 'none') return changes;
  const cleaning = new Set((await all<{ id: string }>(c.env, "SELECT id FROM service_items WHERE domain = 'cleaning'")).map(item => item.id));
  return changes.map(change => {
    if (change.table !== 'service_item_prices' || !cleaning.has(String(change.after?.item_id ?? ''))) return change;
    const { internal_cost: _before, ...before } = change.before ?? {};
    const { internal_cost: _after, ...after } = change.after ?? {};
    return { ...change, before: change.before && before, after: change.after && after };
  });
}

/** Who a named action runs as, and how: the connector (its token, a single-use permit per call) or, for an action
 *  approved in the ERP, the signed-in person's own browser session (api/ai-connector/approvals). */
export interface Runner {
  env: Env; origin: string; userId: string; waitUntil: (p: Promise<unknown>) => void;
  /** One call through the ERP's own route. `entryId`: the catalog entry the connector's permit names. */
  call: (method: string, path: string, o: { body?: unknown; actionId: string; entryId: string }) => Promise<Response>;
  read: (path: string, q?: Record<string, unknown>) => Promise<{ ok: true; status: number; value: unknown } | { ok: false; status: number; message: string }>;
}

function connectorRunner(c: ToolCtx): Runner {
  return {
    env: c.env, origin: c.origin, userId: c.id.user.id, waitUntil: c.waitUntil,
    call: (method, path, o) => {
      grantActionPermit(o.actionId, { userId: c.id.user.id, entryId: o.entryId, method, path });
      return inner(c, method, path, { body: o.body, actionId: o.actionId });
    },
    read: async (path, q) => {
      const r = await c.read(path, q);
      return r.ok ? { ok: true, status: r.status, value: r.value } : { ok: false, status: r.status, message: r.message };
    },
  };
}

const errorOf = (b: unknown, status: number): string => {
  const fault = serverFault(status, b, 'AI Connector action');
  if (fault) return fault;
  const e = (b as { error?: unknown } | null)?.error;
  if (e && typeof e === 'object' && typeof (e as { message?: unknown }).message === 'string') return (e as { message: string }).message;
  if (typeof e === 'string') return e;
  return `the request failed (${status})`;
};

/** Actions are possible only with migration 0380 and the owner's switch on. Null: go ahead. */
async function actionsBlocked(c: ToolCtx, target: string): Promise<Outcome | null> {
  if (!(await mcpActionsReady(c.env))) return refuse('AI actions are not set up on this system yet (IT still has a system update to do).', 503, target, 'not set up');
  if (!(await actionsEnabled(c.env))) return refuse(ACTIONS_OFF, 403, target, 'actions off');
  return null;
}

async function proposeMeetingTool(c: ToolCtx, args: Record<string, unknown>): Promise<Outcome> {
  // Meetings writes are passed on to the hub, where what they delete cannot be checked: never offered (review of #1765).
  const book = catalogEntry('meeting_book');
  if (!book || !fenceAdmits(book)) return refuse(`Not available through the AI Connector: ${RELAYED_REASON}`, 403, 'meeting');
  const blocked = await actionsBlocked(c, 'meeting');
  if (blocked) return blocked;
  // The Meetings page's own directory, read as the person: who they can invite and the meeting rooms.
  const b = await c.read('/api/meetings/bootstrap');
  if (!b.ok) return refuse(b.status === 501 ? 'Meetings is not connected on this system yet.' : b.message, b.status, 'meeting', b.note);
  const dir = b.value as MeetingDirectory;
  if (!dir || typeof dir.me !== 'string' || !Array.isArray(dir.people) || !Array.isArray(dir.rooms)) return refuse('Meetings answered in a way this connector does not understand.', 502, 'meeting');
  const p = proposeMeeting(args, dir, Date.now());
  if (!p.ok) return refuse(`Nothing was booked. Fix this first:\n- ${p.problems.join('\n- ')}`, 400, 'meeting', 'invalid');
  return proposeNamed(c, 'meeting', p.payload, p.summary, p.target);
}

async function proposeEmailTool(c: ToolCtx, args: Record<string, unknown>): Promise<Outcome> {
  const blocked = await actionsBlocked(c, 'email');
  if (blocked) return blocked;
  if (!scmEngineConfigured(c.env)) return refuse('Mail Center is not set up on this system.', 501, 'email');
  const p = proposeEmail(args, c.id.user.email);
  if (!p.ok) return refuse(`Nothing was sent. Fix this first:\n- ${p.problems.join('\n- ')}`, 400, 'email', 'invalid');
  // The log line names the recipients and subject, never the body.
  return proposeNamed(c, 'email', p.payload, p.summary, p.target);
}

/** Stores a meeting or email proposal. The Connect rule (owner, 14 Dec 2026): with ANY recipient or guest outside the
 *  company it is high tier, never sent from the chat, only approved by the person in the ERP; internal only: confirm in
 *  the chat as before. */
async function proposeNamed(c: ToolCtx, kind: 'meeting' | 'email', payload: MeetingPayload | EmailPayload, summary0: string, target: string): Promise<Outcome> {
  const unsafe = payloadTextRefusal(payload);
  if (unsafe) return refuse(`Not proposed: ${unsafe}`, 400, kind, 'invalid');
  const outside = outsideRecipients(kind, payload);
  const sw = outside.length ? await outsideSendRefusal(c.env, kind) : null;
  if (sw) return refuse(sw, 403, kind, 'switched off');
  if (outside.length && !(await changeReady(c.env))) return refuse(`Not proposed: ${kind === 'email' ? 'an email' : 'an invitation'} to someone outside the company needs the in-app approval, which is not set up on this system yet. ${kind === 'email' ? 'Send it from Mail Center' : 'Book it on the Meetings page'} instead.`, 503, kind, 'not set up');
  const summary = outside.length ? `${summary0}\n\nOUTSIDE the company: ${outside.join(', ')}. ${OUTSIDE_APPROVAL_NOTE}` : summary0;
  const row = await createPendingAction(c.env, { tokenId: c.id.tokenId, userId: c.id.user.id, kind, payload, summary, tier: outside.length ? 'high' : undefined });
  if (outside.length) await auditNamed(c.env, c.id.user.id, c.id.user.fullName, 'ai_connector.proposed', row.id, { kind, outside, ...namedFacts(kind, payload) });
  return done({ confirmationId: row.id, summary, expiresAt: row.expiresAt, instruction: outside.length ? `${CONFIRM_NOTE} ${OUTSIDE_APPROVAL_NOTE}` : CONFIRM_NOTE }, `propose ${target}`);
}

/** The module switch a send outside the company comes under (System > AI Connector, AI write actions). */
export const OUTSIDE_SEND_MODULE = { meeting: 'meetings', email: 'growth', mail_reply: 'growth' } as const;
/** Null when a send outside the company may be proposed or approved now: "Allow AI actions", "High-risk actions" and
 *  the module's switch, as for a high-risk catalog change (independent review of 4ec5f9a7, item 7). */
export async function outsideSendRefusal(env: Env, kind: 'meeting' | 'email' | 'mail_reply'): Promise<string | null> {
  return switchRefusal({ module: OUTSIDE_SEND_MODULE[kind] }, 'high', { main: await actionsEnabled(env), ...(await catalogSwitches(env)) });
}

/** What the audit trail keeps of a named action: who it goes to and its subject, never the body. */
function namedFacts(kind: string, payload: unknown): Record<string, unknown> {
  const p = (payload && typeof payload === 'object' ? payload : {}) as Record<string, unknown>;
  if (kind === 'email') return { from: p.fromAddress, to: p.to, cc: p.cc, subject: p.subject };
  if (kind === 'meeting') return { title: p.title, start: p.start, end: p.end, guestEmails: p.guestEmails, attendees: p.attendees };
  if (kind === 'mail_reply') return { threadId: p.threadId, to: p.to, subject: p.subject, mailbox: p.mailbox };
  return {};
}
const auditNamed = (env: Env, userId: string, label: string, action: string, cid: string, after: Record<string, unknown>) =>
  audit(env, { actorId: userId, actorLabel: label, action, entityTable: 'mcp_pending_actions', entityId: cid, after: { confirmationId: cid, via: 'ai_connector', ...after }, source: 'ai_connector' })
    .catch(e => console.error('AI Connector audit failed', e));

/** An email, a meeting or a Mail Center reply the person approved in the ERP, run as the signed-in person (`r` is their
 *  own session). The switches are checked again; the outcome is audited. */
export async function runApprovedNamed(r: Runner, who: { label: string }, kind: string, id: string, payload: unknown): Promise<{ ok: boolean; status: number; message: string }> {
  if (!(await actionsEnabled(r.env))) return { ok: false, status: 403, message: `${ACTIONS_OFF} Nothing was sent.` };
  if (kind !== 'meeting' && kind !== 'email' && kind !== 'mail_reply') return { ok: false, status: 400, message: 'Unknown action.' };
  // Checked again at approval: the stored payload's text, and the switches for sending outside (item 7).
  const unsafe = payloadTextRefusal(payload);
  if (unsafe) return { ok: false, status: 400, message: `Not sent: ${unsafe}` };
  if (outsideRecipients(kind, payload).length) {
    const sw = await outsideSendRefusal(r.env, kind);
    if (sw) return { ok: false, status: 403, message: `${sw} Nothing was sent.` };
  }
  if (kind === 'mail_reply' && !(await writeSwitches(r.env)).mail_reply) return { ok: false, status: 403, message: 'Mail Center replies by the AI Connector are switched off by management. Nothing was sent.' };
  let out: { ok: boolean; message: string; status?: number };
  if (kind === 'meeting') out = await bookMeeting(r, id, payload as MeetingPayload);
  else if (kind === 'email') out = await sendEmail(r, id, payload as EmailPayload);
  else if (kind === 'mail_reply') {
    const p = (payload ?? {}) as Record<string, unknown>;
    out = await runMailReply({ read: r.read, engineReply: (aid, threadId, body) => engineReply(r, aid, threadId, body) }, id, p);
  } else out = { ok: false, status: 400, message: 'Unknown action.' };
  await auditNamed(r.env, r.userId, who.label, out.ok ? `ai_connector.${kind}` : `ai_connector.${kind}_failed`, id, { approvedInErp: true, result: out.message.slice(0, 300), ...namedFacts(kind, payload) });
  return { ok: out.ok, status: out.ok ? 200 : (out.status ?? 422), message: out.message };
}

/** Books the confirmed meeting through POST /api/meetings/meetings, exactly as the Meetings page's Book button. */
async function bookMeeting(c: Runner, actionId: string, meeting: MeetingPayload): Promise<{ ok: boolean; message: string }> {
  const res = await c.call('POST', '/api/meetings/meetings', { body: meeting, actionId, entryId: NAMED_ENTRY.meeting });
  const b = await res.json().catch(() => null) as { ids?: unknown[]; created?: number } | null;
  if (res.ok) {
    const ids = (b?.ids ?? []).map(String);
    return { ok: true, message: `Booked "${meeting.title}"${ids.length ? ` (meeting ${ids.join(', ')})` : ''}. Everyone invited was notified as usual. Open it: ${c.origin}/system/meetings` };
  }
  if (res.status === 409) {
    const dir = await c.read('/api/meetings/bootstrap');
    return { ok: false, message: `Not booked: ${conflictText(b, dir.ok ? dir.value as MeetingDirectory : null)} Propose a new time to try again.` };
  }
  return { ok: false, message: `Not booked. Meetings answered: ${errorOf(b, res.status)}` };
}

/** Sends the confirmed email through Mail Center's Compose as the person: the Mail Center sign-on (engine-session, the
 *  same one the Mail Center screen opens with), then POST /api/mail-center/compose on the engine, which applies the
 *  person's mailbox access (who may send from which mailbox) and keeps it in the mailbox's Sent history. The engine
 *  session is signed out straight after. */
async function sendEmail(c: Runner, actionId: string, mail: EmailPayload): Promise<{ ok: boolean; message: string }> {
  if (!scmEngineConfigured(c.env)) return { ok: false, message: 'Not sent: Mail Center is not set up on this system.' };
  const s = await c.call('POST', '/api/supply-chain/engine-session', { actionId, entryId: NAMED_ENTRY.engine_session });
  const sb = await s.json().catch(() => null) as { token?: string; sessionPass?: string | null } | null;
  if (!s.ok || !sb?.token) return { ok: false, message: `Not sent: Mail Center did not open for your account (${errorOf(sb, s.status)}).` };
  const api = c.env.SCM_ENGINE_API!.replace(/\/+$/, '');
  const auth: Record<string, string> = { authorization: `Bearer ${sb.token}`, ...(sb.sessionPass ? { 'x-session-pass': sb.sessionPass } : {}) };
  try {
    const res = await engineFetch(`${api}/api/mail-center/compose`, {
      method: 'POST', headers: { ...auth, 'content-type': 'application/json' }, body: JSON.stringify(mail), signal: AbortSignal.timeout(25_000),
    });
    const b = await res.json().catch(() => null) as { ok?: boolean; queued?: boolean; threadId?: string; error?: unknown } | null;
    // The first send failed but Mail Center queued it; its 5-minute retry sends it (engine services/email.ts).
    if (res.ok && b?.ok && b.queued) return { ok: true, message: `Queued from ${mail.fromAddress} to ${mail.to.join(', ')}: "${mail.subject}". The first try did not go through; Mail Center retries it every 5 minutes and the thread shows whether it was delivered.` };
    if (res.ok && b?.ok) return { ok: true, message: `Sent from ${mail.fromAddress} to ${mail.to.join(', ')}${mail.cc.length ? ` (cc ${mail.cc.join(', ')})` : ''}: "${mail.subject}". It is in the mailbox's Sent history in Mail Center.` };
    return { ok: false, message: `Not sent. Mail Center answered: ${typeof b?.error === 'string' ? b.error : `the request failed (${res.status})`}` };
  } catch {
    return { ok: false, message: 'Mail Center could not be reached, so it is not known whether the email went. Check the mailbox\'s Sent history in Mail Center before trying again.' };
  } finally {
    c.waitUntil(engineFetch(`${api}/api/auth/logout`, { method: 'POST', headers: auth, signal: AbortSignal.timeout(10_000) }).catch(() => undefined));
  }
}

/* ---------- round 4b write actions (mcpWrite.ts) ---------- */

/** The session middleware's own module gate (access.ts accessFor + refusalFor) for one person, any method + path:
 *  what a request of theirs would be refused with before its handler runs; and one area's level (levelAt), for the
 *  handlers that check an area themselves (Mail Center: GET /api/supply-chain/mail-waiting checks levels.mail). Built
 *  once per tool call; the person's role, side, department and position are read as the middleware reads them. */
export function gateFor(env: Env, userId: string): ((method: string, path: string) => Promise<boolean>) & { level: (area: string) => Promise<string> } {
  let actor: Promise<Parameters<typeof accessFor>[1] | null> | null = null;
  const who = () => (actor ??= sessionState(env, userId).then(s => (s.user?.active ? { userId, role: s.user.role, side: s.user.side, departmentId: s.user.departmentId, positionId: s.user.positionId, kind: s.user.kind } : null)));
  const can = async (method: string, path: string) => {
    const a = await who();
    if (!a) return false;
    return refusalFor(await accessFor(env, a, path, method), method) === null;
  };
  return Object.assign(can, { level: async (area: string) => { const a = await who(); return a ? levelAt(env, a, area) : 'none'; } });
}

/** Mail Center's own Reply as the person: the Mail Center sign-on (engine-session, single-use permit, the same one
 *  propose_email's confirmation uses), then engine POST /api/mail-center/threads/:id/reply (the engine checks the
 *  person's mailbox scope and the reply guard), then sign out. Never `force`. */
async function engineReply(c: Runner, actionId: string, threadId: string, body: Record<string, unknown>): Promise<{ status: number; body: unknown }> {
  if (!scmEngineConfigured(c.env)) return { status: 501, body: { error: 'Mail Center is not set up on this system.' } };
  const s = await c.call('POST', '/api/supply-chain/engine-session', { actionId, entryId: NAMED_ENTRY.engine_session });
  const sb = await s.json().catch(() => null) as { token?: string; sessionPass?: string | null } | null;
  if (!s.ok || !sb?.token) return { status: s.status === 200 ? 502 : s.status, body: { error: `Mail Center did not open for your account (${errorOf(sb, s.status)})` } };
  const api = c.env.SCM_ENGINE_API!.replace(/\/+$/, '');
  const auth: Record<string, string> = { authorization: `Bearer ${sb.token}`, ...(sb.sessionPass ? { 'x-session-pass': sb.sessionPass } : {}) };
  try {
    const res = await engineFetch(`${api}/api/mail-center/threads/${enc(threadId)}/reply`, {
      method: 'POST', headers: { ...auth, 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(25_000),
    });
    return { status: res.status, body: await res.json().catch(() => null) };
  } catch {
    return { status: 504, body: { error: 'Mail Center could not be reached, so it is not known whether the reply went. Check the email thread in Mail Center before trying again' } };
  } finally {
    c.waitUntil(engineFetch(`${api}/api/auth/logout`, { method: 'POST', headers: auth, signal: AbortSignal.timeout(10_000) }).catch(() => undefined));
  }
}

/** The real I/O behind mcpWrite.ts: reads as the person, the ERP's own gate, the store, the ONE permitted write. */
export function writeDeps(c: ToolCtx): WriteDeps {
  const uid = c.id.user.id;
  const gate = gateFor(c.env, uid);
  return {
    userName: c.id.user.fullName,
    outsideSendRefusal: kind => outsideSendRefusal(c.env, kind),
    origin: c.origin,
    read: async (path, q) => {
      const r = await c.read(path, q);
      return r.ok ? { ok: true, status: r.status, value: r.value } : { ok: false, status: r.status, message: r.message };
    },
    canWrite: gate,
    ready: async () => (await mcpActionsReady(c.env)) && (await writeKindsReady(c.env)),
    mainOn: () => actionsEnabled(c.env),
    switches: () => writeSwitches(c.env),
    createPending: (kind, payload, summary, tier) => createPendingAction(c.env, { tokenId: c.id.tokenId, userId: uid, kind, payload, summary, tier }),
    approvalReady: () => changeReady(c.env),
    pendingTier: async id => {
      if (!(await changeReady(c.env))) return { tier: null, armed: false };
      const p = await peekPending(c.env, id, c.id.tokenId, uid);
      return p ? { tier: p.tier, armed: p.armed } : null;
    },
    arm: id => armPending(c.env, id, c.id.tokenId, uid),
    peekPending: id => peekPendingKind(c.env, id, c.id.tokenId, uid),
    consumePending: id => consumePendingAction(c.env, id, c.id.tokenId, uid),
    finishPending: (id, outcome, result) => finishPendingAction(c.env, id, outcome, result),
    write: async (actionId, req) => {
      grantActionPermit(actionId, { userId: uid, entryId: NAMED_ENTRY[req.fence], method: req.method, path: req.path, fence: req.fence });
      const res = await inner(c, req.method, req.path, { body: req.body, actionId });
      return { status: res.status, body: await res.json().catch(() => null) };
    },
    engineReply: (actionId, threadId, body) => engineReply(connectorRunner(c), actionId, threadId, body),
    audit: (action, entityTable, entityId, after) => audit(c.env, { actorId: uid, actorLabel: c.id.user.fullName, action, entityTable, entityId, after, source: 'ai_connector' }),
    now: () => Date.now(),
  };
}

/** The real I/O behind mcpChange.ts: the same gate, store and one permitted write as writeDeps, for any catalog entry. */
export function changeDeps(c: ToolCtx): ChangeDeps {
  const uid = c.id.user.id;
  const gate = gateFor(c.env, uid);
  return {
    ready: async () => (await mcpActionsReady(c.env)) && (await changeReady(c.env)),
    switches: async () => ({ main: await actionsEnabled(c.env), ...(await catalogSwitches(c.env)) }),
    can: (method, path) => gate(method, path),
    read: async (path, q) => {
      const r = await c.read(path, q);
      return r.ok ? { ok: true, status: r.status, value: r.value } : { ok: false, status: r.status, message: r.message };
    },
    // Unmasked, only for the high-risk stale check's hash (mcpChange.ts recordHash): never returned to the AI app.
    readRaw: async (path, q) => {
      const qs = q && Object.keys(q).length ? `?${new URLSearchParams(q)}` : '';
      const res = await inner(c, 'GET', path + qs);
      const v = await res.json().catch(() => null);
      return res.ok ? { ok: true, status: res.status, value: v } : { ok: false, status: res.status, message: `HTTP ${res.status}` };
    },
    createPending: p => createPendingChange(c.env, { tokenId: c.id.tokenId, userId: uid, ...p }),
    peekPending: id => peekPending(c.env, id, c.id.tokenId, uid),
    arm: id => armPending(c.env, id, c.id.tokenId, uid),
    consumePending: id => consumePendingChange(c.env, id, c.id.tokenId, uid),
    finishPending: (id, outcome, result) => finishPendingAction(c.env, id, outcome, result),
    write: async (actionId, req) => {
      grantActionPermit(actionId, { userId: uid, entryId: req.entryId, method: req.method, path: req.path });
      const res = await inner(c, req.method, req.path, { body: req.body, actionId });
      return { status: res.status, body: await res.json().catch(() => null) };
    },
    audit: row => audit(c.env, { actorId: uid, actorLabel: c.id.user.fullName, ...row, source: 'ai_connector' }),
    origin: c.origin,
    // The same permit and in-process call as the write, in a transaction that is rolled back. The rows are masked for
    // the person's role as every read is; the key is of the rows as they are.
    preview: async (req, commitKey) => {
      const r = await dryRun(c.env, env => {
        const actionId = `preview-${crypto.randomUUID()}`;
        grantActionPermit(actionId, { userId: uid, entryId: req.entryId, method: req.method, path: req.path });
        return inner(c, req.method, req.path, { body: req.body, actionId, env });
      }, commitKey);
      if (!r.ok) return r;
      const changes = await withoutCleanerPay(c, r.changes);
      return { ...r, changes: redactForRole(changes, await seesOf(c), req.path).value as typeof r.changes };
    },
  };
}

const changeOutcome = (o: ChangeOutcome): Outcome => (o.ok ? done(o.body ?? {}, o.target) : refuse(o.message ?? 'Not done.', o.status, o.target, o.status === 403 ? 'action off' : o.status === 429 ? 'rate limited' : ''));

async function proposeWriteTool(c: ToolCtx, name: 'propose_mail_reply' | 'propose_note', args: Record<string, unknown>): Promise<Outcome> {
  if (!(await mcpActionsReady(c.env))) return refuse('AI actions are not set up on this system yet (IT still has a system update to do).', 503, name, 'not set up');
  const o = await proposeWrite(writeDeps(c), name, args);
  return o.ok ? done(o.body, o.target) : refuse(o.message, o.status, o.target);
}

async function confirmTool(c: ToolCtx, args: Record<string, unknown>): Promise<Outcome> {
  const cid = String(args.confirmationId ?? '').trim();
  const target = `confirm ${cid.slice(0, 40)}`;
  if (!validConfirmationId(cid)) return refuse('Give the confirmationId a propose_ tool returned.', 400, target, 'invalid');
  // Used before by this same person on this same connection: the stored outcome, never a second run.
  if (await mcpActionsReady(c.env)) {
    const past = await settledAction(c.env, cid, c.id.tokenId, c.id.user.id);
    if (past) {
      const a = settledAnswer(past);
      return a.ok ? done({ done: true, alreadyConfirmed: true, message: a.message }, target) : refuse(a.message, 409, target, 'confirmed before');
    }
  }
  // A catalog change (mcpChange.ts): its switches, tier and fence; a high-risk one only goes for approval in the ERP. Null: a named action.
  if (await mcpActionsReady(c.env)) {
    const ch = await confirmChange(changeDeps(c), cid);
    if (ch) return changeOutcome(ch);
  }
  // A write action (round 4b): its own path, switches and fence (mcpWrite.ts). Null: a meeting or an email.
  if (await mcpActionsReady(c.env)) {
    const w = await confirmWrite(writeDeps(c), cid);
    if (w) return w.ok ? done(w.body ?? { done: true, message: w.message }, w.target) : refuse(w.message, w.status, w.target, w.status === 403 ? 'action off' : 'action failed');
  }
  const blocked = await actionsBlocked(c, target);
  if (blocked) return blocked;
  // A meeting or email going outside the company: only sent for the person's approval in the ERP, never done here.
  if (await changeReady(c.env)) {
    const peek = await peekPending(c.env, cid, c.id.tokenId, c.id.user.id);
    if (peek && (peek.kind === 'meeting' || peek.kind === 'email') && peek.tier === 'high') {
      if (peek.armed) return refuse('This already waits for approval in the ERP. Nothing more can be done from the chat: the person approves or rejects it on System > AI Connector, "AI actions waiting for your approval".', 409, target, 'awaiting approval');
      const expiresAt = await armPending(c.env, cid, c.id.tokenId, c.id.user.id);
      if (!expiresAt) return refuse(NOT_OPEN_TEXT, 404, target, 'not open');
      await auditNamed(c.env, c.id.user.id, c.id.user.fullName, 'ai_connector.sent_for_approval', cid, { kind: peek.kind, expiresAt, ...namedFacts(peek.kind, peek.payload) });
      const message = approvalReplyText(c.origin, expiresAt, 'it goes outside the company');
      return done({ done: false, awaitingApproval: true, expiresAt, message }, `sent for approval ${target}`);
    }
  }
  const row = await consumePendingAction(c.env, cid, c.id.tokenId, c.id.user.id);
  if (!row) return refuse(NOT_OPEN_TEXT, 404, target, 'not open');
  const first = row.summary.split('\n')[0].slice(0, 120);
  const t = `confirm ${row.kind}: ${row.kind === 'email' ? targetOfEmail(row.payload as EmailPayload) : first}`;
  let r: { ok: boolean; message: string };
  try {
    r = row.kind === 'meeting' ? await bookMeeting(connectorRunner(c), row.id, row.payload as MeetingPayload)
      : row.kind === 'email' ? await sendEmail(connectorRunner(c), row.id, row.payload as EmailPayload)
        : { ok: false, message: 'Unknown action.' };
  } catch (e) {
    console.error('AI Connector action failed', row.kind, e);
    r = { ok: false, message: 'Something went wrong on the ERP side; it is not known whether it was done. Check in the ERP before trying again.' };
  }
  await finishPendingAction(c.env, row.id, r.ok ? 'done' : 'failed', r.message);
  return r.ok ? done({ done: true, message: r.message }, t) : refuse(r.message, 422, t, 'action failed');
}

const targetOfEmail = (p: EmailPayload) => `to ${p.to?.[0] ?? '?'}${(p.to?.length ?? 0) + (p.cc?.length ?? 0) > 1 ? ` +${p.to.length + p.cc.length - 1}` : ''}, "${String(p.subject ?? '').slice(0, 60)}"`;

async function cancelTool(c: ToolCtx, args: Record<string, unknown>): Promise<Outcome> {
  const cid = String(args.confirmationId ?? '').trim();
  const target = `cancel ${cid.slice(0, 40)}`;
  if (!validConfirmationId(cid)) return refuse('Give the confirmationId to cancel.', 400, target, 'invalid');
  if (!(await mcpActionsReady(c.env))) return refuse('AI actions are not set up on this system yet.', 503, target);
  const ok = await cancelPendingAction(c.env, cid, c.id.tokenId, c.id.user.id);
  return ok ? done({ cancelled: true, message: 'Cancelled. Nothing was done.' }, target) : refuse('That confirmation is not open (already used, cancelled or another connection\'s). Nothing was done.', 404, target, 'not open');
}

/* ---------- document flow ---------- */

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {});
const rows = (v: unknown): Record<string, unknown>[] => {
  const a = Array.isArray(v) ? v : Array.isArray(obj(v).data) ? obj(v).data as unknown[] : [];
  return a.filter(x => x && typeof x === 'object') as Record<string, unknown>[];
};

async function flowOfReservation(c: ToolCtx, rid: string): Promise<Outcome> {
  const target = `flow reservation:${rid}`;
  const r = await c.read(`/api/reservations/${enc(rid)}`);
  if (!r.ok) return refuse(r.status === 404 ? 'That reservation was not found, or your account cannot see it.' : r.message, r.status, target, r.note);
  const res = obj(r.value);
  const refused: string[] = [];
  const [pay, unit] = await Promise.all([
    c.read(`/api/reservations/${enc(rid)}/payments`),
    res.unitId ? c.read('/api/units/detail', { unitId: String(res.unitId) }) : Promise.resolve(null),
  ]);
  if (!pay.ok) refused.push(pay.status === 403 ? 'Payments, invoices and receipts are not available to your role.' : `Payments could not be read: ${pay.message}`);
  if (unit && !unit.ok) refused.push(`The unit and its owner are not available: ${unit.message}`);
  const owner = unit?.ok ? unitOwner(unit.value) : {};
  const ownerName = String(owner.name ?? '');
  const statements: { period: string; body: unknown | null }[] = [];
  if (owner.id) {
    const months = stayMonths(String(res.checkIn ?? ''), String(res.checkOut ?? ''));
    const got = await Promise.all(months.map(m => c.read('/api/statements', { period: m, q: ownerName, pageSize: 50 })));
    got.forEach((g, i) => statements.push({ period: months[i], body: g.ok ? g.value : null }));
    const no = got.find(g => !g.ok);
    if (no && !no.ok) refused.push(no.status === 403 ? 'Owner statements are not available to your role.' : `Owner statements could not be read: ${no.message}`);
  }
  const flow = reservationFlow({ origin: c.origin, reservation: res, payments: pay.ok ? pay.value : null, unit: unit?.ok ? unit.value : null, statements, refused });
  return done({ ...flow, moneyIn: 'RM' }, target);
}

async function documentFlowTool(c: ToolCtx, args: Record<string, unknown>): Promise<Outcome> {
  const q = String(args.number_or_id ?? args.id ?? args.number ?? '').trim().slice(0, 100);
  if (!q) return refuse('Give a reservation reference, a guest invoice or receipt number, or an id from search.', 400, 'flow', 'invalid');
  const f = parseFetchId(q);
  if (f?.kind === 'reservation') return flowOfReservation(c, f.rowId);
  if (f?.kind === 'statement') {
    const r = await c.read(`/api/statements/${enc(f.rowId)}/report`);
    if (!r.ok) return refuse(r.message, r.status, `flow ${q}`, r.note);
    return done({ ...statementFlow(c.origin, f.rowId, r.value), moneyIn: 'RM' }, `flow ${q}`);
  }
  if (f) return refuse(`document_flow follows reservations, guest invoices and receipts, and owner statements. A ${f.kind.replace(/_/g, ' ')} has no chain here; open it with fetch or the link search gave. Supply chain documents (sales orders, purchasing, delivery) show their linked documents on their own screen in Supply chain.`, 400, `flow ${q}`, 'no chain');

  // A guest invoice or receipt number (finance only), else a reservation found by search.
  const docs = await c.read('/api/guest-documents', { q, pageSize: 5 });
  const doc = docs.ok ? rows(docs.value).find(d => String(d.docNo ?? '').toLowerCase() === q.toLowerCase()) : undefined;
  if (doc?.reservationId) return flowOfReservation(c, String(doc.reservationId));
  const s = await c.read('/api/search', { q });
  if (!s.ok) return refuse(s.message, s.status, `flow ${q}`, s.note);
  const hits = rows(s.value).filter(h => h.kind === 'reservation');
  const exact = hits.filter(h => [h.ref, h.label].some(v => String(v ?? '').toLowerCase() === q.toLowerCase()));
  const pick = exact.length === 1 ? exact[0] : hits.length === 1 ? hits[0] : null;
  if (pick) return flowOfReservation(c, String(pick.id));
  if (hits.length > 1) return done({ found: 'several', message: 'Several reservations match. Call document_flow again with one of these ids.', choices: hits.slice(0, 10).map(h => ({ id: `reservation:${String(h.id)}`, title: [h.label, h.sub, h.ref].filter(Boolean).join(' · ') })) }, `flow ${q}`, 'several');
  return refuse('No reservation, guest invoice or receipt matches that. Try search first, then pass the id it gives (e.g. "reservation:abc123" or "statement:xyz").', 404, `flow ${q}`, 'not found');
}

/* ---------- PDFs ---------- */

/** The company logo for the statement letterhead, as PNG bytes (the generator draws PNG only), or null. */
async function logoPng(origin: string, src: string): Promise<Uint8Array | null> {
  try {
    let bytes: Uint8Array;
    const data = /^data:image\/png;base64,(.+)$/i.exec(src);
    if (data) bytes = Uint8Array.from(atob(data[1]), ch => ch.charCodeAt(0));
    else if (/^https:\/\//i.test(src) || src.startsWith('/')) {
      const r = await fetch(src.startsWith('/') ? origin + src : src, { signal: AbortSignal.timeout(4000) });
      if (!r.ok) return null;
      bytes = new Uint8Array(await r.arrayBuffer());
    } else return null;
    return bytes.length > 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 ? bytes : null;
  } catch { return null; }
}

/** Malaysian numbers as dialled at home, others international (OwnerIncomeReportPage printedPhone). */
async function printedPhoneFn(): Promise<(raw: string | null) => string> {
  const { parsePhone } = await import('../../src/lib/phone');
  return (raw) => {
    const p = parsePhone(raw);
    if (!p?.possible) return (raw ?? '').trim();
    return p.callingCode === '60' ? `0${p.national}` : p.international;
  };
}

export type RenderedStatement =
  | { ok: true; bytes: Uint8Array; fileName: string; mimeType: string }
  | { ok: false; status: number; message: string; note: string };

/** A print page read in-process as the person: its bytes as an HTML file, or why not. */
async function printPage(c: ToolCtx, path: string, fileName: string, what: string): Promise<RenderedStatement> {
  const res = await inner(c, 'GET', path);
  if (res.status === 401 || res.status === 403) return { ok: false, status: res.status, message: `Not available to your role: your account cannot open this ${what}.`, note: 'no access' };
  if (res.status !== 200) return { ok: false, status: res.status, message: res.status === 404 ? `That ${what} was not found.` : `The ERP answered ${res.status}.`, note: `print ${res.status}` };
  const pdf = (res.headers.get('content-type') ?? '').startsWith('application/pdf');
  const raw = new Uint8Array(await res.arrayBuffer());
  // A print-ready HTML page is text: scrubbed like get_file's text files (security review, 14 Dec 2026).
  const bytes = pdf ? raw : scrubTextFile(raw, 'text/html', 'page.html');
  if (!bytes) return { ok: false, status: 413, message: TEXT_TOO_LARGE, note: 'text too large' };
  return { ok: true, bytes, fileName: `${safeName(fileName)}.${pdf ? 'pdf' : 'html'}`, mimeType: pdf ? 'application/pdf' : 'text/html' };
}

/** An owner statement as the Owners page's PDF, made on the server after the person's own read of its report
 *  (get_pdf, get_document). A statement from before Property OS has no report to draw: its print-ready HTML instead. */
export async function renderStatementPdf(c: ToolCtx, rid: string): Promise<RenderedStatement> {
  // Security review (14 Dec 2026): a statement is all owner amounts, so the file goes only to someone who sees them on
  // the ERP's screens (mcpRedact.ts seesFrom: management or Finance at View); a masked PDF would be no statement.
  const finance = await gateFor(c.env, c.id.user.id).level('finance').catch(() => 'none');
  if (!seesFrom(c.id.user.role, finance, 'none').money) return { ok: false, status: 403, message: 'Owner statement amounts are not shown to your role, so the statement file is not either. Ask Finance or management.', note: 'no money access' };
  // Read as the person first: the report endpoint's own checks decide, as for the Download button.
  const r = await c.read(`/api/statements/${enc(rid)}/report`);
  if (!r.ok) return { ok: false, status: r.status, message: r.message, note: r.note };
  const report = obj(r.value).data as { units?: unknown[]; owner?: { name?: string }; period?: string; settings?: { company?: { logo?: string } } } | undefined;
  if (!report || !Array.isArray(report.units)) return { ok: false, status: 502, message: 'That statement could not be read.', note: 'unreadable' };
  const name = `Owner statement ${report.owner?.name ?? ''} ${report.period ?? ''}`;
  if (!report.units.length) return printPage(c, `/api/statements/${enc(rid)}/pdf`, name, 'statement');
  const { statementPdf } = await import('../../src/lib/statementPdf');
  const bytes = await statementPdf(report as never, { logo: await logoPng(c.origin, String(report.settings?.company?.logo ?? '')), phone: await printedPhoneFn() });
  return { ok: true, bytes, fileName: `${safeName(name)}.pdf`, mimeType: 'application/pdf' };
}

const PRINT_NOTE = 'A print-ready HTML file (this document has no server PDF): open it and Print / Save as PDF.';

async function getPdfTool(c: ToolCtx, args: Record<string, unknown>): Promise<Outcome> {
  const type = String(args.type ?? '').trim().toLowerCase().replace(/[\s-]+/g, '_');
  const raw = String(args.id ?? '').trim();
  const rid = parseFetchId(raw)?.rowId ?? raw;
  const target = `pdf ${type}:${rid.slice(0, 80)}`;
  if (!/^(?!\.+$)[A-Za-z0-9._-]{1,100}$/.test(rid)) return refuse('Give the document id (from document_flow or search).', 400, target, 'invalid');
  const part = partArg(args.part);
  if (part === null) return refuse(BAD_PART, 400, target, 'bad part');

  let got: RenderedStatement;
  let kind: string;
  if (type === 'statement' || type === 'owner_statement') {
    got = await renderStatementPdf(c, rid);
    kind = 'statement';
  } else if (type === 'guest_document' || type === 'invoice' || type === 'receipt') {
    // The issued guest invoice or receipt as a real PDF, drawn from the same frozen snapshot as the print page the
    // guest gets (guestDocumentPdfFile.ts), read as the person.
    got = await printPage(c, `/api/guest-documents/${enc(rid)}/pdf?format=pdf&for=connector`, `Guest document ${rid}`, 'invoice or receipt');
    if (!got.ok && (got.status === 401 || got.status === 403)) got = { ...got, message: 'Not available to your role: guest invoices and receipts are for people with Finance access.' };
    kind = 'guest-document';
  } else {
    return refuse('get_pdf makes "statement" (owner statement) and "guest_document" (a guest invoice or official receipt), each a real PDF file. Other documents: open them in the ERP and use its Print / Download button.', 400, target, 'unknown type');
  }
  if (!got.ok) return refuse(got.message, got.status, target, got.note);
  const fp = await filePart({
    bytes: got.bytes, fileName: got.fileName, mimeType: got.mimeType, uriKind: kind, uriId: rid, part,
    callFor: k => `get_pdf {type: "${type}", id: ${JSON.stringify(raw)}, part: ${k}}`,
  });
  if (!fp.ok) return refuse(fp.message, fp.status, target, 'file part');
  const how = got.mimeType !== 'application/pdf' ? PRINT_NOTE : kind === 'statement' ? 'The PDF itself, the same one the Owners page draws.' : 'The PDF itself: the issued document, as the guest gets it.';
  return { result: { content: [{ type: 'text', text: JSON.stringify({ ...fp.meta, how }) }, fp.item] }, status: 200, note: fp.note, target };
}

/** One of the tools above, or null when `name` is not one of them. */
export async function runActionTool(name: string, args: Record<string, unknown>, c: ToolCtx): Promise<Outcome | null> {
  switch (name) {
    case 'propose_meeting': return proposeMeetingTool(c, args);
    case 'propose_email': return proposeEmailTool(c, args);
    case 'confirm_action': return confirmTool(c, args);
    case 'cancel_action': return cancelTool(c, args);
    case 'document_flow': return documentFlowTool(c, args);
    case 'get_pdf': return getPdfTool(c, args);
    case 'propose_mail_reply': case 'propose_note': return proposeWriteTool(c, name, args);
    default: {
      if (!CHANGE_TOOL_NAMES.includes(name)) return null;
      const o = await runChangeTool(changeDeps(c), name, args);
      return o ? changeOutcome(o) : null;
    }
  }
}

const ACT = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true };
const RO = { readOnlyHint: true, openWorldHint: false };
const CONFIRM_DESC = 'It does NOT book or send anything: it checks everything and returns a summary and a confirmationId. Show this summary to the person and ask them to confirm. Only call confirm_action after they explicitly say yes.';

export const ACTION_TOOLS = [
  {
    name: 'propose_meeting', title: 'Propose a meeting (needs confirmation)',
    description: `Prepare a meeting in the person's name in Meetings (shared by every company). ${CONFIRM_DESC}`,
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string' },
        start: { type: 'string', description: 'Date and time, e.g. "2026-11-27 14:00" (Malaysia time) or ISO with an offset.' },
        end: { type: 'string', description: 'Optional; default one hour after start.' },
        attendees: { type: 'array', items: { type: 'string' }, description: 'Staff names or emails from the Meetings directory; any other email is invited as an outside guest.' },
        // vocab-ok: meeting room
        room: { type: 'string', description: 'Optional meeting room name.' },
        notes: { type: 'string' },
      },
      required: ['title', 'start'], additionalProperties: false,
    },
    annotations: ACT,
  },
  {
    name: 'propose_email', title: 'Propose an email (needs confirmation)',
    description: `Prepare an email from a Mail Center mailbox the person may send from. ${CONFIRM_DESC} Once sent it leaves the company and cannot be called back.`,
    inputSchema: {
      type: 'object',
      properties: {
        to: { type: 'array', items: { type: 'string' } },
        cc: { type: 'array', items: { type: 'string' } },
        subject: { type: 'string' },
        body: { type: 'string', description: 'Plain text.' },
        from_mailbox: { type: 'string', description: 'The Mail Center mailbox address to send from. Default: the person\'s own email.' },
      },
      required: ['to', 'subject', 'body'], additionalProperties: false,
    },
    annotations: ACT,
  },
  {
    name: 'confirm_action', title: 'Do a confirmed action',
    description: 'Do what a propose_ tool prepared (book the meeting, send the email or the Mail Center reply, add the note, make the change). ONLY call this after the person has seen the summary and explicitly said yes in this conversation. Works once; lapses 10 minutes after the proposal. A high-risk change is never done from the chat: confirm_action only sends it to the person for approval in the ERP (System > AI Connector, "AI actions waiting for your approval"), where they click Approve within 24 hours.',
    inputSchema: {
      type: 'object',
      properties: { confirmationId: { type: 'string' } },
      required: ['confirmationId'], additionalProperties: false,
    },
    // It may delete, cancel, move money or send outside the company (whatever was confirmed).
    annotations: { ...ACT, destructiveHint: true },
  },
  {
    name: 'cancel_action', title: 'Cancel a proposed action',
    description: 'Drop a proposal the person does not want. Nothing is done.',
    inputSchema: { type: 'object', properties: { confirmationId: { type: 'string' } }, required: ['confirmationId'], additionalProperties: false },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: 'document_flow', title: 'Document flow',
    description: 'The chain of documents around a reservation: the reservation, its guest invoice and official receipts, the payments recorded, the unit\'s owner and the owner statement(s) for the months of the stay; or an owner statement with its units. Give a reservation reference, an invoice or receipt number, or an id from search ("reservation:..." / "statement:..."). Each link has type, number, status, date, amount (RM) and its ERP link.',
    inputSchema: { type: 'object', properties: { number_or_id: { type: 'string' } }, required: ['number_or_id'], additionalProperties: false },
    annotations: RO,
  },
  {
    name: 'get_pdf', title: 'Get a PDF',
    description: 'A document as a file, returned IN the reply (the file itself, no link): type "statement" (owner statement: the same PDF the Owners page makes) or "guest_document" (guest invoice or official receipt: the issued document as a PDF). A file over 10 MB comes in parts: call again with part = 2..N (a PDF is split by pages, each part opens on its own). Only documents the person may open.',
    inputSchema: {
      type: 'object',
      properties: {
        type: { type: 'string', enum: ['statement', 'guest_document'] },
        id: { type: 'string', description: 'The statement or document id (from document_flow or search).' },
        part: { type: 'number', description: 'For a file over 10 MB: which part, 1..N (default 1). The reply says how many parts there are.' },
      },
      required: ['type', 'id'], additionalProperties: false,
    },
    annotations: RO,
  },
];
