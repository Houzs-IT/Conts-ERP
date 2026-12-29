/**
 * AI Connector actions and document flow (owner, 26 Nov 2026): the pure rules, unit-tested in
 * src/lib/mcpActions.test.mjs. The tools themselves are in mcpServer.ts.
 *
 * ACTIONS, "confirm first, then do" (先确认再做). The connector may book a meeting and send an email for the signed-in
 * person; never orders, money, stock, approvals or deletes. Two steps:
 *   1. propose_meeting / propose_email check everything here (and against the Meetings directory, read as the person),
 *      store the exact payload in mcp_pending_actions for 10 minutes and answer a plain summary + confirmationId;
 *   2. confirm_action, after the person said yes in the chat, claims the row once (UPDATE ... WHERE used_at IS NULL AND
 *      expires_at > now RETURNING) and sends the payload through the ERP's OWN endpoint, in-process, as the person.
 *
 * THE WRITE FENCE. A connector token is read-only in the session middleware (functions/api/_middleware.ts). A non-GET
 * passes only when ALL of these hold (connectorDecision below): this isolate's inner secret is on the request, a second
 * header names the action being confirmed, and confirm_action granted a permit for that action in this same request,
 * just after it claimed the row: one person, one write catalog entry (mcpCatalog.ts), the exact address, and the
 * entry's body keys (a named action's narrower BODY_FENCE where it has one). The permit is single use and lives 60
 * seconds (mcpInner.ts). Anything else stays 403.
 */
import { COMPANY_DOMAINS, bodyAllowed, catalogEntry, deletesRowsUnallowed, entryMatches, fenceAdmits, isDeleteAction, isDeleteRoute, isOutside, outsideAddresses, queryAllowed } from './mcpCatalog';
import { dayInMalaysia } from './format';
import { mustNeverOpen } from './mcpOpenActions';

export const ACTION_KINDS = ['meeting', 'email', 'mail_reply', 'reservation_note', 'cleaning_note', 'change'] as const;
export type ActionKind = typeof ACTION_KINDS[number];
/** A proposal lapses after 10 minutes. */
export const ACTION_TTL_MS = 10 * 60_000;
/** The owner's switch on the AI Connector page, in the settings table. Off unless set to '1'. */
export const ACTIONS_SETTING_KEY = 'mcp.actionsEnabled';
export const ACTIONS_OFF = 'AI actions are switched off by your admin. Management can turn on "Allow AI actions" on System > AI Connector.';

const norm = (p: string) => String(p ?? '').split('?')[0].replace(/\/+$/, '');

/** The write catalog entry each named action writes through (mcpCatalogData.ts). */
export const NAMED_ENTRY = {
  meeting: 'meeting_book',
  engine_session: 'supply_chain_engine_session',
  reservation_note: 'reservation_details',
  cleaning_note: 'cleaning_job_update',
} as const;

/** The keys a named action's JSON body may carry, narrower than its catalog entry: exactly what the ERP screen sends
 *  for that action, each a string. mail_reply is the engine reply (checked in mcpWrite.ts before it is sent; it never
 *  passes the session middleware). */
export const BODY_FENCE: Record<string, readonly string[]> = {
  reservation_note: ['staffNotes'],
  cleaning_note: ['instructions'],
  mail_reply: ['text', 'afterMessageId', 'to', 'strictAfter'],
};

/** Whether a fenced write's body carries only its allowed keys (at least one, strings only). No fence: any body. */
export function actionBodyAllowed(fence: string | undefined, body: unknown): boolean {
  if (!fence) return true;
  const keys = BODY_FENCE[fence];
  if (!keys || !body || typeof body !== 'object' || Array.isArray(body)) return false;
  const b = body as Record<string, unknown>;
  const ks = Object.keys(b);
  // Strings only, but for the engine's strictAfter flag, which may only be `true` (never false: it cannot be switched off).
  return ks.length > 0 && ks.every(k => keys.includes(k) && (k === 'strictAfter' ? b[k] === true : typeof b[k] === 'string'));
}

/** What confirm_action granted for one action: who, the catalog entry, the one address (path and query) it may call,
 *  and a named action's narrower body fence. */
export interface ActionPermit { userId: string; entryId: string; method: string; path: string; exp: number; fence?: string }

/** A body that was sent but is not JSON: never admitted. */
export const UNREADABLE_BODY = Symbol('unreadable body');

