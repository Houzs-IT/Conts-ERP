/**
 * get_document + get_file (owner, 12 Dec 2026: "send me <number or name>" from Claude or ChatGPT gives the record's key
 * data and its files in the same reply). Pure: every read, file fetch, PDF and stored link comes in through
 * GetDocumentDeps, which mcpGetDocumentTools.ts binds to the signed-in person (the same readValue as erp_get: path gate,
 * in-process GET as the person, credential fields stripped). Tests: src/lib/mcpGetDocument.test.mjs.
 *
 *   get_document {number}  the ERP search, as the person, picks the ONE hit whose number / reference / name equals the
 *                          input (case and spaces ignored; never a near miss), else a guest invoice / receipt number,
 *                          else "<owner> YYYY-MM" for an owner statement, else an id search gave ("unit:<id>"). The
 *                          record is read through the route its page reads; a refusal passes through (no data, no files).
 *                          Reply: text JSON {type, number, page, data, pdf, files [{fileId, name, mimeType, sizeKB}],
 *                          notes}; an owner statement's PDF (the Owners page's generator, run on the server), or a
 *                          guest invoice / receipt's PDF (guestDocumentPdfFile.ts), as the file itself (mcpFileParts.ts: 10 MB
 *                          parts, `part`). Uploaded files are only LISTED.
 *   get_file {id}          fileId = "<kind>:<recordId>:<fileKey>". Re-opens that record as the person, rebuilds its
 *                          file list, serves the file only when it is on that list, through the route the page opens it
 *                          with (GET /api/documents/:id/download), as the person. The file itself: image -> image item;
 *                          anything else -> resource blob with its real type; over 10 MB in parts (`part`). No links.
 */
import { dayInMalaysia } from './format';
import { FETCH_SPECS, findById, parseFetchId } from './mcpQuick';
import { filePart, safeName, type FileItem } from './mcpFileParts';
import { JSON_TEXT_WITHHELD, MAX_SCRUB_CHARS, TOO_LONG_WITHHELD, scrubText } from './mcpAccess';
import type { Sees } from './mcpRedact';

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === 'object' && !Array.isArray(v) ? v as Obj : {});
const arr = (v: unknown): Obj[] => (Array.isArray(v) ? (v as unknown[]).filter(x => x && typeof x === 'object').map(obj) : []);
const str = (v: unknown): string => (v === null || v === undefined ? '' : String(v).trim());
const enc = encodeURIComponent;

/** Case and spaces ignored: "hma 123 456" equals "HMA123456". */
export const sameNumber = (a: unknown, b: unknown): boolean => {
  const n = (v: unknown) => str(v).toLowerCase().replace(/\s+/g, '');
  return n(a) !== '' && n(a) === n(b);
};

/** The text part's cap (mcpServer.ts MAX_RESULT_CHARS); attached files are outside it. */
export const MAX_TEXT_CHARS = 100_000;
/** A string in `data` longer than this is cut. */
export const MAX_STRING_CHARS = 2000;

export type DocRead = { ok: true; status: number; value: unknown } | { ok: false; status: number; message: string; note: string };
export type FetchedFile = { status: number; contentType: string; body: Uint8Array };
export type StatementPdf =
  | { ok: true; bytes: Uint8Array; fileName: string; mimeType: string }
  | { ok: false; status: number; message: string; note: string };

export interface GetDocumentDeps {
  origin: string;
  read(path: string, query?: Record<string, unknown>): Promise<DocRead>;
  /** One file through the ERP route, as the person; the raw status, type and bytes. */
  fetchFile(path: string): Promise<FetchedFile>;
  /** An owner statement's PDF (get_pdf's), or its print-ready HTML when it was made before Property OS. */
  statementPdf(id: string): Promise<StatementPdf>;
  /** What the person's role is shown (mcpRedact.ts). */
  sees(): Promise<Sees>;
}

export type GetDocumentReply = { text: string; isError: boolean; status: number; note: string; target: string; attached: FileItem[] };

/* ---------- the data digest ---------- */

const DATA_URL = /^data:[a-z0-9.+/-]+;base64,/i;

/** A record's JSON for the reply: no data-URLs (a picture stored in a field), no string over MAX_STRING_CHARS, at most
 *  `rows` items per list, at most 6 levels deep. */
export function digest(v: unknown, rows = 30, depth = 0): unknown {
  if (typeof v === 'string') {
    if (DATA_URL.test(v.trim())) return '[picture left out]';
    return v.length > MAX_STRING_CHARS ? `${v.slice(0, MAX_STRING_CHARS)} [cut]` : v;
  }
  if (v === null || typeof v !== 'object') return v;
  if (depth >= 6) return Array.isArray(v) ? `[${v.length} items]` : '[...]';
  if (Array.isArray(v)) {
    const kept = v.slice(0, rows).map(x => digest(x, rows, depth + 1));
    if (v.length > rows) kept.push(`[${v.length - rows} more not shown]`);
    return kept;
  }
  const out: Obj = {};
  for (const [k, x] of Object.entries(v as Obj)) out[k] = digest(x, rows, depth + 1);
  return out;
}

/* ---------- resolving a number ---------- */

export type SearchHit = { kind: string; id: string; label: string; ref: string; sub: string; date: string; target: string };

/** The record kinds get_document opens with their own reads (search's rental kinds), and the engine documents it reads
 *  from their list. Every other search kind (other supply chain records) answers with what search knows. */
export const RECORD_KINDS = new Set(['reservation', 'guest', 'unit', 'owner', 'cleaning', 'expense', 'bill', 'maintenance', 'building', 'statement']);
export const ENGINE_DOCS: Record<string, { path: string; numberKey: string; label: string }> = {
  sales_order: { path: '/api/sales-orders', numberKey: 'docNo', label: 'Sales order' },
  sales_invoice: { path: '/api/sales-invoices', numberKey: 'invoiceNumber', label: 'Sales invoice' },
  purchase_order: { path: '/api/purchase-orders', numberKey: 'poNumber', label: 'Purchase order' },
  purchase_invoice: { path: '/api/purchase-invoices', numberKey: 'invoiceNumber', label: 'Purchase invoice' },
};

const hitsOf = (body: unknown): SearchHit[] => arr(body)
  .filter(h => str(h.kind) && str(h.kind) !== 'notice' && str(h.id))
  .map(h => ({ kind: str(h.kind), id: str(h.id), label: str(h.label), ref: str(h.ref), sub: str(h.sub), date: dayInMalaysia(str(h.date ?? h.checkIn)), target: str(h.target) }));

