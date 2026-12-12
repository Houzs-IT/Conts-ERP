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
 *                          notes}; an owner statement's PDF (the Owners page's generator, run on the server) as an
 *                          embedded resource. Uploaded files are only LISTED.
 *   get_file {id}          fileId = "<kind>:<recordId>:<fileKey>". Re-opens that record as the person, rebuilds its
 *                          file list, serves the file only when it is on that list, through the route the page opens it
 *                          with (GET /api/documents/:id/download), as the person. Image -> image item; anything else ->
 *                          embedded resource with its real type; always a 15-minute link; over 15 MB the link only.
 */
import { FETCH_SPECS, findById, parseFetchId } from './mcpQuick';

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

/** The text part's cap (mcpServer.ts MAX_RESULT_CHARS); embedded PDFs and files are outside it. */
export const MAX_TEXT_CHARS = 100_000;
/** A string in `data` longer than this is cut. */
export const MAX_STRING_CHARS = 2000;
/** The largest PDF get_document embeds; a bigger one is its download link only. */
export const PDF_EMBED_MAX_BYTES = 8 * 1024 * 1024;
/** get_file embeds a file up to this size; a bigger one is its download link only. */
export const FILE_EMBED_MAX_BYTES = 15 * 1024 * 1024;

export type ResourceItem = { type: 'resource'; resource: { uri: string; mimeType: string; blob: string } };
export type ImageItem = { type: 'image'; data: string; mimeType: string };

export type DocRead = { ok: true; status: number; value: unknown } | { ok: false; status: number; message: string; note: string };
export type FetchedFile = { status: number; contentType: string; body: Uint8Array };
export type StatementPdf =
  | { ok: true; bytes: Uint8Array; fileName: string; url: string; expiresAt: string }
  | { ok: false; refused: boolean; status: number; message: string; note: string; url?: string };

export interface GetDocumentDeps {
  origin: string;
  read(path: string, query?: Record<string, unknown>): Promise<DocRead>;
  /** One file through the ERP route, as the person; the raw status, type and bytes. */
  fetchFile(path: string): Promise<FetchedFile>;
  /** An owner statement's PDF (get_pdf's), with its 15-minute link. */
  statementPdf(id: string): Promise<StatementPdf>;
  /** The bytes behind a 15-minute signed link, or null when file storage is not set up. */
  store(bytes: Uint8Array, contentType: string, name: string): Promise<{ url: string; expiresAt: string } | null>;
}

export type GetDocumentReply = { text: string; isError: boolean; status: number; note: string; target: string; attached: Array<ImageItem | ResourceItem> };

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
  .map(h => ({ kind: str(h.kind), id: str(h.id), label: str(h.label), ref: str(h.ref), sub: str(h.sub), date: str(h.date ?? h.checkIn).slice(0, 10), target: str(h.target) }));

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
const safeKeyPart = (s: string) => /^[A-Za-z0-9._-]{1,100}$/.test(s);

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

type Opened = { type: string; number: string; page: string; data: unknown; refs: FileRef[]; filesError: string | null; notes: string[]; pdf: 'statement' | null };
type Refusal = { refused: { message: string; status: number; note: string } };
const refusal = (message: string, status: number, note: string): Refusal => ({ refused: { message, status, note } });
const notFound = (what: string): Refusal => refusal(`That ${what} was not found, or your account cannot see it.`, 404, 'not found');
const fromRead = (r: Extract<DocRead, { ok: false }>, what: string): Refusal => refusal(r.status === 404 ? `That ${what} was not found, or your account cannot see it.` : r.message, r.status, r.note);
const filesRefused = (r: Extract<DocRead, { ok: false }>, what: string): string => (r.status === 401 || r.status === 403 ? `Your account cannot open the ${what}.` : `The ${what} could not be read: ${r.message}`);