/**
 * The session middleware's decision for a request carrying a connector token (functions/api/_middleware.ts
 * connectorRequest). `permit` is what takeActionPermit returned for the action header (null when there was none), and
 * `userId` the token's person (null before it was resolved). `path` may carry its query; `body` is the write's parsed
 * JSON body (undefined: none sent).
 *   'refuse'  403: no inner secret, or a write that is not the confirmed catalog action of this person;
 *   'read'    a GET / HEAD from the connector's own tool runner;
 *   'write'   the one write confirm_action is performing right now.
 */
export function connectorDecision(x: { method: string; path: string; innerOk: boolean; actionId: string; permit: ActionPermit | null; userId: string | null; now: number; body?: unknown }): 'refuse' | 'read' | 'write' {
  if (!x.innerOk) return 'refuse';
  const method = x.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD') return 'read';
  if (!x.actionId || !x.permit || !x.userId) return 'refuse';
  const p = x.permit;
  const e = catalogEntry(p.entryId);
  // An address the catalog does not know is refused; so is anything on the red line, checked here again on the request
  // itself, whatever the catalog data says (mcpOpenActions.ts MUST_NEVER_OPEN).
  if (!e || !fenceAdmits(e) || !entryMatches(e, method, x.path)) return 'refuse';
  if (mustNeverOpen(x.path) || mustNeverOpen(e.path)) return 'refuse';
  // A removal runs only where the owner opened that route (owner, 22 Dec 2026): everywhere else the 15 Dec rule stands,
  // by the method, the address, the entry's own address, an action word in the body, and a handler that deletes rows.
  if (!e.open && (isDeleteRoute(method, x.path) || isDeleteRoute(e.method, e.path) || deletesRowsUnallowed(e.method, e.path) || isDeleteAction(x.body))) return 'refuse';
  if (p.exp <= x.now || p.userId !== x.userId || p.method.toUpperCase() !== method) return 'refuse';
  const [path, ...q] = String(x.path).split('?');
  const [ppath, ...pq] = String(p.path).split('?');
  if (norm(ppath) !== norm(path) || q.join('?') !== pq.join('?') || !queryAllowed(e, q.join('?'))) return 'refuse';
  if (x.body === UNREADABLE_BODY || !bodyAllowed(e, x.body)) return 'refuse';
  if (p.fence && !actionBodyAllowed(p.fence, x.body)) return 'refuse';
  return 'write';
}

/* ---------- time ---------- */

const MYT_MS = 8 * 3600_000;
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** A date-time the AI gives: ISO with an offset, or a plain "YYYY-MM-DD HH:mm" / "YYYY-MM-DDTHH:mm" read as Malaysia
 *  time. Epoch ms, or null. */
export function parseWhen(v: unknown): number | null {
  const s = String(v ?? '').trim();
  if (!s) return null;
  const plain = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?$/.exec(s);
  if (plain) {
    const [, y, mo, d, h, mi, se] = plain;
    const t = Date.UTC(+y, +mo - 1, +d, +h, +mi, +(se ?? 0)) - MYT_MS;
    const back = new Date(t + MYT_MS);
    // Rejects 2026-02-30 and 25:00, which Date.UTC would roll over.
    if (back.getUTCFullYear() !== +y || back.getUTCMonth() !== +mo - 1 || back.getUTCDate() !== +d || back.getUTCHours() !== +h) return null;
    return t;
  }
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})$/.test(s)) return null;
  const t = Date.parse(s);
  return Number.isFinite(t) ? t : null;
}