const LABEL_IS_NOT_NAME = new Set(['cleaning']);

/** The one search hit whose number, reference or name equals `number` (case and spaces ignored). Never a near miss:
 *  several different exact hits, or none, give no pick, and the hits come back as choices (with ids to call again). */
export function pickHit(searchBody: unknown, number: string): { hit: SearchHit | null; exact: SearchHit[]; choices: string[] } {
  const hits = hitsOf(searchBody);
  // A cleaning job's label is its unit's name, not its own: typing a unit's name means the unit, so a cleaning job matches
  // only by its id.
  const exact = hits.filter(h => sameNumber(h.ref, number) || (!LABEL_IS_NOT_NAME.has(h.kind) && sameNumber(h.label, number)) || sameNumber(h.id, number));
  const choices = (exact.length > 1 ? exact : hits).slice(0, 10).map(h => `${h.kind}:${h.id} (${[h.label, h.sub, h.ref ? `ref ${h.ref}` : '', h.date].filter(Boolean).join(' · ')})`);
  return { hit: exact.length === 1 ? exact[0] : null, exact, choices };
}

/** "Tan Ah Kow 2026-11": an owner statement by its owner and month (document_flow's "number" for one). */
export function statementName(number: string): { owner: string; period: string } | null {
  const m = /^(.+?)\s+(\d{4}-(?:0[1-9]|1[0-2]))$/.exec(number.trim());
  return m ? { owner: m[1].trim(), period: m[2] } : null;
}

/* ---------- files ---------- */

/** One file a record's page shows: its key within the record and the route that serves it to the person. */
export type FileRef = { key: string; name: string; mimeType: string | null; size: number | null; path: string };

const num = (v: unknown): number | null => (v !== null && v !== undefined && v !== '' && Number.isFinite(Number(v)) ? Number(v) : null);
const download = (docId: string) => `/api/documents/${enc(docId)}/download`;
const safeKeyPart = (s: string) => /^(?!\.+$)[A-Za-z0-9._-]{1,100}$/.test(s);

/** Rows of { id, file name, type, size } -> refs served by /api/documents/:id/download. */
export function documentRefs(rows: Obj[], names: { name: string[]; mime: string[]; size: string[] }, prefix = 'doc'): FileRef[] {
  const pick = (r: Obj, keys: string[]) => keys.map(k => r[k]).find(x => x !== undefined && x !== null && x !== '');
  return rows.filter(r => safeKeyPart(str(r.id))).map(r => ({
    key: `${prefix}/${str(r.id)}`, name: str(pick(r, names.name)) || 'file', mimeType: str(pick(r, names.mime)) || null,
    size: num(pick(r, names.size)), path: download(str(r.id)),
  }));
}

/** The receipts on an owner statement's lines (the Statement page's receipt links), once each. */
export function statementReceiptRefs(detail: unknown): FileRef[] {
  const seen = new Set<string>();
  const out: FileRef[] = [];
  for (const l of arr(obj(obj(detail).data).lines)) {
    const r = obj(l.receipt);
    const id = str(r.id);
    if (!safeKeyPart(id) || seen.has(id)) continue;
    seen.add(id);
    out.push({ key: `receipt/${id}`, name: str(r.name) || `Receipt for ${str(l.description) || 'a bill'}`, mimeType: null, size: null, path: download(id) });
  }
  return out;
}

/* ---------- opening one record as the person ---------- */

type Opened = { type: string; number: string; page: string; data: unknown; refs: FileRef[]; filesError: string | null; notes: string[]; pdf: 'statement' | { guestDoc: string } | null };
type Refusal = { refused: { message: string; status: number; note: string } };
const refusal = (message: string, status: number, note: string): Refusal => ({ refused: { message, status, note } });
const notFound = (what: string): Refusal => refusal(`That ${what} was not found, or your account cannot see it.`, 404, 'not found');
const fromRead = (r: Extract<DocRead, { ok: false }>, what: string): Refusal => refusal(r.status === 404 ? `That ${what} was not found, or your account cannot see it.` : r.message, r.status, r.note);
const filesRefused = (r: Extract<DocRead, { ok: false }>, what: string): string => (r.status === 401 || r.status === 403 ? `Your account cannot open the ${what}.` : `The ${what} could not be read: ${r.message}`);

const GUEST_DOC_NOTE = 'Guest invoices and receipts come as PDF files: the issued document, as the guest gets it.';
const guestDocPath = (id: string) => `/api/guest-documents/${enc(id)}/pdf?format=pdf&for=connector`;

