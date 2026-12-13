// Conts only (Dream Crafter AI Connector, ported from the Carres engine's carres/mcp/documents.ts): one record by its
// number, with the LIST of its files, and one file on demand.
//
// get_document {number}: the record search AS THE PERSON (./search-route.ts), an exact match only (case and spaces
// ignored), the record read through the route its screen uses, its key data, a printout where the server makes one,
// and the files its screen shows as {fileId, name, mimeType, sizeKB}, never their bytes.
// get_file {id}: the fileId carries its owning record (`<kind>:<recordId>:<fileKey>`). The record is opened again as the
// person, its files listed again, and only a file on that list is served, through the route the screen opens it with.
// The id alone is never trusted.
//
// Files: a transaction document's photos and documents are its "Photos and documents" panel (migration 0119,
// scm/routes/doc-attachments.ts), its lines' files included; a renovation project's are the roll-up of its documents'
// files (routes/renovationDocumentFiles.ts); a service case's are its attachments; a product's its model photos.
//
// PDFs: the engine draws every trading document's PDF in the browser (the screen's Print / PDF button); no route makes
// one on the server, so get_document answers with the screen's link for those and there is no get_pdf tool. Two
// printouts ARE made by the server, as HTML: a service case (customer copy) and a renovation project's delivery and
// completion note. They come back as that HTML file itself.
//
// Every file is in the reply itself, never a link, at most 10 MB a reply; a bigger one comes in parts (`part` 1..N,
// ./file-parts.ts). Nothing is stored for it.
import { filePart, partArg, type FileItem, type ImageItem, type ResourceItem } from "./file-parts";
import { arr, docTitle, fetchKind, obj, pickDateAmount, searchHits, str, typeWord, type SearchHit } from "./shape";

export type { FileItem, ImageItem, ResourceItem };

type Obj = Record<string, unknown>;

/** The cap on a reply's text part; attached images and files are not counted against it. */
export const MAX_TEXT_CHARS = 100_000;
export type FetchedFile = { status: number; contentType: string; body: Uint8Array };

const norm = (s: string): string => s.replace(/\s+/g, "").toUpperCase();

/** Kinds get_document opens besides the fetch kinds: a product (its photos). */
export const RECORD_TYPES = new Set(["product"]);
const openable = (kind: string): boolean => !!fetchKind(kind) || RECORD_TYPES.has(kind);

/**
 * The one search hit whose number, code or name is exactly `number` (case and spaces ignored), among the kinds
 * get_document can open. A near miss is never taken: the other hits come back as candidates to choose from.
 */
export function pickDocumentHit(searchBody: unknown, number: string): { hit: SearchHit | null; candidates: string[] } {
  const hits = searchHits(searchBody).filter((h) => openable(h.kind));
  const want = norm(number);
  const names = (h: SearchHit): string[] => [h.label, h.id, ...h.label.split(" · ")].map(norm);
  const exact = hits.filter((h) => names(h).includes(want));
  const same = exact.filter((h) => h.kind === exact[0]?.kind && h.id === exact[0]?.id);
  return {
    hit: exact.length > 0 && same.length === exact.length ? exact[0] : null,
    candidates: hits.slice(0, 10).map((h) => `${typeWord(h.kind)} ${h.label || h.id}`),
  };
}

const STATUS_KEYS = ["status", "doc_status", "state", "currentStage"];
const PARTY_KEYS = ["debtor_name", "customer_name", "party_name", "payee_name", "supplier_name", "name"];
const LINE_KEYS = ["items", "lines", "line_items"];
const LINE_SHOWN = 30;
const DATA_URL = /^data:(image\/[a-z0-9.+-]+);base64,([A-Za-z0-9+/=\s]+)$/i;

function header(detail: unknown): Obj {
  const top = obj(detail);
  const nested = Object.values(top).find((v) => v && typeof v === "object" && !Array.isArray(v));
  return nested ? obj(nested) : top;
}

