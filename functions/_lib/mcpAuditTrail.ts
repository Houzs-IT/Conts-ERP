/**
 * audit_trail (owner, 13 Dec 2026: "for every action: who did it, when, and what changed (before and after)"): one
 * record's change history by its number, read-only, as the signed-in person.
 *
 *   audit_trail {number | id, from?, to?, page?}
 *     1. The record is found as get_document finds it (mcpGetDocument.ts: the ERP search's one exact hit, a guest
 *        invoice / receipt number, "<owner> YYYY-MM" for an owner statement, or an id search gave) and OPENED through
 *        the read its own page makes, as the person: a record they may not open answers that read's 403 / 404, and
 *        no history.
 *     2. Its history is GET /api/audit?entityTable=..&entityId=..&rows=1 as the person: the same area check the History
 *        panel has (and field accounts only their own jobs), every handler entry plus every field the database saw
 *        change (migration 0473).
 *     3. Reply: who, when, the action, and each changed field with before and after. Secret-shaped values were masked
 *        when the row was written; they are masked again here (auditMask.ts), and mcpServer's readValue strips
 *        credential fields from every reply as well.
 *   Pure: reads come in through GetDocumentDeps (mcpGetDocumentTools.ts binds them to the person). Tests:
 *   src/lib/auditTrail.test.mjs.
 */
import { ENGINE_DOCS, RECORD_KINDS, findStatement, openGuestDocument, openRecord, pickHit, type GetDocumentDeps } from './mcpGetDocument';
import { parseFetchId } from './mcpQuick';
import { maskSecrets } from './auditMask';

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === 'object' && !Array.isArray(v) ? v as Obj : {});
const str = (v: unknown): string => (v === null || v === undefined ? '' : String(v).trim());