/** Opens one record AS THE PERSON through the reads its ERP page makes, with the list of files that page shows. */
export async function openRecord(deps: GetDocumentDeps, kind: string, id: string, hit: SearchHit | null): Promise<Opened | Refusal> {
  if (!safeKeyPart(id)) return refusal('That id is not one search gives.', 400, 'bad id');
  const o = deps.origin;
  const base = { refs: [] as FileRef[], filesError: null as string | null, notes: [] as string[], pdf: null as Opened['pdf'] };

  if (kind === 'statement') {
    const r = await deps.read(`/api/statements/${enc(id)}`);
    if (!r.ok) return fromRead(r, 'owner statement');
    const d = obj(obj(r.value).data);
    return {
      ...base, type: 'owner_statement', number: [str(obj(d.owner).name), str(d.period)].filter(Boolean).join(' ') || id,
      page: `${o}/finance/statements/${enc(id)}/report`, data: d, refs: statementReceiptRefs(r.value), pdf: 'statement',
    };
  }
  if (ENGINE_DOCS[kind]) {
    const spec = ENGINE_DOCS[kind];
    const r = await deps.read(spec.path, hit?.label ? { search: hit.label } : undefined);
    if (!r.ok) return fromRead(r, spec.label.toLowerCase());
    const row = arr(obj(r.value).data).find(x => str(x.id) === id || (hit !== null && sameNumber(x[spec.numberKey], hit.label)));
    if (!row) return notFound(spec.label.toLowerCase());
    return {
      ...base, type: kind, number: str(row[spec.numberKey]) || hit?.label || id, page: hit?.target ? o + hit.target : o, data: row,
      notes: [`A ${spec.label.toLowerCase()} is a supply chain document: its printout and attachments are on its own screen (the page link). get_document gives its key data only.`],
    };
  }
  if (kind === 'reservation') {
    const r = await deps.read(`/api/reservations/${enc(id)}`);
    if (!r.ok) return fromRead(r, 'reservation');
    const { documents, ...v } = obj(r.value);
    const docs = arr(documents).filter(d => safeKeyPart(str(d.id)));
    const guestDocuments = docs.map(d => ({
      type: str(d.type) === 'receipt' ? 'Official receipt' : str(d.type) === 'invoice' ? 'Guest invoice' : str(d.typeLabel) || 'Document',
      number: str(d.docNo), status: d.voidedAt ? 'void' : 'issued',
    }));
    return {
      ...base, type: 'reservation', number: str(v.externalRef) || hit?.ref || id, page: o + FETCH_SPECS.reservation.page(id),
      data: { ...v, guestDocuments },
      refs: docs.map(d => ({ key: `gdoc/${str(d.id)}`, name: `${safeName(str(d.docNo) || str(d.id))}.pdf`, mimeType: 'application/pdf', size: null, path: guestDocPath(str(d.id)) })),
      notes: guestDocuments.length ? [GUEST_DOC_NOTE] : ['A reservation has no PDF or uploaded files of its own. No guest invoice or receipt is listed for it (none issued, or your role does not see them).'],
    };
  }
  if (kind === 'cleaning') {
    const r = await deps.read(`/api/housekeeping/tasks/${enc(id)}`);
    if (!r.ok) return fromRead(r, 'cleaning job');
    const v = obj(r.value);
    const media = arr(obj(v.data ?? v).media ?? v.media);
    return {
      ...base, type: 'cleaning_job', number: hit?.label || id, page: o + FETCH_SPECS.cleaning.page(id), data: v,
      refs: documentRefs(media, { name: ['fileName'], mime: ['mimeType'], size: ['byteSize'] }),
    };
  }
  if (kind === 'expense' || kind === 'bill') {
    const r = await deps.read(`/api/expenses/${enc(id)}`);
    if (!r.ok) return fromRead(r, kind === 'bill' ? 'utility bill' : 'expense');
    const v = obj(r.value);
    const rid = str(v.receiptDocumentId);
    return {
      ...base, type: kind === 'bill' ? 'utility_bill' : 'expense', number: str(v.reference) || hit?.label || id,
      page: o + `/finance/payables?view=list&month=${enc(str(v.incurredOn).slice(0, 7))}&expense=${enc(id)}`, data: v,
      refs: safeKeyPart(rid) ? [{ key: `receipt/${rid}`, name: `Receipt${str(v.reference) ? ` ${str(v.reference)}` : ''}`, mimeType: null, size: null, path: download(rid) }] : [],
      notes: rid ? [] : ['No receipt is attached to this one.'],
    };
  }
  if (kind === 'unit') {
    const r = await deps.read('/api/units/detail', { unitId: id });
    if (!r.ok) return fromRead(r, 'unit');
    const v = obj(r.value);
    const u = obj(v.unit);
    return {
      ...base, type: 'unit', number: hit?.label || [str(u.propertyName), str(u.unitNumber)].filter(Boolean).join(' ') || id,
      page: o + FETCH_SPECS.unit.page(id), data: v,
      refs: documentRefs(arr(v.documents), { name: ['name', 'fileName'], mime: ['mimeType'], size: ['byteSize'] }),
    };
  }
  if (kind === 'maintenance') {
    const [r, files] = await Promise.all([deps.read('/api/maintenance/issues'), deps.read(`/api/maintenance/issues/${enc(id)}/documents`)]);
    if (!r.ok) return fromRead(r, 'maintenance job');
    const job = findById(r.value, id);
    if (!job) return notFound('maintenance job');
    return {
      ...base, type: 'maintenance_job', number: str(job.title) || hit?.label || id, page: o + FETCH_SPECS.maintenance.page(id), data: job,
      refs: files.ok ? documentRefs(arr(obj(files.value).data), { name: ['fileName'], mime: ['mimeType'], size: ['byteSize'] }) : [],
      filesError: files.ok ? null : filesRefused(files, "job's photos and documents"),
    };
  }
  if (kind === 'owner') {
    const [r, files] = await Promise.all([deps.read('/api/owners', { id }), deps.read('/api/owner/documents', { ownerId: id })]);
    if (!r.ok) return fromRead(r, 'owner');
    const v = r.value;
    const one = findById(v, id) ?? obj(v);
    return {
      ...base, type: 'owner', number: str(one.displayName ?? one.name) || hit?.label || id, page: o + FETCH_SPECS.owner.page(id), data: v,
      // The files staff shared with the owner (the owner portal, viewed as the owner: Finance).
      refs: files.ok ? documentRefs(arr(obj(files.value).data).filter(f => str(f.type) !== 'statement'), { name: ['title'], mime: [], size: [] }) : [],
      filesError: files.ok ? null : filesRefused(files, 'files shared with this owner (they need Finance access)'),
      notes: ['Owner statements: get_document "<owner name> YYYY-MM", or owner_statement_summary {owner}.'],
    };
  }
  if (kind === 'guest') {
    const r = await deps.read(`/api/guests/${enc(id)}`);
    if (!r.ok) return fromRead(r, 'guest');
    return { ...base, type: 'guest', number: hit?.label || id, page: o + FETCH_SPECS.guest.page(id), data: r.value, notes: ['A guest has no files of their own; their reservations do (get_document with the reservation reference).'] };
  }
  if (kind === 'building') {
    const r = await deps.read('/api/properties');
    if (!r.ok) return fromRead(r, 'building');
    const b = findById(r.value, id);
    if (!b) return notFound('building');
    return { ...base, type: 'building', number: str(b.name) || hit?.label || id, page: o + FETCH_SPECS.building.page(id), data: b, notes: ["A building's files are on its units (get_document with the unit)."] };
  }
  if (hit) {
    return {
      ...base, type: kind, number: hit.label || id, page: hit.target ? o + hit.target : o, data: { label: hit.label, details: hit.sub, date: hit.date || null },
      notes: [`A ${kind.replace(/_/g, ' ')} is a supply chain record: its details, printout and attachments are on its own screen (the page link).`],
    };
  }
  return refusal(`get_document cannot open a ${kind.replace(/_/g, ' ')} by id. Give its number instead.`, 400, 'unknown kind');
}