const pad = (n: number) => String(n).padStart(2, '0');
/** "Thu 27 Nov 2026, 14:00" in Malaysia time. */
export function mytLabel(t: number): string {
  const d = new Date(t + MYT_MS);
  return `${DAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}, ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}
const mytClock = (t: number) => { const d = new Date(t + MYT_MS); return `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`; };
const mytDay = (t: number) => new Date(t + MYT_MS).toISOString().slice(0, 10);

/* ---------- meetings ---------- */

/** The Meetings page's directory (GET /api/meetings/bootstrap, src/lib/meetings.ts Bootstrap), only what is used. */
export interface MeetingDirectory {
  me: string;
  rooms: { id: number; name: string; location?: string; active?: boolean; seats?: number }[];
  people: { key: string; name: string; email: string | null; company?: string; department?: string }[];
}

/** The body the Meetings page sends to POST /api/meetings/meetings (src/lib/meetings.ts draftBody), one meeting,
 *  no repeat, the page's default reminder. */
export interface MeetingPayload {
  title: string; start: string; end: string; roomId: number | null; organizer: string; attendees: string[];
  videoType: 'none'; videoUrl: ''; notes: string; guestEmails: string[];
  reminders: { min: number; ch: ('erp' | 'email')[] }[]; repeat: 'none'; repeatUntil: null;
}

export const EMAIL_RE = /^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>"]+$/;
const lower = (s: unknown) => String(s ?? '').trim().toLowerCase();
const list = (v: unknown): string[] =>
  (Array.isArray(v) ? v : typeof v === 'string' ? v.split(/[,;\n]+/) : []).map(x => String(x ?? '').trim()).filter(Boolean);

type Proposal<P> = { ok: true; payload: P; summary: string; target: string } | { ok: false; problems: string[] };

/** propose_meeting's checks. The IT Hub still decides at confirm whether a person or room is free, the room's opening
 *  hours, closed dates and the longest booking, exactly as when the page books. */
export function proposeMeeting(args: Record<string, unknown>, dir: MeetingDirectory, now: number): Proposal<MeetingPayload> {
  const problems: string[] = [];
  const title = String(args.title ?? '').replace(/\s+/g, ' ').trim();
  if (!title) problems.push('Give the meeting a title.');
  else if (title.length > 200) problems.push('The title is longer than 200 characters.');
  const start = parseWhen(args.start);
  if (start === null) problems.push('Give start as a date and time, e.g. "2026-11-27 14:00" (Malaysia time) or ISO with an offset.');
  let end = args.end === undefined || args.end === null || args.end === '' ? (start === null ? null : start + 60 * 60_000) : parseWhen(args.end);
  if (end === null && start !== null) { problems.push('Give end as a date and time, or leave it out for one hour.'); end = null; }
  if (start !== null && end !== null) {
    if (end <= start) problems.push('The meeting must end after it starts.');
    else if (end - start > 12 * 3600_000) problems.push('A meeting can be at most 12 hours long.');
    if (start < now - 5 * 60_000) problems.push(`That start time (${mytLabel(start)}) is in the past.`);
    if (start > now + 366 * 24 * 3600_000) problems.push('Book at most a year ahead.');
  }
  const notes = String(args.notes ?? '').trim();
  if (notes.length > 2000) problems.push('Notes are longer than 2,000 characters.');

  // Attendees: a staff member by name or email from the Meetings directory; any other email is an outside guest, as
  // the page's "Guests by email".
  const attendees: string[] = [], guestEmails: string[] = [], names: string[] = [];
  const raw = list(args.attendees);
  if (raw.length > 50) problems.push('At most 50 attendees.');
  for (const a of raw.slice(0, 50)) {
    const q = lower(a);
    if (EMAIL_RE.test(q)) {
      const p = dir.people.find(x => lower(x.email) === q);
      if (p) { if (p.key !== dir.me && !attendees.includes(p.key)) { attendees.push(p.key); names.push(p.name); } }
      else if (!guestEmails.includes(q)) guestEmails.push(q);
      continue;
    }
    const exact = dir.people.filter(x => lower(x.name) === q);
    const hits = exact.length ? exact : dir.people.filter(x => lower(x.name).includes(q));
    if (hits.length === 1) {
      if (hits[0].key !== dir.me && !attendees.includes(hits[0].key)) { attendees.push(hits[0].key); names.push(hits[0].name); }
    } else if (hits.length > 1) {
      problems.push(`"${a}" matches ${hits.length} people: ${hits.slice(0, 5).map(h => `${h.name}${h.department ? ` (${h.department})` : ''}${h.email ? ` <${h.email}>` : ''}`).join('; ')}. Say which one, or give their email.`);
    } else {
      problems.push(`"${a}" is not in the staff directory. Give their email to invite them as an outside guest.`);
    }
  }

  // vocab-ok: a meeting room shared with Houzs and Hookka, not a rental unit
  let roomId: number | null = null, roomName = '';
  const roomAsked = String(args.room ?? '').trim();
  if (roomAsked) {
    const rooms = dir.rooms.filter(r => r.active !== false);
    const q = lower(roomAsked);
    const exact = rooms.filter(r => String(r.id) === q || lower(r.name) === q);
    const hits = exact.length ? exact : rooms.filter(r => lower(r.name).includes(q) || lower(`${r.name} ${r.location ?? ''}`).includes(q));
    if (hits.length === 1) { roomId = hits[0].id; roomName = hits[0].name + (hits[0].location ? `, ${hits[0].location}` : ''); }
    // vocab-ok: meeting rooms
    else problems.push(`${hits.length ? `"${roomAsked}" matches more than one meeting room` : `There is no meeting room "${roomAsked}"`}. Meeting rooms: ${rooms.map(r => r.name).join(', ') || 'none'}.`);
  }
  if (problems.length || start === null || end === null) return { ok: false, problems };

  const payload: MeetingPayload = {
    title, start: new Date(start).toISOString(), end: new Date(end).toISOString(), roomId, organizer: dir.me, attendees,
    videoType: 'none', videoUrl: '', notes, guestEmails, reminders: [{ min: 15, ch: ['erp', 'email'] }], repeat: 'none', repeatUntil: null,
  };
  const when = mytDay(start) === mytDay(end) ? `${mytLabel(start)} to ${mytClock(end)}` : `${mytLabel(start)} to ${mytLabel(end)}`;
  const who = [...names, ...guestEmails.map(g => `${g} (outside guest)`)];
  const summary = [
    `Book a meeting "${title}"`,
    `When: ${when} (Malaysia time)`,
    // vocab-ok: meeting room
    `Where: ${roomName || 'no meeting room'}`,
    `With: ${who.length ? who.join(', ') : 'nobody else (just you)'}`,
    notes ? `Notes: ${notes}` : '',
    'Everyone invited gets the Meetings notice and email, as when you book on the Meetings page. The meeting is booked in your name.',
    'Nothing is booked yet. To book it, say yes here.',
  ].filter(Boolean).join('\n');
  return { ok: true, payload, summary, target: `meeting: "${title.slice(0, 80)}" ${mytLabel(start)}` };
}

/* ---------- email ---------- */

/** The body Mail Center's Compose takes (engine/backend/src/routes/mail-center.ts POST /compose). No attachments. */
export interface EmailPayload { fromAddress: string; to: string[]; cc: string[]; subject: string; text: string }

/** The company's own domains and the inside/outside rule: mcpCatalog.ts (only theconts.com / dreamcrafter.my, never
 *  the sender's own domain; display names and lists parsed). Re-exported for the callers here. */
export { COMPANY_DOMAINS, isOutside };

/** The Connect rule (owner, 14 Dec 2026), for the named actions too: anything the AI sends OUTSIDE the company needs
 *  the person's own click in the ERP. Every address of an email (to, cc, bcc), a meeting's guest emails, or a Mail
 *  Center reply's recipients that is outside the company. Empty: internal only (confirm in the chat as before). */
export function outsideRecipients(kind: ActionKind, payload: unknown): string[] {
  const p = (payload && typeof payload === 'object' ? payload : {}) as Record<string, unknown>;
  if (kind === 'email') return outsideAddresses(p.to, p.cc, p.bcc);
  if (kind === 'meeting') return outsideAddresses(p.guestEmails);
  if (kind === 'mail_reply') return outsideAddresses(p.to, p.recipients);
  return [];
}
/** The named kinds that can need the in-app approval. */
export const APPROVAL_KINDS = ['change', 'meeting', 'email', 'mail_reply'] as const;

/** propose_email's checks: the same as Mail Center's Compose (every address valid, a subject and a body), plus limits.
 *  Whether the person may send from that mailbox is Mail Center's own rule, checked when it sends. */
export function proposeEmail(args: Record<string, unknown>, defaultFrom: string): Proposal<EmailPayload> {
  const problems: string[] = [];
  const to = list(args.to).map(lower), cc = list(args.cc).map(lower);
  const fromAddress = lower(args.from_mailbox ?? args.from ?? '') || lower(defaultFrom);
  const subject = String(args.subject ?? '').replace(/[\r\n]+/g, ' ').trim();
  const text = String(args.body ?? '').replace(/\r\n/g, '\n').trim();
  if (!to.length) problems.push('Give at least one recipient (to).');
  if (to.length > 20 || cc.length > 20) problems.push('At most 20 addresses in to and 20 in cc.');
  const bad = [...to, ...cc].find(a => !EMAIL_RE.test(a));
  if (bad) problems.push(`Not a valid email address: ${bad}`);
  if (!fromAddress || !EMAIL_RE.test(fromAddress)) problems.push('Give from_mailbox: the Mail Center mailbox to send from.');
  if (!subject) problems.push('Give a subject.');
  else if (subject.length > 200) problems.push('The subject is longer than 200 characters.');
  if (!text) problems.push('Give the message body.');
  else if (text.length > 20_000) problems.push('The message is longer than 20,000 characters.');
  if (problems.length) return { ok: false, problems };
  const uniq = (xs: string[]) => [...new Set(xs)];
  const mail: EmailPayload = { fromAddress, to: uniq(to), cc: uniq(cc).filter(c => !to.includes(c)), subject, text };
  const label = (a: string) => (isOutside(a) ? `OUTSIDE: ${a}` : a);
  const everyone = [...mail.to, ...mail.cc];
  const outside = everyone.filter(a => isOutside(a));
  const summary = [
    'Send this email through Mail Center',
    `From: ${mail.fromAddress}`,
    `To: ${mail.to.map(label).join(', ')}`,
    mail.cc.length ? `Cc: ${mail.cc.map(label).join(', ')}` : '',
    outside.length
      ? `${outside.length} of ${everyone.length} recipient${everyone.length === 1 ? ' is' : 's are'} OUTSIDE the company (not ${COMPANY_DOMAINS.join(' or ')}): check each one before you confirm.`
      : `All ${everyone.length} recipient${everyone.length === 1 ? ' is' : 's are'} inside the company.`,
    `Subject: ${subject}`,
    '',
    text,
    '',
    'It leaves the company once sent and cannot be called back. Mail Center sends it only if you may send from that mailbox; it is kept in the mailbox\'s Sent history.',
    'Nothing is sent yet. To send it, say yes here.',
  ].filter((l, i, a) => l !== '' || (i > 0 && a[i - 1] !== '')).join('\n');
  const more = mail.to.length + mail.cc.length - 1;
  return { ok: true, payload: mail, summary, target: `email: to ${mail.to[0]}${more > 0 ? ` +${more}` : ''}, "${subject.slice(0, 60)}"` };
}

/** The confirmationId shape (mcpx_ + random), checked before any database read. */
export const validConfirmationId = (v: unknown) => /^mcpx_[A-Za-z0-9_-]{16,40}$/.test(String(v ?? ''));

/* ---------- document flow ---------- */

export interface FlowLink { type: string; number: string; status: string; date: string | null; amountRM: number | null; url: string; note?: string }
export interface FlowAnswer { start: FlowLink; chain: FlowLink[]; notes: string[] }

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === 'object' && !Array.isArray(v) ? v as Obj : {});
const arr = (v: unknown): Obj[] => (Array.isArray(v) ? v.filter(x => x && typeof x === 'object') as Obj[] : []);
const str = (v: unknown) => (v === null || v === undefined ? '' : String(v));
const num = (v: unknown): number | null => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
/** sen -> RM, two decimals; null stays null (the reply had no figure: the person cannot see money there). */
export const rm = (sen: unknown): number | null => { const n = num(sen); return n === null ? null : Math.round(n) / 100; };
const enc = encodeURIComponent;

/** The owner of a unit from GET /api/units/detail ({ unit: { owner } }); a bare { owner } is read too. */
export const unitOwner = (detail: unknown): Obj => { const d = obj(detail); return obj(obj(d.unit).owner ?? d.owner); };

/** The owner-statement months a stay touches: check-in month to the month of the last night. */
export function stayMonths(checkIn: string, checkOut: string): string[] {
  if (!/^\d{4}-\d{2}-\d{2}/.test(checkIn)) return [];
  const lastNight = /^\d{4}-\d{2}-\d{2}/.test(checkOut) ? new Date(Date.parse(checkOut.slice(0, 10)) - 86_400_000).toISOString().slice(0, 10) : checkIn.slice(0, 10);
  const out: string[] = [];
  let [y, m] = checkIn.slice(0, 7).split('-').map(Number);
  const [ey, em] = (lastNight < checkIn.slice(0, 10) ? checkIn : lastNight).slice(0, 7).split('-').map(Number);
  while ((y < ey || (y === ey && m <= em)) && out.length < 13) {
    out.push(`${y}-${pad(m)}`);
    m++; if (m > 12) { m = 1; y++; }
  }
  return out;
}

/**
 * A reservation's document chain from the replies the ERP gave the person: the reservation (GET /api/reservations/:id),
 * the guest invoice and receipts issued for it (its `documents`), the payments recorded (GET .../payments), the unit's
 * owner (GET /api/units/detail) and that owner's statements for the months the stay touches (GET /api/statements).
 * A part the person may not open arrives as `null` with its refusal in `refused`, and says so in the notes.
 */
export function reservationFlow(x: {
  origin: string; reservation: unknown; payments: unknown | null; unit: unknown | null;
  statements: { period: string; body: unknown | null }[]; refused: string[];
}): FlowAnswer {
  const r = obj(x.reservation);
  const money = obj(r.money);
  const id = str(r.id);
  const ref = str(r.externalRef) || id;
  const start: FlowLink = {
    type: 'Reservation', number: ref, status: str(r.state), date: str(r.checkIn) || null,
    amountRM: rm(money.gross ?? r.grossBookingValue), url: `${x.origin}/reservations/bookings?view=all&open=${enc(id)}`,
    note: [str(r.guestName), [str(r.propertyName), str(r.unitNumber)].filter(Boolean).join(' '), r.checkIn ? `${str(r.checkIn)} to ${str(r.checkOut)}` : ''].filter(Boolean).join(' · ') || undefined,
  };
  const chain: FlowLink[] = [];
  const notes = [...x.refused];
  for (const d of arr(r.documents)) {
    chain.push({
      type: d.type === 'receipt' ? 'Official receipt' : d.type === 'invoice' ? 'Guest invoice' : str(d.typeLabel) || 'Document',
      number: str(d.docNo), status: d.voidedAt ? `void${d.voidReason ? ` (${str(d.voidReason)})` : ''}` : 'issued',
      date: dayInMalaysia(str(d.issuedAt)) || null, amountRM: rm(d.amount), url: x.origin + (str(d.pdf) || `/api/guest-documents/${enc(str(d.id))}/pdf`),
    });
  }
  if (x.payments !== null) {
    for (const p of arr(obj(x.payments).data)) {
      chain.push({
        type: str(p.kind) === 'refund' ? 'Refund' : 'Payment', number: str(p.reference) || str(p.id), status: str(p.status),
        date: str(p.receivedOn) || null, amountRM: rm(p.amount), url: start.url, note: [str(p.method), str(p.note)].filter(Boolean).join(' · ') || undefined,
      });
    }
  }
  // GET /api/units/detail answers { unit: { owner }, ... }.
  const owner = unitOwner(x.unit);
  const ownerId = str(owner.id);
  if (ownerId) {
    chain.push({ type: 'Owner', number: str(owner.name) || ownerId, status: '', date: null, amountRM: null, url: `${x.origin}/owners/${enc(ownerId)}` });
    for (const s of x.statements) {
      if (s.body === null) continue;
      const row = arr(obj(s.body).data).find(d => str(d.ownerId) === ownerId && str(d.period) === s.period);
      if (row) {
        chain.push({
          type: 'Owner statement', number: `${str(row.ownerName) || str(owner.name)} ${s.period}`, status: str(row.state),
          date: str(row.periodEnd).slice(0, 10) || null, amountRM: rm(row.netPayout), url: `${x.origin}/finance/statements/${enc(str(row.id))}/report`,
          note: `statement id ${str(row.id)}; get_pdf {type:"statement", id} downloads it`,
        });
      } else {
        notes.push(`No owner statement for ${str(owner.name) || 'the owner'} for ${s.period} yet.`);
      }
    }
  }
  if (!arr(r.documents).length && x.payments !== null) notes.push('No guest invoice or receipt has been issued for this reservation.');
  return { start, chain, notes };
}

/** An owner statement's place in the chain: the owner, the units it covers and the statement itself. */
export function statementFlow(origin: string, statementId: string, report: unknown): FlowAnswer {
  const r = obj(obj(report).data ?? report);
  const owner = obj(r.owner);
  const units = arr(r.units);
  const start: FlowLink = {
    type: 'Owner statement', number: `${str(owner.name)} ${str(r.period)}`.trim(), status: str(r.state), date: str(r.periodEnd).slice(0, 10) || null,
    amountRM: null, url: `${origin}/finance/statements/${enc(statementId)}/report`, note: 'get_pdf {type:"statement", id} downloads it',
  };
  const chain: FlowLink[] = units.map(u => ({
    type: 'Unit', number: str(u.code) || str(u.name), status: '', date: null, amountRM: null,
    url: u.unitId || u.id ? `${origin}/properties/units/${enc(str(u.unitId ?? u.id))}` : start.url,
  }));
  return { start, chain, notes: units.length ? ['The reservations behind each unit\'s figures are listed on the statement report.'] : ['This statement has no report to draw (made before Property OS).'] };
}

/** The IT Hub's 409 for a booking (src/lib/meetings.ts ConflictReply) in one plain sentence, with its suggestion. */
export function conflictText(body: unknown, dir: MeetingDirectory | null): string {
  const b = obj(body);
  const c = obj(b.conflict);
  const parts: string[] = [];
  const room = obj(c.room);
  // vocab-ok: meeting room
  if (room.title || room.organizer) parts.push(`the meeting room is taken by "${str(room.title)}"${room.organizer ? ` (${str(room.organizer)})` : ''}`);
  for (const p of arr(c.people)) {
    const who = dir?.people.find(x => x.key === str(p.key))?.name ?? str(p.key);
    parts.push(`${who} is busy with "${str(obj(p.meeting).title)}"`);
  }
  for (const r of Array.isArray(c.rules) ? c.rules : []) parts.push(str(r));
  const suggest = b.suggestTime ? ` The next free time suggested: ${mytLabel(Date.parse(str(b.suggestTime)))}.` : '';
  const rooms = arr(b.suggestRooms).map(r => str(r.name)).filter(Boolean);
  // vocab-ok: meeting rooms
  const free = rooms.length ? ` Meeting rooms free then: ${rooms.join(', ')}.` : '';
  return `${parts.length ? parts.join('; ') : 'the time is not available'}.${suggest}${free}`;
}

/** The one refusal for a confirmation that cannot be used. It names this system, because a person can have several
 *  connected, and does not say which of the reasons it was: the server cannot tell them apart safely. */
export const NOT_OPEN_TEXT = 'This id is not open in The Conts ERP: it lapsed after 10 minutes, or it was prepared in another system or on another connection. Nothing was done now. Check which system prepared it before proposing it again.';

/** The answer when the same person confirms the same id again on the same connection (an app retrying after a lost
 *  reply): what came of the FIRST time. Never run again (drill, 25 Dec 2026: "not open, propose it again" had the AI do
 *  it twice). `outcome` null: it was started and its result is not recorded. */
export function settledAnswer(r: { outcome: string | null; result: string | null }): { ok: boolean; message: string } {
  const said = (r.result ?? '').trim();
  if (r.outcome === 'done') return { ok: true, message: `Already confirmed once, so it was not run again. The first time: ${said || 'done.'}` };
  if (r.outcome === 'cancelled') return { ok: false, message: 'This was cancelled or rejected, so nothing was done. Propose it again only if the person asks for it.' };
  if (r.outcome === 'failed') return { ok: false, message: `Already confirmed once, so it was not run again. The first time: ${said || 'it did not finish. Check in The Conts ERP before trying again.'}` };
  return { ok: false, message: 'Already confirmed once and not run again. Its result is not recorded yet, so it is not known whether it was done. Check in The Conts ERP before proposing it again.' };
}

/** The pending-action statements (mcpStore.ts runs them; src/lib/mcpActions.test.mjs runs them on PGlite against the
 *  0380 migration, so single use, lapse and wrong-owner refusals are tested on real SQL). `?` placeholders, as db.ts. */
export const PENDING_SQL = {
  sweep: 'DELETE FROM mcp_pending_actions WHERE used_at IS NULL AND expires_at < ?',
  insert: `INSERT INTO mcp_pending_actions (id, token_id, user_id, kind, payload_json, summary, created_at, expires_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  /** args: usedAt, id, tokenId, userId, now */
  consume: `UPDATE mcp_pending_actions SET used_at = ?
      WHERE id = ? AND token_id = ? AND user_id = ? AND used_at IS NULL AND expires_at > ?
      RETURNING id, kind, payload_json, summary, expires_at`,
  /** The same once 0475 is applied: a high-risk proposal is never claimed from the chat, so it is excluded here. */
  consumeTiers: `UPDATE mcp_pending_actions SET used_at = ?
      WHERE id = ? AND token_id = ? AND user_id = ? AND used_at IS NULL AND expires_at > ? AND kind <> 'change'
        AND tier IS DISTINCT FROM 'high'
      RETURNING id, kind, payload_json, summary, expires_at`,
  /** args: usedAt, id, tokenId, userId */
  cancel: `UPDATE mcp_pending_actions SET used_at = ?, outcome = 'cancelled'
      WHERE id = ? AND token_id = ? AND user_id = ? AND used_at IS NULL RETURNING id`,
  /** args: outcome, result, id */
  finish: 'UPDATE mcp_pending_actions SET outcome = ?, result = ? WHERE id = ?',
  /** args: id, tokenId, userId. What came of a proposal this SAME person already used on this SAME connection; reads
   *  only. Anyone else's id finds nothing, exactly as one that never existed. */
  settled: `SELECT outcome, result FROM mcp_pending_actions
      WHERE id = ? AND token_id = ? AND user_id = ? AND used_at IS NOT NULL`,
  /** args: id, tokenId, userId, now. The kind of a proposal this connection may still confirm; claims nothing. */
  peek: `SELECT kind FROM mcp_pending_actions
      WHERE id = ? AND token_id = ? AND user_id = ? AND used_at IS NULL AND expires_at > ?`,
  /* ---- the write catalog (migration 0475): a 'change' proposal with its tier and catalog entry ---- */
  /** args: id, tokenId, userId, kind, payload, summary, createdAt, expiresAt. A named action that goes OUTSIDE the
   *  company: high tier, so it is only ever sent for approval in the ERP, never claimed from the chat. */
  insertNamedHigh: `INSERT INTO mcp_pending_actions (id, token_id, user_id, kind, payload_json, summary, created_at, expires_at, tier)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'high')`,
  insertChange: `INSERT INTO mcp_pending_actions (id, token_id, user_id, kind, payload_json, summary, created_at, expires_at, tier, action_id)
    VALUES (?, ?, ?, 'change', ?, ?, ?, ?, ?, ?)`,
  /** args: id, tokenId, userId, now. A proposal this connection may still confirm, with its tier and whether its
   *  it was sent for approval in the ERP; claims nothing. */
  peekFull: `SELECT kind, tier, armed_at, action_id, payload_json FROM mcp_pending_actions
      WHERE id = ? AND token_id = ? AND user_id = ? AND used_at IS NULL AND expires_at > ?`,
  /** args: armedAt, newExpiresAt, id, tokenId, userId, now. confirm_action on a high-risk proposal: sent for the
   *  person's approval in the ERP (armed_at = when), waiting 24 hours from then; claims nothing. Only once. */
  arm: `UPDATE mcp_pending_actions SET armed_at = ?, expires_at = ?
      WHERE id = ? AND token_id = ? AND user_id = ? AND used_at IS NULL AND expires_at > ? AND tier = 'high' AND armed_at IS NULL
      RETURNING id, expires_at`,
  /** args: usedAt, id, tokenId, userId, now. confirm_action claims a NORMAL proposal once (a high-risk one never from
   *  the chat): used_at is still empty, in the same statement that fills it, so a second confirm finds nothing. */
  consumeChange: `UPDATE mcp_pending_actions SET used_at = ?
      WHERE id = ? AND token_id = ? AND user_id = ? AND used_at IS NULL AND expires_at > ? AND kind = 'change'
        AND tier IS DISTINCT FROM 'high'
      RETURNING id, kind, payload_json, summary, expires_at, tier, action_id`,
  /** args: usedAt, id, userId, now. The person approves THEIR OWN high-risk proposal in the ERP: waiting (sent for
   *  approval), not expired, claimed once. */
  approveHigh: `UPDATE mcp_pending_actions SET used_at = ?
      WHERE id = ? AND user_id = ? AND used_at IS NULL AND expires_at > ? AND kind IN ('change', 'meeting', 'email', 'mail_reply')
        AND tier = 'high' AND armed_at IS NOT NULL
      RETURNING id, kind, payload_json, summary, expires_at, tier, action_id`,
  /** args: usedAt, id, userId. Rejected in the ERP by the person: never runs. */
  rejectHigh: `UPDATE mcp_pending_actions SET used_at = ?, outcome = 'cancelled', result = 'rejected in the ERP'
      WHERE id = ? AND user_id = ? AND used_at IS NULL AND kind IN ('change', 'meeting', 'email', 'mail_reply') AND tier = 'high' AND armed_at IS NOT NULL
      RETURNING id`,
  /** args: userId, now, userId. The person's high-risk actions sent for approval, newest first: every one still
   *  waiting, and the latest 50 of any state, so a busy day never pushes a waiting one off the page. Each comes
   *  with the AI app's return address (it names the app; the name an app gives itself is not trusted). */
  listApprovals: `SELECT p.id, p.kind, p.action_id, p.summary, p.payload_json, p.created_at, p.armed_at, p.expires_at, p.used_at, p.outcome, p.result,
        c.redirect_uris, t.redirect_uri, t.client_id
      FROM mcp_pending_actions p LEFT JOIN mcp_tokens t ON t.id = p.token_id LEFT JOIN mcp_oauth_clients c ON c.client_id = t.client_id
      WHERE p.user_id = ? AND p.kind IN ('change', 'meeting', 'email', 'mail_reply') AND p.tier = 'high' AND p.armed_at IS NOT NULL
        AND ((p.used_at IS NULL AND p.expires_at > ?) OR p.id IN (SELECT l.id FROM mcp_pending_actions l
          WHERE l.user_id = ? AND l.kind IN ('change', 'meeting', 'email', 'mail_reply') AND l.tier = 'high' AND l.armed_at IS NOT NULL
          ORDER BY l.armed_at DESC LIMIT 50))
      ORDER BY p.armed_at DESC`,
};