export const AUDIT_TRAIL_TOOLS = [
  {
    name: 'audit_trail', title: 'Change history of a record',
    description: 'Who did what, when, and what changed (before and after) on ONE record, by its number: a reservation reference, a guest invoice or receipt number, an owner statement ("<owner name> YYYY-MM"), a unit, a cleaning or maintenance job, an expense or utility bill, an owner, a guest or a building; or an id from search (e.g. "cleaning:abc123"). Only records the person may open on their own page; newest first, 100 per page. Passwords, PINs, tokens, secrets and bank, card and IC numbers always show as "***". Read-only.',
    inputSchema: {
      type: 'object',
      properties: {
        number: { type: 'string', description: 'The number, reference or name exactly as written on the record, or an id from search.' },
        id: { type: 'string', description: 'An id from search, e.g. "reservation:abc123" (instead of number).' },
        from: { type: 'string', description: 'Only changes on or after this day, YYYY-MM-DD (Kuala Lumpur time).' },
        to: { type: 'string', description: 'Only changes on or before this day, YYYY-MM-DD (Kuala Lumpur time).' },
        page: { type: 'number', description: 'Page 1..N of 100 entries (default 1).' },
      },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
];

/** The audit_log entity_table of each record kind get_document opens. */
export const TRAIL_TABLE: Record<string, string> = {
  reservation: 'reservations', guest: 'guests', unit: 'units', owner: 'owners', cleaning: 'tasks', expense: 'expenses',
  bill: 'expenses', maintenance: 'maintenance_issues', building: 'properties', statement: 'owner_statements',
};

export type TrailReply = { text: string; isError: boolean; status: number; note: string; target: string };

export type TrailEntry = {
  at: string; who: string; whoId: string | null; role: string | null; kind: string; onBehalfOf: string | null;
  action: string; source: string | null; changes: { field: string; before: unknown; after: unknown }[];
};

/** An ISO time as Malaysia time, labelled (live test, 14 Dec 2026: the trail read in UTC). Anything else unchanged. */
export function mytTime(iso: string): string {
  const t = Date.parse(iso);
  if (!iso || !Number.isFinite(t)) return iso;
  return `${new Date(t + 8 * 3600e3).toISOString().slice(0, 19).replace('T', ' ')} MYT (UTC+8)`;
}

/** One audit row as the reply shows it: every field in before or after, each with both sides (masked again). */
export function trailEntry(r: Obj): TrailEntry {
  const before = obj(maskSecrets(r.before)), after = obj(maskSecrets(r.after));
  const fields = [...new Set([...Object.keys(before), ...Object.keys(after)])];
  return {
    at: mytTime(str(r.occurredAt)), who: str(r.actorLabel) || 'System', whoId: str(r.actorId) || null, role: str(r.actorRole) || null,
    kind: str(r.actorKind) || 'system', onBehalfOf: str(r.onBehalfOf) || null, action: str(r.action), source: str(r.source) || null,
    changes: fields.map(field => ({ field, before: field in before ? before[field] : null, after: field in after ? after[field] : null })),
  };
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;

export async function runAuditTrail(deps: GetDocumentDeps, args: Obj): Promise<TrailReply> {
  const number = str(args.number ?? args.id).slice(0, 100);
  const target = `audit:${number}`.slice(0, 200);
  const fail = (text: string, status: number, note: string): TrailReply => ({ text, isError: true, status, note, target });
  if (!number) return fail('Give a number or a name: a reservation reference, a guest invoice or receipt number, an owner statement ("<owner> YYYY-MM"), a unit, a job, or an id from search.', 400, 'invalid');
  for (const k of ['from', 'to'] as const) if (args[k] !== undefined && !DAY.test(str(args[k]))) return fail(`${k} must be a day, YYYY-MM-DD.`, 400, 'invalid');
  const page = Math.max(1, Math.min(1000, Math.floor(Number(args.page) || 1)));

  let kind = '', id = '', label = '', pageLink = '';
  const asId = parseFetchId(number);
  if (asId && (RECORD_KINDS.has(asId.kind) || ENGINE_DOCS[asId.kind])) {
    kind = asId.kind; id = asId.rowId;
  } else {
    const found = await deps.read('/api/search', { q: number.slice(0, 60) });
    if (!found.ok && found.status !== 401 && found.status !== 403) return fail(found.message, found.status, found.note);
    const { hit, exact, choices } = found.ok ? pickHit(found.value, number) : { hit: null, exact: [], choices: [] };
    if (exact.length > 1) return fail(`Several records are named exactly "${number}". Call audit_trail again with one of these ids: ${choices.join('; ')}.`, 409, 'several');
    if (hit) { kind = hit.kind; id = hit.id; }
    else {
      const doc = await openGuestDocument(deps, number);
      if (doc && doc.pdf && doc.pdf !== 'statement') { kind = 'issued_document'; id = doc.pdf.guestDoc; label = doc.number; pageLink = doc.page; }
      else {
        const sid = await findStatement(deps, number);
        if (sid) { kind = 'statement'; id = sid; }
      }
      if (!kind) {
        if (!found.ok) return fail(found.message, found.status, found.note);
        return fail(`No record numbered or named exactly "${number}" that you can see.${choices.length ? ` Close matches (call audit_trail with the id): ${choices.join('; ')}.` : ''}`, 404, 'not found');
      }
    }
  }
  if (ENGINE_DOCS[kind]) {
    return fail(`${ENGINE_DOCS[kind].label} history is kept by the supply chain system on the document's own screen (Change log), not in this trail.`, 404, 'supply chain');
  }
  const table = kind === 'issued_document' ? 'issued_documents' : TRAIL_TABLE[kind];
  if (!table) return fail(`audit_trail does not cover a ${kind}.`, 404, 'kind');

  // The record itself first, through its own page's read: no access to the record, no history.
  if (kind !== 'issued_document') {
    const opened = await openRecord(deps, kind, id, null);
    if ('refused' in opened) return fail(opened.refused.message, opened.refused.status, opened.refused.note);
    label = opened.number; pageLink = opened.page;
  }
  const q: Record<string, unknown> = { entityTable: table, entityId: id, rows: '1', page, pageSize: 100 };
  if (args.from) q.from = str(args.from);
  if (args.to) q.to = str(args.to);
  const h = await deps.read('/api/audit', q);
  if (!h.ok) return fail(h.status === 403 ? `Your account cannot see the history of this record. ${h.message}` : h.message, h.status, h.note);
  const body = obj(h.value);
  const rows = Array.isArray(body.data) ? body.data.map(obj) : [];
  const total = Number(body.total) || 0;
  const entries = rows.map(trailEntry);
  const notes = [
    'Times are Malaysia time (MYT, UTC+8). "System" is work no signed-in person did: reservations arriving from the channels, the scheduled jobs.',
    'Source "import": the record came in or was changed by a channel import (live updates from the channels, the scheduled pull or a person running one), with who ran it ("System" for the automatic ones). Recorded from 14 Dec 2026; imports before that have no history row (no backfill).',
  ];
  if (total > page * 100) notes.push(`More history: call audit_trail again with page ${page + 1}.`);
  if (!total) notes.push('No change is recorded for this record in that period.');
  return {
    text: JSON.stringify({ record: { type: table, id, number: label || number, page: pageLink || null }, total, page, entries, names: body.names ?? {}, notes }),
    isError: false, status: 200, note: `entries ${entries.length}`, target: `${target} -> ${table}:${id}`.slice(0, 200),
  };
}