/** A guest invoice or official receipt by its number (finance), from the Guest documents list. */
export async function openGuestDocument(deps: GetDocumentDeps, number: string): Promise<Opened | null> {
  const r = await deps.read('/api/guest-documents', { q: number, pageSize: 5 });
  if (!r.ok) return null;
  const d = arr(obj(r.value).data).find(x => sameNumber(x.docNo, number));
  if (!d) return null;
  const { pdf: _printPath, ...row } = d;
  const rid = str(d.reservationId);
  const reservation = rid ? deps.origin + FETCH_SPECS.reservation.page(rid) : null;
  return {
    type: str(d.type) === 'receipt' ? 'official_receipt' : 'guest_invoice', number: str(d.docNo), page: reservation ?? deps.origin,
    data: { ...row, reservation }, refs: [], filesError: null, pdf: safeKeyPart(str(d.id)) ? { guestDoc: str(d.id) } : null, notes: [GUEST_DOC_NOTE],
  };
}

/** An owner statement by "<owner> YYYY-MM": the Statements list for that month, the row whose owner equals it. */
export async function findStatement(deps: GetDocumentDeps, number: string): Promise<string | null> {
  const s = statementName(number);
  if (!s) return null;
  const r = await deps.read('/api/statements', { period: s.period, q: s.owner, pageSize: 50 });
  if (!r.ok) return null;
  const rows = arr(obj(r.value).data).filter(x => sameNumber(x.ownerName, s.owner) && str(x.period) === s.period);
  return rows.length === 1 ? str(rows[0].id) : null;
}

/* ---------- the replies ---------- */

/** `<kind>:<recordId>:<fileKey>`: the owning record travels with the file, so get_file re-opens it first. */
export const fileIdOf = (kind: string, id: string, key: string): string => `${kind}:${id}:${key}`;

export function parseFileId(raw: string): { kind: string; id: string; key: string } | null {
  const m = /^([a-z_]{2,40}):([A-Za-z0-9._-]{1,100}):([a-z]{2,20}\/[A-Za-z0-9._-]{1,100})$/.exec(raw.trim());
  return m ? { kind: m[1], id: m[2], key: m[3] } : null;
}

/** A type from the file name, for a list row whose record does not keep one. */
const EXT_MIME: Record<string, string> = {
  pdf: 'application/pdf', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', heic: 'image/heic',
  mp4: 'video/mp4', mov: 'video/quicktime', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', xls: 'application/vnd.ms-excel',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', doc: 'application/msword', csv: 'text/csv', txt: 'text/plain', html: 'text/html', zip: 'application/zip',
};
export const mimeFromName = (name: string): string | null => EXT_MIME[(/\.([A-Za-z0-9]{1,5})$/.exec(name)?.[1] ?? '').toLowerCase()] ?? null;

/** Live test, 14 Dec 2026: a file list never answers a type or size of null. Rows whose record does not keep them
 *  (a statement's receipts, an expense's receipt, a guest document) are opened once as the person to measure them
 *  (at most FILL_MAX per reply, four at a time); the type falls back to the file name, then to a plain file. */
const FILL_MAX = 12;
export async function fillFileMeta(deps: Pick<GetDocumentDeps, 'fetchFile'>, refs: FileRef[]): Promise<void> {
  const todo = refs.filter(r => r.mimeType === null || r.size === null).slice(0, FILL_MAX);
  for (let i = 0; i < todo.length; i += 4) {
    await Promise.all(todo.slice(i, i + 4).map(async r => {
      const got = await deps.fetchFile(r.path).catch(() => null);
      if (!got || got.status !== 200) return;
      const ct = got.contentType.split(';')[0].trim().toLowerCase();
      if (r.mimeType === null && ct && ct !== 'application/octet-stream' && ct !== 'application/json') r.mimeType = ct;
      if (r.size === null) r.size = got.body.byteLength;
    }));
  }
  for (const r of refs) if (r.mimeType === null) r.mimeType = mimeFromName(r.name) ?? 'application/octet-stream';
}

const sizeKB = (n: number | null) => (n === null ? null : Math.max(1, Math.round(n / 1024)));

/** The JSON text, cut to fit: fewer rows per list first, then a hard cut. */
function fitText(build: (rows: number) => unknown): string {
  for (const rows of [30, 10, 3]) {
    const t = JSON.stringify(build(rows));
    if (t.length <= MAX_TEXT_CHARS) return t;
  }
  return JSON.stringify(build(1)).slice(0, MAX_TEXT_CHARS);
}

/** The record kind as get_file names it in a fileId (search's kind). */
const FILE_KIND: Record<string, string> = { owner_statement: 'statement', utility_bill: 'bill', maintenance_job: 'maintenance', cleaning_job: 'cleaning' };

type DocFile = { ok: true; bytes: Uint8Array; fileName: string; mimeType: string } | { ok: false; status: number; message: string; note: string };

/** The record's own document as the person: an owner statement's PDF, or a guest invoice / receipt's print-ready HTML. */
async function documentFile(deps: GetDocumentDeps, which: 'statement' | { guestDoc: string }, recordId: string, number: string): Promise<DocFile> {
  if (which === 'statement') return deps.statementPdf(recordId);
  const got = await deps.fetchFile(guestDocPath(which.guestDoc));
  if (got.status === 401 || got.status === 403) return { ok: false, status: got.status, message: 'Not available to your role: guest invoices and receipts are for people with Finance access.', note: 'no access' };
  if (got.status !== 200) return { ok: false, status: got.status, message: `The invoice or receipt could not be read (HTTP ${got.status}).`, note: `file ${got.status}` };
  return { ok: true, bytes: got.body, fileName: `${safeName(number || which.guestDoc)}.pdf`, mimeType: 'application/pdf' };
}