function firstOf(level: Obj, keys: readonly string[]): string | null {
  for (const k of keys) {
    const v = str(level[k]);
    if (v) return v;
  }
  return null;
}

/** A value safe to put in the reply text: no data URL, no string over 2,000 characters. */
const textSafe = (v: string): string => (DATA_URL.test(v.trim()) ? "(image, listed in files)" : v.length > 2000 ? `${v.slice(0, 2000)}…` : v);

function lineOf(l: Obj): Obj {
  const out: Obj = {};
  const code = firstOf(l, ["item_code", "sku", "code", "account_code"]);
  const desc = firstOf(l, ["description", "material_name", "name"]);
  const qty = l.qty ?? l.qty_received ?? l.qty_returned ?? l.quantity;
  const sen = l.line_total_sen ?? l.total_sen ?? l.amount_sen;
  if (code) out.code = code;
  if (desc) out.description = textSafe(desc).slice(0, 160);
  if (qty != null && Number.isFinite(Number(qty))) out.qty = Number(qty);
  if (sen != null && Number.isFinite(Number(sen))) out.amountRM = Math.round(Number(sen)) / 100;
  return out;
}

/** A record's key data from its detail read: number, date, status, party, amount and its lines (at most 30). */
export function documentSummary(kind: string, rowId: string, detail: unknown): Obj {
  const top = obj(detail);
  const h = header(detail);
  const supplier = obj(h.supplier);
  const { date, amountRM } = pickDateAmount(detail);
  const lineArr = LINE_KEYS.map((k) => top[k] ?? h[k]).find(Array.isArray) as unknown[] | undefined;
  const lines = (lineArr ?? []).map(obj);
  const party = firstOf(h, PARTY_KEYS) ?? (str(supplier.name) || null);
  const out: Obj = {
    document: docTitle(kind, rowId, detail),
    type: kind,
    date,
    status: firstOf(h, STATUS_KEYS) ?? firstOf(top, STATUS_KEYS),
    party: party === null ? null : textSafe(party),
    amountRM,
    lineCount: lines.length,
    lines: lines.slice(0, LINE_SHOWN).map(lineOf),
  };
  if (lines.length > LINE_SHOWN) out.linesNote = `First ${LINE_SHOWN} of ${lines.length} lines; the page has them all.`;
  return out;
}

function fromBase64(b64: string): Uint8Array {
  const bin = atob(b64.replace(/\s+/g, ""));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** One file a record's screen shows: its key within the record, where it sits on the record, and the route (read as
 *  the person) that serves it, or its bytes when stored on the record itself. */
export type FileRef = { key: string; name: string; on: string | null; mimeType: string | null; size: number | null; path: string; inline?: FetchedFile };

const num = (v: unknown): number | null => (v != null && v !== "" && Number.isFinite(Number(v)) ? Number(v) : null);

/** One photos-and-documents entry (scm/lib/doc-attachments.ts DocFile) as a ref served by `fileRoute(id)`. */
function docFileRef(f: Obj, keyPrefix: string, on: string | null, fileRoute: (fileId: string) => string): FileRef | null {
  const id = str(f.id);
  if (!id) return null;
  const from = str(f.from);
  return {
    key: `${keyPrefix}${id}`,
    name: str(f.name) || `file-${id}`,
    on: [on, from ? `from ${from}` : ""].filter(Boolean).join(", ") || null,
    mimeType: str(f.mime) || null,
    size: num(f.size),
    path: fileRoute(id),
  };
}

const lineLabel = (l: Obj): string => [`line ${str(l.lineNo)}`, str(l.sku)].filter(Boolean).join(" ");

/** `GET <document>/:id/attachments` -> the document's own files, then each line's, as its panel shows them. */
export function attachmentRefs(docApi: string, body: unknown): FileRef[] {
  const route = (fileId: string) => `${docApi}/attachments/${encodeURIComponent(fileId)}`;
  const b = obj(body);
  const own = arr(b.files).map((f) => docFileRef(obj(f), "att/", null, route));
  const onLines = arr(b.lines).map(obj).flatMap((l) => arr(l.files).map((f) => docFileRef(obj(f), "att/", lineLabel(l), route)));
  return [...own, ...onLines].filter((r): r is FileRef => r !== null);
}