const GUEST_DOC_NOTE = 'Guest invoices and receipts are print pages made in the browser (the ERP has no server PDF for them): open the link while signed in to the ERP and press Print / Save as PDF.';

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
    const v = obj(r.value);
    const printPages = arr(v.documents).map(d => ({
      type: str(d.type) === 'receipt' ? 'Official receipt' : str(d.type) === 'invoice' ? 'Guest invoice' : str(d.typeLabel) || 'Document',
      number: str(d.docNo), status: d.voidedAt ? 'void' : 'issued', printPage: o + (str(d.pdf) || `/api/guest-documents/${enc(str(d.id))}/pdf`),
    }));
    return {
      ...base, type: 'reservation', number: str(v.externalRef) || hit?.ref || id, page: o + FETCH_SPECS.reservation.page(id),
      data: { ...v, guestDocuments: printPages },
      notes: printPages.length ? [GUEST_DOC_NOTE] : ['A reservation has no PDF or uploaded files of its own. No guest invoice or receipt is listed for it (none issued, or your role does not see them).'],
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
async function openGuestDocument(deps: GetDocumentDeps, number: string): Promise<Opened | null> {
  const r = await deps.read('/api/guest-documents', { q: number, pageSize: 5 });
  if (!r.ok) return null;
  const d = arr(obj(r.value).data).find(x => sameNumber(x.docNo, number));
  if (!d) return null;
  const printPage = deps.origin + (str(d.pdf) || `/api/guest-documents/${enc(str(d.id))}/pdf`);
  const rid = str(d.reservationId);
  return {
    type: str(d.type) === 'receipt' ? 'official_receipt' : 'guest_invoice', number: str(d.docNo), page: printPage,
    data: { ...d, printPage, reservation: rid ? deps.origin + FETCH_SPECS.reservation.page(rid) : null },
    refs: [], filesError: null, pdf: null, notes: [GUEST_DOC_NOTE],
  };
}

/** An owner statement by "<owner> YYYY-MM": the Statements list for that month, the row whose owner equals it. */
async function findStatement(deps: GetDocumentDeps, number: string): Promise<string | null> {
  const s = statementName(number);
  if (!s) return null;
  const r = await deps.read('/api/statements', { period: s.period, q: s.owner, pageSize: 50 });
  if (!r.ok) return null;
  const rows = arr(obj(r.value).data).filter(x => sameNumber(x.ownerName, s.owner) && str(x.period) === s.period);
  return rows.length === 1 ? str(rows[0].id) : null;
}

/* ---------- the replies ---------- */

function base64(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

/** `<kind>:<recordId>:<fileKey>`: the owning record travels with the file, so get_file re-opens it first. */
export const fileIdOf = (kind: string, id: string, key: string): string => `${kind}:${id}:${key}`;

export function parseFileId(raw: string): { kind: string; id: string; key: string } | null {
  const m = /^([a-z_]{2,40}):([A-Za-z0-9._-]{1,100}):([a-z]{2,20}\/[A-Za-z0-9._-]{1,100})$/.exec(raw.trim());
  return m ? { kind: m[1], id: m[2], key: m[3] } : null;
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

/** get_document: one record by its exact number, reference or name, as the person. */
export async function runGetDocument(deps: GetDocumentDeps, rawNumber: string, withFiles: boolean): Promise<GetDocumentReply> {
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

  const attached: Array<ImageItem | ResourceItem> = [];
  const notes = [...rec.notes];
  let pdf: Obj | null = null;
  let logNote = '';
  if (rec.pdf === 'statement') {
    const p = await deps.statementPdf(recordId);
    if (p.ok) {
      const fits = p.bytes.byteLength <= PDF_EMBED_MAX_BYTES;
      if (fits) attached.push({ type: 'resource', resource: { uri: p.url, mimeType: 'application/pdf', blob: base64(p.bytes) } });
      pdf = { filename: p.fileName, downloadUrl: p.url, expiresAt: p.expiresAt, embedded: fits };
      if (!fits) notes.push('The PDF is too large to put in this reply: use its download link (15 minutes).');
      logNote = `pdf ${p.bytes.byteLength}B`;
    } else if (p.refused) {
      return fail(p.message, p.status, p.note);
    } else {
      pdf = p.url ? { printPage: p.url } : null;
      notes.push(p.message);
      logNote = p.note;
    }
  }

  const kindForFile = FILE_KIND[rec.type] ?? rec.type;
  const files = rec.refs.map(f => ({ fileId: fileIdOf(kindForFile, recordId, f.key), name: f.name, mimeType: f.mimeType, sizeKB: sizeKB(f.size) }));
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

const EMBEDDABLE_IMAGE = /^image\/(?:jpeg|png|webp|gif)$/;

/** get_file: ONE file by the fileId get_document listed; the owning record is re-opened as the person first. */
export async function runGetFile(deps: GetDocumentDeps, rawId: string): Promise<GetDocumentReply> {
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
  const stored = await deps.store(got.body, mime, ref.name);
  const fits = got.body.byteLength <= FILE_EMBED_MAX_BYTES;
  const uri = stored?.url ?? deps.origin + ref.path;
  const attached: Array<ImageItem | ResourceItem> = !fits ? []
    : EMBEDDABLE_IMAGE.test(mime) ? [{ type: 'image', data: base64(got.body), mimeType: mime }]
      : [{ type: 'resource', resource: { uri, mimeType: mime, blob: base64(got.body) } }];
  const out = {
    name: ref.name, mimeType: mime, sizeKB: sizeKB(got.body.byteLength), downloadUrl: uri,
    ...(stored ? { expiresAt: stored.expiresAt } : { linkNote: 'This link opens only while signed in to the ERP (file storage for 15-minute links is not set up).' }),
    embedded: fits, ...(fits ? {} : { why: `Over ${FILE_EMBED_MAX_BYTES / 1024 / 1024} MB: use the download link.` }),
    record: opened.page,
  };
  return { text: JSON.stringify(out), isError: false, status: 200, note: `${mime} ${got.body.byteLength}B${fits ? '' : ' link-only'}`, target, attached };
}