/** get_document: one record by its exact number, reference or name, as the person. */
export async function runGetDocument(deps: GetDocumentDeps, rawNumber: string, withFiles: boolean, part = 1): Promise<GetDocumentReply> {
  const number = rawNumber.trim().slice(0, 100);
  const target = `document:${number}`.slice(0, 200);
  const fail = (text: string, status: number, note: string): GetDocumentReply => ({ text, isError: true, status, note, target, attached: [] });
  if (!number) return fail('Give a number or a name: a reservation reference, a guest invoice or receipt number, a unit, an owner statement ("<owner> YYYY-MM"), or an id from search.', 400, 'invalid');

  let opened: Opened | Refusal | null = null;
  let recordId = '';
  const asId = parseFetchId(number);
  if (asId && (RECORD_KINDS.has(asId.kind) || ENGINE_DOCS[asId.kind])) {
    recordId = asId.rowId;
    opened = await openRecord(deps, asId.kind, asId.rowId, null);
  } else {
    const found = await deps.read('/api/search', { q: number.slice(0, 60) });
    if (!found.ok && found.status !== 401 && found.status !== 403) return fail(found.message, found.status, found.note);
    const { hit, exact, choices } = found.ok ? pickHit(found.value, number) : { hit: null, exact: [], choices: [] };
    if (hit) {
      recordId = hit.id;
      opened = await openRecord(deps, hit.kind, hit.id, hit);
    } else if (exact.length > 1) {
      return fail(`Several records are named exactly "${number}". Call get_document again with one of these ids: ${choices.join('; ')}.`, 409, 'several');
    } else {
      opened = await openGuestDocument(deps, number);
      if (!opened) {
        const sid = await findStatement(deps, number);
        if (sid) { recordId = sid; opened = await openRecord(deps, 'statement', sid, null); }
      }
      if (!opened) {
        if (!found.ok) return fail(found.message, found.status, found.note);
        return fail(`No record numbered or named exactly "${number}" that you can see.${choices.length ? ` Close matches (call get_document with the id): ${choices.join('; ')}.` : ''}`, 404, 'not found');
      }
    }
  }
  if ('refused' in opened) return fail(opened.refused.message, opened.refused.status, opened.refused.note);
  const rec = opened;

  const attached: FileItem[] = [];
  const notes = [...rec.notes];
  let pdf: Obj | null = null;
  let logNote = '';
  if (rec.pdf) {
    const got = await documentFile(deps, rec.pdf, recordId, rec.number);
    if (!got.ok) {
      if (got.status === 401 || got.status === 403) return fail(got.message, got.status, got.note);
      notes.push(got.message);
      logNote = got.note;
    } else {
      const uriId = rec.pdf === 'statement' ? recordId : rec.pdf.guestDoc;
      const fp = await filePart({
        bytes: got.bytes, fileName: got.fileName, mimeType: got.mimeType, uriKind: rec.pdf === 'statement' ? 'statement' : 'guest-document', uriId, part,
        callFor: k => `get_document {number: ${JSON.stringify(number)}, part: ${k}}`,
      });
      if (!fp.ok) return fail(fp.message, fp.status, 'file part');
      attached.push(fp.item);
      pdf = { ...fp.meta, attached: true };
      logNote = fp.note;
    }
  } else if (part !== 1) {
    return fail(`${rec.number} has no file of its own to send in parts; ask for get_document without part.`, 400, 'no parts');
  }

  const kindForFile = FILE_KIND[rec.type] ?? rec.type;
  if (withFiles) await fillFileMeta(deps, rec.refs);
  const files = rec.refs.map(f => ({ fileId: fileIdOf(kindForFile, recordId, f.key), name: safeName(f.name), mimeType: f.mimeType, sizeKB: sizeKB(f.size) }));
  if (withFiles && files.length) notes.push('Files are listed, not attached: call get_file {id: fileId} for the one the person wants.');
  const text = fitText(rows => ({
    type: rec.type, number: rec.number, page: rec.page, data: digest(rec.data, rows), pdf,
    ...(withFiles ? { files, ...(rec.filesError ? { filesError: rec.filesError } : {}) } : { files: `${files.length} listed when attachments is true` }),
    notes,
  }));
  return {
    text, isError: false, status: 200, note: [logNote, withFiles ? `files ${files.length}` : ''].filter(Boolean).join(' '),
    target: `${target} -> ${kindForFile}:${recordId || rec.number}`.slice(0, 200), attached,
  };
}

/** A text file (txt, eml, html, csv, json, xml, md, svg...) by its type or name: scrubbed WHOLE (credential fields,
 *  sign-in links; mcpAccess.ts scrubText) before it is split into parts, so a link cannot straddle two parts. An email
 *  (or any MIME text) has its base64 and quoted-printable text parts decoded, scrubbed and returned decoded (8bit,
 *  UTF-8); UTF-16 text (by its byte order mark) is scrubbed and kept UTF-16. Anything else (PDF, images, Office
 *  files) passes as it is: binary uploads are not scanned for links (a known limit). Security review, 14 Dec 2026. */
const TEXT_MIME = /^(text\/|message\/rfc822|application\/(json|xml|xhtml\+xml|csv|x-csv|ld\+json|javascript|rtf)|image\/svg\+xml)|\+(json|xml)$/i;
const TEXT_EXT = /\.(txt|text|eml|mbox|html?|xhtml|csv|tsv|json|xml|md|markdown|svg|log|ics|vcf|rtf|ya?ml)$/i;
export function isTextFile(mime: string, name: string): boolean {
  return TEXT_MIME.test(mime.split(';')[0].trim()) || TEXT_EXT.test(name.trim());
}

type Wide = { enc: 'utf-16le' | 'utf-16be'; bom: boolean };
/** UTF-16 by its byte order mark, or without one by the NUL pattern of mostly-ASCII text (every other byte 0). */
export function utf16(b: Uint8Array): Wide | null {
  if (b.length >= 2 && b[0] === 0xff && b[1] === 0xfe) return { enc: 'utf-16le', bom: true };
  if (b.length >= 2 && b[0] === 0xfe && b[1] === 0xff) return { enc: 'utf-16be', bom: true };
  const n = Math.min(b.length, 512) & ~1;
  if (n < 4) return null;
  let evenNul = 0, oddNul = 0;
  for (let i = 0; i < n; i += 2) { if (b[i] === 0) evenNul++; if (b[i + 1] === 0) oddNul++; }
  const pairs = n / 2;
  if (oddNul >= pairs * 0.6 && evenNul <= pairs * 0.1) return { enc: 'utf-16le', bom: false };
  if (evenNul >= pairs * 0.6 && oddNul <= pairs * 0.1) return { enc: 'utf-16be', bom: false };
  return null;
}

function encodeUtf16(text: string, w: Wide): Uint8Array {
  const head = w.bom ? 2 : 0;
  const out = new Uint8Array(head + text.length * 2);
  const le = w.enc === 'utf-16le';
  if (w.bom) { out[0] = le ? 0xff : 0xfe; out[1] = le ? 0xfe : 0xff; }
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    out[head + i * 2] = le ? c & 0xff : c >> 8;
    out[head + 1 + i * 2] = le ? c >> 8 : c & 0xff;
  }
  return out;
}