/** `GET /api/renovation/:id/document-files` -> every file on the project's documents, grouped by document. */
export function projectDocumentRefs(projectId: string, body: unknown): FileRef[] {
  const out: FileRef[] = [];
  for (const d of arr(obj(body).documents).map(obj)) {
    const type = str(d.type);
    const docId = str(d.id);
    if (!type || !docId) continue;
    const label = `${str(d.label) || typeWord(type)} ${str(d.no)}`.trim();
    const route = (fileId: string) => `/api/renovation/${encodeURIComponent(projectId)}/document-files/${encodeURIComponent(type)}/${encodeURIComponent(docId)}/${encodeURIComponent(fileId)}`;
    const prefix = `doc/${type}/${docId}/`;
    for (const f of arr(d.files)) {
      const r = docFileRef(obj(f), prefix, label, route);
      if (r) out.push(r);
    }
    for (const l of arr(d.lines).map(obj)) {
      for (const f of arr(l.files)) {
        const r = docFileRef(obj(f), prefix, `${label}, ${lineLabel(l)}`, route);
        if (r) out.push(r);
      }
    }
  }
  return out;
}

/** A service case's attachments, from its unredacted detail read, served by `GET /api/assr/attachments/<key>`. */
export function assrRefs(rawDetail: unknown): FileRef[] {
  return arr(obj(rawDetail).attachments)
    .map(obj)
    .filter((a) => str(a.r2_key) && !a.archived_at)
    .map((a) => ({
      key: `assr/${str(a.id) || str(a.r2_key)}`,
      name: str(a.file_name) || "attachment",
      on: str(a.category) || null,
      mimeType: str(a.content_type) || null,
      size: null,
      path: `/api/assr/attachments/${str(a.r2_key).split("/").map(encodeURIComponent).join("/")}`,
    }));
}

/** Images stored on the record itself as data URLs (a signature pad's capture), found anywhere in its detail read. */
export function inlineImageRefs(detail: unknown): FileRef[] {
  const out: FileRef[] = [];
  const walk = (v: unknown, key: string, depth: number): void => {
    if (depth > 6 || out.length >= 20) return;
    if (typeof v === "string") {
      const m = DATA_URL.exec(v.trim());
      if (!m) return;
      const body = fromBase64(m[2]);
      const mime = m[1].toLowerCase();
      out.push({ key: `inline/${out.length}`, name: key.replace(/_/g, " ").trim() || "image", on: null, mimeType: mime, size: body.byteLength, path: "", inline: { status: 200, contentType: mime, body } });
    } else if (Array.isArray(v)) v.forEach((x, i) => walk(x, `${key} ${i + 1}`, depth + 1));
    else if (v && typeof v === "object") for (const [k, x] of Object.entries(v as Obj)) walk(x, k, depth + 1);
  };
  walk(detail, "", 0);
  return out;
}

/** A product model's gallery (`GET /api/scm/product-models/:id/photos`), primary first, as the product page shows it. */
export function productPhotoRefs(code: string, body: unknown): FileRef[] {
  return arr(obj(body).photos)
    .map(obj)
    .filter((p) => str(p.url).startsWith("/api/"))
    .map((p, i) => ({ key: `photo/${str(p.id) || str(p.url)}`, name: `${code} photo ${i + 1}${p.is_primary ? " (main)" : ""}`, on: null, mimeType: null, size: null, path: str(p.url) }));
}

export type DocRead = { ok: true; status: number; value: unknown } | { ok: false; status: number; message: string; note: string };

/** Everything get_document / get_file read, each as the signed-in person (routes.ts binds them). */
export type GetDocumentDeps = {
  /** A record's screen, as a link a person can open. */
  link(enginePage: string): string;
  /** A read through readAs: the person's GET, the credential strip and the money strip. */
  read(path: string, query?: Record<string, unknown>): Promise<DocRead>;
  /** The same GET without the strips, used only to find files whose key the strip removes; never shown. */
  readRaw(path: string, query?: Record<string, unknown>): Promise<{ status: number; value: unknown }>;
  /** A server-printed HTML page, read as the person; its bytes only on HTTP 200. */
  printout(path: string): Promise<FetchedFile>;
  fetchFile(path: string): Promise<FetchedFile>;
};

export type GetDocumentReply = { text: string; isError: boolean; status: number; note: string; target: string; attached: FileItem[] };

/** The printouts the engine makes on the server (HTML). Every other record's PDF is drawn by its screen. */
const PRINTOUTS: Record<string, { path: (id: string) => string; title: string }> = {
  service_case: { path: (id) => `/api/assr-print/${encodeURIComponent(id)}?variant=customer`, title: "service case printout (customer copy)" },
  project: { path: (id) => `/api/renovation/${encodeURIComponent(id)}/pod/print`, title: "delivery and completion note" },
};
const printoutOf = (kind: string) => (Object.prototype.hasOwnProperty.call(PRINTOUTS, kind) ? PRINTOUTS[kind] : null);

const refusedMsg = (status: number, what: string, message: string): string => (status === 401 || status === 403 ? `no permission to the ${what}` : message);

async function recordRefs(deps: GetDocumentDeps, kind: string, id: string, detail: unknown): Promise<{ refs: FileRef[]; error: string | null }> {
  const refs: FileRef[] = [...inlineImageRefs(detail)];
  const spec = fetchKind(kind);
  if (spec?.files) {
    const docApi = spec.files(id);
    const list = await deps.read(`${docApi}/attachments`);
    if (list.ok) refs.push(...attachmentRefs(docApi, list.value));
    else return { refs, error: refusedMsg(list.status, "files", list.message) };
  }
  if (kind === "project") {
    const list = await deps.read(`/api/renovation/${encodeURIComponent(id)}/document-files`);
    if (list.ok) refs.push(...projectDocumentRefs(id, list.value));
    else return { refs, error: refusedMsg(list.status, "files", list.message) };
  }
  if (kind === "service_case") {
    const raw = await deps.readRaw(`/api/assr/${encodeURIComponent(id)}`);
    if (raw.status !== 200) return { refs, error: `files not readable (HTTP ${raw.status})` };
    refs.push(...assrRefs(raw.value));
  }
  return { refs, error: null };
}

type Opened = { out: Obj; page: string; printable: boolean; refs: () => Promise<{ refs: FileRef[]; error: string | null }> };
type Refusal = { refused: { message: string; status: number; note: string } };

const encSeg = encodeURIComponent;
const refusal = (message: string, status: number, note: string): Refusal => ({ refused: { message, status, note } });

/** The longest top-level array of a list reply (the products list's own key). */
const rowsOf = (body: unknown): Obj[] => {
  if (Array.isArray(body)) return body.map(obj);
  let best: unknown[] = [];
  for (const v of Object.values(obj(body))) if (Array.isArray(v) && v.length > best.length) best = v;
  return best.map(obj);
};

async function openProduct(deps: GetDocumentDeps, code: string): Promise<Opened | Refusal> {
  const list = await deps.read("/api/scm/mfg-products", { search: code });
  if (!list.ok) return refusal(list.message, list.status, list.note);
  const row = rowsOf(list.value).find((p) => norm(str(p.code)) === norm(code));
  if (!row) return refusal(`Product ${code} is not one you can open in Dream Crafter ERP.`, 404, "not found");
  const c = str(row.code);
  const modelId = str(row.model_id);
  return {
    out: { record: `Product ${c}`, type: "product", code: c, name: str(row.name) || null, category: str(row.category) || null, description: str(row.description) || null },
    page: deps.link(`/scm/products?focus=${encSeg(c)}`),
    printable: false,
    refs: async () => {
      if (!modelId) return { refs: [], error: null };
      const photos = await deps.read(`/api/scm/product-models/${encSeg(modelId)}/photos`);
      return photos.ok ? { refs: productPhotoRefs(c, photos.value), error: null } : { refs: [], error: refusedMsg(photos.status, "photos", photos.message) };
    },
  };
}