/** What get_file and get_pdf answer for a text file over MAX_SCRUB_CHARS: it is never sent unchecked. */
/** A MIME part that could not be decoded cleanly enough to check: its body is not sent. */
export const PART_WITHHELD = '(withheld: this part could not be checked for links)';
export const TEXT_TOO_LARGE = 'This text file is too large to check for links, so it is not sent here; open it in The Conts.';

/** The file scrubbed, or null when it is a text file too large to check (TEXT_TOO_LARGE): never sent unchecked. */
export function scrubTextFile(bytes: Uint8Array, mime: string, name: string): Uint8Array | null {
  if (!isTextFile(mime, name)) return bytes;
  // UTF-8 is at most 4 bytes and UTF-16 2 bytes a character; checked again on the decoded text.
  if (bytes.length > MAX_SCRUB_CHARS * 4) return null;
  const wide = utf16(bytes);
  const text = new TextDecoder(wide?.enc ?? 'utf-8', { fatal: false, ignoreBOM: !wide?.bom }).decode(bytes);
  if (text.length > MAX_SCRUB_CHARS) return null;
  const mbox = /\.mbox$/i.test(name.trim()) || /^application\/mbox/i.test(mime) || /^From \S+.*\r?\n[\w-]+:/.test(text.slice(0, 2000));
  const isMime = mbox || /^message\/rfc822/i.test(mime) || /\.eml$/i.test(name.trim()) || /^content-transfer-encoding:\s*(base64|quoted-printable)/im.test(text);
  const decoded = mbox ? scrubMbox(text) : isMime ? scrubMime(text) : text;
  const clean = scrubText(decoded);
  if (clean === TOO_LONG_WITHHELD || clean === JSON_TEXT_WITHHELD) return null;
  if (clean === text) return bytes;
  return wide ? encodeUtf16(clean, wide) : new TextEncoder().encode(clean);
}

/** An mbox: every message (each starts on a line "From ...") through scrubMime. */
export function scrubMbox(text: string): string {
  const starts = [...text.matchAll(/^From [^\r\n]*\r?\n/gm)].map(m => m.index!);
  if (!starts.length) return scrubMime(text);
  const out: string[] = [text.slice(0, starts[0])];
  starts.forEach((at, i) => {
    const msg = text.slice(at, starts[i + 1] ?? text.length);
    const line = /^From [^\r\n]*\r?\n/.exec(msg)![0];
    out.push(line + scrubMime(msg.slice(line.length)));
  });
  return out.join('');
}

/* ---------- MIME (emails) ---------- */

const header = (head: string, name: string): string => {
  const unfolded = head.replace(/\r?\n[ \t]+/g, ' ');
  return new RegExp(`^${name}:[ \\t]*(.*)$`, 'im').exec(unfolded)?.[1]?.trim() ?? '';
};
const param = (value: string, name: string): string =>
  new RegExp(`;\\s*${name}\\s*=\\s*(?:"([^"]*)"|([^;\\s]+))`, 'i').exec(value)?.slice(1).find(x => x !== undefined) ?? '';

/** Base64 by RFC 2045: characters outside the alphabet are skipped, the URL-safe "-" and "_" are read as "+" and "/",
 *  and "=" ends a quantum (the bit state resets and decoding goes on: data after a padded chunk is decoded too).
 *  `exact` is false when the body needed any of that: the caller then never passes the original encoded body on, since
 *  a mail client could read it differently. `broken` (a quantum of one character, which holds no byte): the part's
 *  body is withheld. */
function decodeBase64(body: string): { bytes: Uint8Array; exact: boolean; broken: boolean } {
  const map = new Int16Array(128).fill(-1);
  const abc = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  for (let i = 0; i < 64; i++) map[abc.charCodeAt(i)] = i;
  map[45] = 62; map[95] = 63; // URL-safe "-" and "_"
  const out = new Uint8Array(Math.floor((body.length * 3) / 4) + 3);
  let n = 0, acc = 0, bits = 0, quantum = 0, exact = true, broken = false, padded = false;
  for (let i = 0; i < body.length; i++) {
    const c = body.charCodeAt(i);
    if (c === 61) { // "=": the quantum ends
      if (quantum === 1) broken = true;
      if (quantum !== 0) padded = true;
      acc = 0; bits = 0; quantum = 0;
      continue;
    }
    const v = c < 128 ? map[c] : -1;
    if (v < 0) { if (c !== 10 && c !== 13 && c !== 32 && c !== 9) exact = false; continue; }
    if (c === 45 || c === 95 || padded) exact = false; // URL-safe, or data after a padded quantum
    acc = ((acc << 6) | v) & 0xffffff; bits += 6; quantum = (quantum + 1) % 4;
    if (bits >= 8) { bits -= 8; out[n++] = (acc >> bits) & 0xff; }
  }
  if (quantum === 1) broken = true;
  return { bytes: out.subarray(0, n), exact, broken };
}
function decodeQuotedPrintable(body: string): Uint8Array {
  // Into one Uint8Array (scrub-limits review): a byte per "=XX" or ASCII character, UTF-8 for anything else.
  const out = new Uint8Array(body.length * 3);
  const enc = new TextEncoder();
  let n = 0;
  const hexv = (c: number) => (c >= 48 && c <= 57 ? c - 48 : c >= 65 && c <= 70 ? c - 55 : c >= 97 && c <= 102 ? c - 87 : -1);
  for (let i = 0; i < body.length; i++) {
    const c = body.charCodeAt(i);
    if (c === 61) {
      // soft line break: "=" at the end of a line
      if (body.charCodeAt(i + 1) === 10) { i += 1; continue; }
      if (body.charCodeAt(i + 1) === 13 && body.charCodeAt(i + 2) === 10) { i += 2; continue; }
      const h = hexv(body.charCodeAt(i + 1)), l = hexv(body.charCodeAt(i + 2));
      if (h >= 0 && l >= 0) { out[n++] = (h << 4) | l; i += 2; continue; }
    }
    if (c < 0x80) { out[n++] = c; continue; }
    const cp = body.codePointAt(i)!;
    const r = enc.encodeInto(String.fromCodePoint(cp), out.subarray(n));
    n += r.written ?? 0;
    if (cp > 0xffff) i++;
  }
  return out.subarray(0, n);
}
function decodeCharset(bytes: Uint8Array, charset: string): string {
  try { return new TextDecoder(charset || 'utf-8', { fatal: false }).decode(bytes); } catch { return new TextDecoder('utf-8', { fatal: false }).decode(bytes); }
}