/** Opens one record as the person, through the reads its screen makes; a refused or missing read is passed through. */
export async function openRecord(deps: GetDocumentDeps, kind: string, id: string): Promise<Opened | Refusal> {
  if (kind === "product") return openProduct(deps, id);
  const spec = fetchKind(kind);
  if (!spec) return refusal(`A ${typeWord(kind).toLowerCase()} has no record to open here.`, 400, "");
  const seen = await deps.read(spec.api(id));
  if (!seen.ok) return refusal(seen.message, seen.status, seen.note);
  return { out: documentSummary(kind, id, seen.value), page: deps.link(spec.page(id)), printable: kind !== "supplier", refs: () => recordRefs(deps, kind, id, seen.value) };
}

/** `<kind>:<recordId>:<fileKey>`: the file's owning record travels with it, so get_file can re-open that record first. */
export const fileIdOf = (kind: string, id: string, key: string): string => `${kind}:${id}:${key}`;

export function parseFileId(fileId: string): { kind: string; id: string; key: string } | null {
  const a = fileId.indexOf(":");
  const b = a < 0 ? -1 : fileId.indexOf(":", a + 1);
  if (a <= 0 || b <= a + 1 || b === fileId.length - 1) return null;
  return { kind: fileId.slice(0, a), id: fileId.slice(a + 1, b), key: fileId.slice(b + 1) };
}

type PrintoutPart = { value: unknown; note: string; attached: FileItem[] };

async function printoutPart(deps: GetDocumentDeps, kind: string, id: string, page: string, part: number, number: string): Promise<PrintoutPart> {
  const p = printoutOf(kind);
  if (!p) {
    return { value: { serverPdf: false, page, howTo: "Dream Crafter ERP draws this PDF on its screen: open the page and press Print / PDF. The record's files are listed below." }, note: "pdf: browser only", attached: [] };
  }
  const r = await deps.printout(p.path(id));
  if (r.status !== 200 || !r.contentType.includes("text/html")) {
    return { value: { serverPdf: false, page, howTo: `The ${p.title} could not be made here (HTTP ${r.status}). Open the page and print there.` }, note: `printout HTTP ${r.status}`, attached: [] };
  }
  const sent = await filePart({ bytes: r.body, fileName: `${kind}-${id}-printout.html`, mimeType: "text/html", uriKind: kind, uriId: id, part, callFor: (k) => `get_document {number: "${number}", part: ${k}}` });
  if (!sent.ok) return { value: sent.message, note: "printout refused", attached: [] };
  return { value: { ...sent.meta, page, howTo: `The attached file is Dream Crafter ERP's own ${p.title} (HTML). Open it, then print or save as PDF.` }, note: sent.note, attached: [sent.item] };
}

/**
 * get_document: one record by its exact number, code or name: key data, the printout itself where the server makes
 * one (part `part` of it when over 10 MB), and the LIST of files its screen shows. The files themselves come one at a
 * time from get_file.
 */
export async function runGetDocument(deps: GetDocumentDeps, number: string, withFiles: boolean, partIn: unknown): Promise<GetDocumentReply> {
  const target = `document:${number}`.slice(0, 200);
  const fail = (msg: string, status: number, note: string): GetDocumentReply => ({ text: msg, isError: true, status, note, target, attached: [] });
  if (!number) return fail("Give a document number or a code, e.g. SO-2612-011.", 400, "");
  const part = partArg(partIn);
  if (part === null) return fail("part is a whole number from 1.", 400, "bad part");
  const found = await deps.read("/api/record-search", { q: number, limit: 51 });
  if (!found.ok) return fail(found.message, found.status, found.note);
  const { hit, candidates } = pickDocumentHit(found.value, number);
  if (!hit) {
    return fail(candidates.length ? `Nothing is numbered or named exactly "${number}". Close matches: ${candidates.join("; ")}.` : `Nothing numbered "${number}" that you can open.`, 404, "not found");
  }
  const opened = await openRecord(deps, hit.kind, hit.id);
  if ("refused" in opened) return fail(opened.refused.message, opened.refused.status, opened.refused.note);
  const out: Obj = { ...opened.out, page: opened.page };
  const notes: string[] = [];
  const attached: FileItem[] = [];
  if (opened.printable) {
    const p = await printoutPart(deps, hit.kind, hit.id, opened.page, part, number);
    out.pdf = p.value;
    attached.push(...p.attached);
    if (p.note) notes.push(p.note);
  }
  if (withFiles) {
    const { refs, error } = await opened.refs();
    out.files = refs.map((f) => ({ fileId: fileIdOf(hit.kind, hit.id, f.key), name: f.name, ...(f.on ? { on: f.on } : {}), mimeType: f.mimeType, sizeKB: f.size == null ? null : Math.max(1, Math.round(f.size / 1024)) }));
    if (error) out.filesError = error;
    if (refs.length) out.filesHowTo = "Call get_file {id: fileId} for the file the person wants; it comes back as the image or the file itself. A file over 10 MB comes in parts: get_file {id, part: 2} and so on.";
    notes.push(`files listed ${refs.length}`);
  }
  return { text: JSON.stringify(out).slice(0, MAX_TEXT_CHARS), isError: false, status: 200, note: notes.filter(Boolean).join(" "), target: `${target} -> ${hit.kind}:${hit.id}`.slice(0, 200), attached };
}

/**
 * get_file: ONE file by the fileId get_document listed. The owning record is re-opened as the person and its files
 * re-listed; only a file on that list is served, through the route the screen uses. The id alone is never trusted.
 * The reply carries the file itself; over 10 MB it comes in parts (`part` 1..N).
 */
export async function runGetFile(deps: GetDocumentDeps, fileId: string, partIn: unknown): Promise<GetDocumentReply> {
  const target = `file:${fileId}`.slice(0, 200);
  const fail = (msg: string, status: number, note: string): GetDocumentReply => ({ text: msg, isError: true, status, note, target, attached: [] });
  const parsed = parseFileId(fileId.trim());
  if (!parsed) return fail("Use a fileId exactly as get_document listed it.", 400, "bad id");
  const part = partArg(partIn);
  if (part === null) return fail("part is a whole number from 1.", 400, "bad part");
  const opened = await openRecord(deps, parsed.kind, parsed.id);
  if ("refused" in opened) return fail(opened.refused.message, opened.refused.status, opened.refused.note);
  const { refs } = await opened.refs();
  const ref = refs.find((f) => f.key === parsed.key);
  if (!ref) return fail("That file is not on this record (or no longer is). Call get_document again for the current list.", 404, "not listed");
  const got = ref.inline ?? (await deps.fetchFile(ref.path));
  if (got.status === 401 || got.status === 403) return fail("Not available to your role: you do not have permission for this file in Dream Crafter ERP.", got.status, "no permission");
  if (got.status !== 200) return fail(`The file could not be read (HTTP ${got.status}). Open it on the page: ${opened.page}`, got.status, `file HTTP ${got.status}`);
  const mime = (got.contentType.split(";")[0] || ref.mimeType || "application/octet-stream").trim().toLowerCase();
  const fileName = ref.inline ? `${ref.name}.${mime.split("/")[1] ?? "bin"}` : ref.name;
  const sent = await filePart({ bytes: got.body, fileName, mimeType: mime, uriKind: parsed.kind, uriId: parsed.id, part, callFor: (k) => `get_file {id: "${fileId.trim()}", part: ${k}}` });
  if (!sent.ok) return fail(sent.message, sent.status, `file ${got.body.byteLength}B refused`);
  return { text: JSON.stringify({ ...sent.meta, record: opened.page }), isError: false, status: 200, note: sent.note, target, attached: [sent.item] };
}