/** One MIME entity (headers, blank line, body) with its text parts decoded and scrubbed, depth-limited. A base64 or
 *  quoted-printable text part that changed is returned decoded: Content-Transfer-Encoding 8bit, charset utf-8. */
export function scrubMime(entity: string, depth = 0): string {
  if (depth > 8) return entity;
  const split = /\r?\n\r?\n/.exec(entity);
  if (!split) return entity;
  const head = entity.slice(0, split.index);
  const sep = split[0];
  const body = entity.slice(split.index + sep.length);
  const ctype = header(head, 'content-type');
  const cte = header(head, 'content-transfer-encoding').toLowerCase();
  const boundary = param(ctype, 'boundary');
  if (/^multipart\//i.test(ctype) && boundary) {
    const delim = `--${boundary}`;
    const pieces = body.split(delim);
    // pieces[0] is the preamble; each later piece starts after a delimiter ("--" after the last one closes it).
    return head + sep + pieces.map((piece, i) => {
      if (i === 0 || piece.startsWith('--')) return piece;
      const lead = /^[ \t]*\r?\n/.exec(piece)?.[0] ?? '';
      const tail = /\r?\n$/.exec(piece)?.[0] ?? '';
      const inner = piece.slice(lead.length, piece.length - tail.length);
      return lead + scrubMime(inner, depth + 1) + tail;
    }).join(delim);
  }
  if (/^message\/rfc822/i.test(ctype) && cte !== 'base64' && cte !== 'quoted-printable') return head + sep + scrubMime(body, depth + 1);
  // A text part by its type, or by its file name (Content-Disposition filename=, Content-Type name=): notes.txt sent
  // as application/octet-stream is still text.
  const fileName = param(header(head, 'content-disposition'), 'filename') || param(ctype, 'name');
  const isText = !ctype || /^(text\/|message\/)/i.test(ctype) || (!!fileName && TEXT_EXT.test(fileName));
  if (!isText || (cte !== 'base64' && cte !== 'quoted-printable')) return entity;
  const b64 = cte === 'base64' ? decodeBase64(body) : null;
  const bytes = b64 ? b64.bytes : decodeQuotedPrintable(body);
  const decoded = decodeCharset(bytes, param(ctype, 'charset'));
  const inner = /^message\/rfc822/i.test(ctype) ? scrubMime(decoded, depth + 1) : decoded;
  const clean = b64?.broken ? PART_WITHHELD : scrubText(inner);
  // A base64 body that needed leniency is never passed on as it came: what was checked is what is sent.
  if (clean === decoded && (!b64 || b64.exact)) return entity;
  const nl = sep.startsWith('\r') ? '\r\n' : '\n';
  const newHead = head
    .replace(/^(content-transfer-encoding:)[ \t]*[^\r\n]*/im, '$1 8bit')
    .replace(/(charset\s*=\s*)(?:"[^"]*"|[^;\s]+)/i, '$1utf-8');
  return newHead + sep + clean.replace(/\r?\n/g, nl) + (body.endsWith('\n') && !clean.endsWith('\n') ? nl : '');
}

/* ---------- the ERP's own exports and print pages ---------- */

/**
 * The file replies of the ERP's screens that belong to no one record (owner, 16 Dec 2026: "map the exports and PDFs
 * into get_file, as the person and with the same gates as the UI"): get_file {id: "report:<name>"} or
 * "report:<name>:<recordId>", with `filters` as the screen sends them. Each is the screen's own GET route, read in
 * process as the person: the route's own access check, company scope and row scope decide, exactly as on the screen,
 * and the read gate (mcpAccess.ts classifyPath) applies first. Text (CSV, a print-ready page) is checked for links
 * like every text file. A record's own files (documents/:id/download) are already get_document's file list. Not
 * here: the payouts bank file (full account numbers; blocked for AI reads) and attendance selfies (owner to decide).
 */
export interface ReportFile {
  /** The route; `:id` is the record id from the fileId. */
  readonly path: string;
  readonly fileName: string;
  readonly label: string;
  /** Filters the screen sends, passed on as they are (the route reads and checks them). */
  readonly filters: readonly string[];
  /** Fixed query the screen adds (the table's Export: export=1). */
  readonly fixed?: Readonly<Record<string, string>>;
  /** What the file holds that a reading masks for some roles: a file cannot be masked column by column, so without it
   *  the file is not given (mcpRedact.ts). */
  readonly holds: readonly (keyof Sees)[];
}
export const REPORT_FILES: Readonly<Record<string, ReportFile>> = {
  reservations: { path: '/api/reservations/export', holds: ['money', 'guestContact'], fileName: 'reservations.csv', label: 'Reservations list as CSV (the list\'s tab (view), to-do card, filters and searches)', filters: ['view', 'todo', 'q', 'ref', 'guest', 'unit', 'channel', 'stay', 'gross', 'status', 'ch', 'building', 'st', 'country', 'from', 'to', 'cancelledFrom', 'cancelledTo', 'sort'] },
  expenses_report: { path: '/api/expenses/report', holds: ['money'], fileName: 'expenses-report.csv', label: 'Expenses report as CSV', filters: ['month', 'category', 'building', 'unit', 'owner', 'q', 'unitId', 'period'] },
  expenses: { path: '/api/finance/expenses', holds: ['money'], fileName: 'expenses.json', label: 'Expenses table export (every row, as the table\'s Export reads it)', filters: ['month', 'category', 'building', 'unit', 'owner', 'q', 'sort', 'view'], fixed: { export: '1' } },
  service_prices: { path: '/api/operations/service-prices/export', holds: ['money'], fileName: 'service-prices.csv', label: 'Service items with today\'s prices as CSV', filters: ['domain'] },
  statement: { path: '/api/statements/pdf', holds: ['money'], fileName: 'owner-statement.html', label: 'Owner statement, print-ready (Save as PDF); get_document gives its PDF', filters: ['id'] },
  cleaning_invoice: { path: '/api/housekeeping/cleaning-invoices/:id/print', holds: ['money'], fileName: 'cleaning-invoice.pdf', label: 'Cleaning invoice to a client as PDF (or a payment\'s receipt with payment=)', filters: ['payment'], fixed: { format: 'pdf' } },
};

const REPORT_ID = /^report:([a-z_]{2,40})(?::([A-Za-z0-9._-]{1,100}))?$/;
const FILTER_VALUE = /^[^\u0000-\u001f]{0,200}$/;

/** The route address for a report fileId and its filters, or why not. */
export function reportPath(rawId: string, filters: unknown): { path: string; spec: ReportFile; name: string } | { error: string } {
  const m = REPORT_ID.exec(rawId.trim());
  const spec = m ? REPORT_FILES[m[1]] : undefined;
  if (!m || !spec) return { error: `Not a report get_file knows. Use one of: ${Object.keys(REPORT_FILES).map(k => `report:${k}${REPORT_FILES[k].path.includes(':id') ? ':<id>' : ''}`).join(', ')}.` };
  const id = m[2];
  if (spec.path.includes(':id') !== !!id) return { error: spec.path.includes(':id') ? `This one needs the record id: report:${m[1]}:<id>.` : `This one takes no record id: report:${m[1]}.` };
  const f = filters === undefined || filters === null ? {} : filters;
  if (typeof f !== 'object' || Array.isArray(f)) return { error: 'filters must be an object of name: value.' };
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(f as Record<string, unknown>)) {
    if (!spec.filters.includes(k)) return { error: `The filter "${k}" is not one this report takes (${spec.filters.join(', ') || 'none'}).` };
    if (!['string', 'number', 'boolean'].includes(typeof v) || !FILTER_VALUE.test(String(v))) return { error: `The filter "${k}" must be a short plain value.` };
    q.set(k, String(v));
  }
  for (const [k, v] of Object.entries(spec.fixed ?? {})) q.set(k, v);
  const path = spec.path.replace(':id', encodeURIComponent(id ?? ''));
  const qs = q.toString();
  return { path: qs ? `${path}?${qs}` : path, spec, name: id ? spec.fileName.replace(/^([^.]+)/, `$1-${id}`) : spec.fileName };
}

/** get_file for a report: the screen's own route as the person, the file itself in the reply. */
export async function runGetReport(deps: GetDocumentDeps, rawId: string, filters: unknown, part = 1): Promise<GetDocumentReply> {
  const fileId = rawId.trim().slice(0, 300);
  const target = `file:${fileId}`.slice(0, 200);
  const fail = (text: string, status: number, note: string): GetDocumentReply => ({ text, isError: true, status, note, target, attached: [] });
  const r = reportPath(fileId, filters);
  if ('error' in r) return fail(r.error, 400, 'bad report');
  const sees = await deps.sees();
  if (r.spec.holds.some(h => !sees[h])) return fail('This file holds amounts or guest contact details that are not shown to your role, so it is not given here.', 403, 'report masked');
  const got = await deps.fetchFile(r.path);
  if (got.status === 401 || got.status === 403 || got.status === 404) {
    return fail('Not available to your role: the ERP does not give this file to your account (or the record was not found).', got.status, `report ${got.status}`);
  }
  if (got.status !== 200) return fail(`The file could not be made (HTTP ${got.status}). Open it in The Conts.`, got.status, `report ${got.status}`);
  const served = (got.contentType.split(';')[0] || '').trim().toLowerCase();
  const mime = served && served !== 'application/octet-stream' ? served : mimeFromName(r.name) ?? 'application/octet-stream';
  const name = mime === 'text/html' ? r.name.replace(/\.[a-z]+$/, '.html') : mime === 'application/json' ? r.name.replace(/\.[a-z]+$/, '.json') : r.name;
  const scrubbed = scrubTextFile(got.body, mime, name);
  if (!scrubbed) return fail(TEXT_TOO_LARGE, 413, 'text too large');
  const fp = await filePart({
    bytes: scrubbed, fileName: name, mimeType: mime, uriKind: 'report', uriId: fileId.slice('report:'.length).replace(/[^A-Za-z0-9._-]/g, '_'), part,
    callFor: k => `get_file {id: ${JSON.stringify(fileId)}${filters && Object.keys(filters as object).length ? `, filters: ${JSON.stringify(filters)}` : ''}, part: ${k}}`,
  });
  if (!fp.ok) return fail(fp.message, fp.status, 'file part');
  return { text: JSON.stringify({ ...fp.meta, report: r.spec.label }), isError: false, status: 200, note: fp.note, target, attached: [fp.item] };
}

/** get_file: ONE file by the fileId get_document listed; the owning record is re-opened as the person first. The file
 *  itself comes back (mcpFileParts.ts), part `part` when it is over 10 MB. */
export async function runGetFile(deps: GetDocumentDeps, rawId: string, part = 1): Promise<GetDocumentReply> {
  const fileId = rawId.trim().slice(0, 300);
  const target = `file:${fileId}`.slice(0, 200);
  const fail = (text: string, status: number, note: string): GetDocumentReply => ({ text, isError: true, status, note, target, attached: [] });
  const parsed = parseFileId(fileId);
  if (!parsed) return fail('Use a fileId exactly as get_document listed it.', 400, 'bad id');
  const opened = await openRecord(deps, parsed.kind, parsed.id, null);
  if ('refused' in opened) return fail(opened.refused.message, opened.refused.status, opened.refused.note);
  const ref = opened.refs.find(f => f.key === parsed.key);
  if (!ref) return fail('That file is not on this record (or no longer is). Call get_document again for the current list.', 404, 'not listed');
  const got = await deps.fetchFile(ref.path);
  if (got.status === 401 || got.status === 403 || got.status === 404) {
    return fail('Not available to your role: the ERP does not open this file for your account (or it was removed).', got.status, `file ${got.status}`);
  }
  if (got.status !== 200) return fail(`The file could not be read (HTTP ${got.status}). Open it on the ERP page: ${opened.page}`, got.status, `file ${got.status}`);
  const served = (got.contentType.split(';')[0] || '').trim().toLowerCase();
  const mime = (served && served !== 'application/octet-stream' ? served : ref.mimeType?.toLowerCase()) || 'application/octet-stream';
  const scrubbed = scrubTextFile(got.body, mime, ref.name);
  if (!scrubbed) return fail(`${TEXT_TOO_LARGE} (${opened.page})`, 413, 'text too large');
  const fp = await filePart({
    bytes: scrubbed, fileName: ref.name, mimeType: mime, uriKind: parsed.kind, uriId: parsed.key.split('/')[1], part,
    callFor: k => `get_file {id: ${JSON.stringify(fileId)}, part: ${k}}`,
  });
  if (!fp.ok) return fail(fp.message, fp.status, 'file part');
  return { text: JSON.stringify(fp.meta), isError: false, status: 200, note: fp.note, target, attached: [fp.item] };
}
