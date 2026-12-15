// Conts only (Dream Crafter AI Connector), PDF option (c), owner 13 Dec 2026: the engine draws document PDFs in the
// browser (jsPDF), so the server cannot make one. Instead, every time the screen prints, saves or previews a document
// PDF, it uploads that exact PDF in the background, and the connector returns the latest stored copy as the file itself.
//
// One copy per document (doc kind + number): a new print REPLACES the old one in storage, so the connector always
// answers with the latest print and storage stays one file per document. Each copy records the document's version
// (its updated_at) when it was drawn, who printed it, when, the company, the size and whether it may show cost.
//
// Both directions check the person through the document's OWN route (`open`). Uploading (independent review of
// 8cbe2dde, blocker 3) also needs edit access to that document (what its Print button needs on the screen), a version
// the server has seen (the updated_at the screen drew from, never newer than the server's), and the PDF must carry the
// document's number; a refused upload leaves the previous copy as it was, and every kept copy is audited. Fetching
// needs the copy's company among the person's companies and cost visibility when the copy may show cost (review 3).
// Storage and the document route are behind PdfCopyStore / open, so the Carres engine plugs in its own.

export type PdfCopyMeta = {
  docKind: string;
  docNumber: string;
  companyId: number | null;
  docVersion: string | null;
  printedById: number;
  printedByName: string;
  printedAt: string;
  sizeBytes: number;
  showsCost: boolean;
};

export interface PdfCopyStore {
  /** Replace the document's stored copy (bytes first, then the row, so a row never points at missing bytes). */
  put(meta: PdfCopyMeta, bytes: Uint8Array): Promise<void>;
  meta(docKind: string, docNumber: string): Promise<PdfCopyMeta | null>;
  bytes(meta: PdfCopyMeta): Promise<Uint8Array | null>;
}

/** The document as the person's own route opens it now, or why it cannot be opened. */
export type Opened = { ok: true; kind: string; number: string; version: string | null } | { ok: false; status: number; reason: string };

export const PDF_COPY_MAX_BYTES = 15 * 1024 * 1024;

/** Supplier-price documents: their PDF always shows cost, whatever the screen says. */
const COST_PDF_KINDS = new Set(["purchase_order", "grn", "purchase_invoice"]);

/** The document's version as its route returns it: updated_at on the record or its header. */
export function docVersionOf(v: unknown): string | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  for (const holder of [o, o.header, o.order, o.data, o.invoice, o.record]) {
    if (holder && typeof holder === "object") {
      const u = (holder as Record<string, unknown>).updated_at ?? (holder as Record<string, unknown>).updatedAt;
      if (typeof u === "string" && u) return u;
    }
  }
  return null;
}

/** "13 Dec 2026, 4:05 pm" in Malaysia time (MYT, UTC+8). */
export function mytTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return `${new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kuala_Lumpur", day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", hour12: true }).format(d)} MYT`;
}

const isPdf = (b: Uint8Array): boolean => b.length > 4 && b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46; // %PDF

export type Accepted = { ok: true; meta: PdfCopyMeta } | { ok: false; status: number; reason: string };

/** A PDF the screen just printed: stored as the document's latest copy when the person may open that document. */
export async function acceptPdfCopy(x: {
  store: PdfCopyStore;
  open: (number: string) => Promise<Opened>;
  /** Whether this person may edit / print this kind of document (the gate its Print button sits behind). Any error
   *  must come back as false. */
  mayPrint: (kind: string) => boolean | Promise<boolean>;
  number: string;
  bytes: Uint8Array;
  /** The document's updated_at the screen drew the PDF from (null when the screen did not have one). */
  renderedVersion: string | null;
  person: { id: number; name: string };
  companyId: number | null;
  now: Date;
  /** Writes the audit row of a kept copy. Must not throw. */
  audit: (meta: PdfCopyMeta) => Promise<void>;
}): Promise<Accepted> {
  if (x.bytes.byteLength === 0 || x.bytes.byteLength > PDF_COPY_MAX_BYTES) return { ok: false, status: 413, reason: "The PDF is empty or over 15 MB." };
  if (!isPdf(x.bytes)) return { ok: false, status: 415, reason: "That is not a PDF." };
  const doc = await x.open(x.number);
  if (!doc.ok) return { ok: false, status: doc.status, reason: doc.reason };
  if (SCAN_CODE_PDF_KINDS.has(doc.kind)) return { ok: false, status: 403, reason: COPY_SCAN_CODE_REFUSED };
  if (!(await x.mayPrint(doc.kind))) return { ok: false, status: 403, reason: "Only someone who may edit and print this document can keep its PDF." };
  if (x.renderedVersion && doc.version && Date.parse(x.renderedVersion) > Date.parse(doc.version)) {
    return { ok: false, status: 409, reason: "The PDF says it was drawn from a version newer than the document has." };
  }
  if (!(await pdfMentions(x.bytes, doc.number))) return { ok: false, status: 422, reason: `The PDF does not carry the document number ${doc.number}.` };
  const meta: PdfCopyMeta = {
    docKind: doc.kind,
    docNumber: doc.number,
    companyId: x.companyId,
    docVersion: x.renderedVersion,
    printedById: x.person.id,
    printedByName: x.person.name.slice(0, 120),
    printedAt: x.now.toISOString(),
    sizeBytes: x.bytes.byteLength,
    showsCost: COST_PDF_KINDS.has(doc.kind),
  };
  await x.store.put(meta, x.bytes);
  await x.audit(meta);
  return { ok: true, meta };
}

const latin1 = (b: Uint8Array): string => {
  let out = "";
  for (let i = 0; i < b.length; i += 8192) out += String.fromCharCode(...b.subarray(i, i + 8192));
  return out;
};

/** Most inflated bytes read across one PDF's streams (a decompression bomb stops here, re-review of c86e7181). */
export const INFLATE_BUDGET_BYTES = 30 * 1024 * 1024;

/** The inflated bytes of one stream, at most `budget` of them: reading stops (and the stream is cancelled) the moment
 *  the budget is spent, so a small stream that inflates to gigabytes costs no more than the budget. Some runtimes
 *  throw on the end-of-line a PDF puts before "endstream" (or on a damaged tail), so what was inflated before an
 *  error still counts. */
async function inflate(b: Uint8Array, budget: number): Promise<{ bytes: Uint8Array; spent: number; capped: boolean }> {
  let end = b.length;
  while (end > 0 && (b[end - 1] === 0x0a || b[end - 1] === 0x0d)) end -= 1;
  const parts: Uint8Array[] = [];
  let spent = 0;
  let capped = false;
  try {
    const reader = new Blob([b.subarray(0, end)]).stream().pipeThrough(new DecompressionStream("deflate")).getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      const room = budget - spent;
      parts.push(value.byteLength > room ? value.subarray(0, room) : value);
      spent += Math.min(value.byteLength, room);
      if (spent >= budget) {
        capped = true;
        await reader.cancel().catch(() => undefined);
        break;
      }
    }
  } catch {
    /* keep what was inflated before the error */
  }
  const out = new Uint8Array(spent);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.byteLength;
  }
  return { bytes: out, spent, capped };
}

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The number as a whole token: not a longer number that starts or ends with it ("...-006" is not in "...-0061"). */
export const mentionsToken = (text: string, number: string): boolean =>
  new RegExp(`(?<![A-Za-z0-9_-])${escapeRe(number)}(?![A-Za-z0-9])`).test(text);

/**
 * Whether the PDF carries the document number as a whole token: in its plain text or metadata (jsPDF writes text and
 * the document title uncompressed; the screen sets the title to the number), else inside its compressed streams (a
 * PDF merged with stored attachments). At most 200 streams and INFLATE_BUDGET_BYTES of inflated bytes are read.
 */
export async function pdfMentions(bytes: Uint8Array, number: string, budget = INFLATE_BUDGET_BYTES): Promise<boolean> {
  const raw = latin1(bytes);
  if (mentionsToken(raw, number)) return true;
  const re = /stream\r?\n/g;
  let m: RegExpExecArray | null;
  let n = 0;
  let left = budget;
  while ((m = re.exec(raw)) && n < 200 && left > 0) {
    const start = m.index + m[0].length;
    const end = raw.indexOf("endstream", start);
    if (end < 0) break;
    n += 1;
    const r = await inflate(bytes.subarray(start, end), left);
    left -= r.spent;
    if (r.spent && mentionsToken(latin1(r.bytes), number)) return true;
    if (r.capped) break;
    re.lastIndex = end;
  }
  return false;
}

export type Served =
  | { ok: true; meta: PdfCopyMeta; bytes: Uint8Array; current: boolean | null; notice: string }
  | { ok: false; status: number; reason: string; none?: boolean };

export const NO_COPY_YET =
  "No PDF has been printed for this document yet. Printing it once in Dream Crafter ERP (Print, Save or Preview on its page) makes it available here.";
export const COPY_COST_REFUSED =
  "The stored PDF of this document shows cost or supplier prices, which your role does not see in Dream Crafter ERP, and a PDF cannot be stripped of them.";
/** Documents whose printed PDF carries a public scan code (review of #1712): a delivery order's print has the driver's
 *  QR, /d/<token>, which opens and advances the delivery with no sign-in (/api/public/do-scan/:token/advance). Of the
 *  printed documents kept here (SO, PO, SI, DO, GRN, PI: engine/frontend/src/lib/printedPdfArchive.ts) only the
 *  delivery order's generator draws one (vendor/scm/lib/delivery-order-pdf.ts); the run's packing list also carries a
 *  scan code but has no document number and is never kept. */
export const SCAN_CODE_PDF_KINDS: ReadonlySet<string> = new Set(["delivery_order"]);
export const COPY_SCAN_CODE_REFUSED =
  "This document carries a driver scan code, so it is not shared with the AI app. Open it in Dream Crafter ERP.";
export const COPY_COMPANY_REFUSED = "The stored PDF belongs to a company you do not have access to.";

/** The latest stored PDF of a document, for a person who may open that document now and may see what it shows. */
export async function servePdfCopy(x: {
  store: PdfCopyStore;
  open: (number: string) => Promise<Opened>;
  number: string;
  sight: { finance: boolean; productCost: boolean };
  allowedCompanyIds: number[] | null;
}): Promise<Served> {
  const doc = await x.open(x.number);
  if (!doc.ok) return { ok: false, status: doc.status, reason: doc.reason };
  if (SCAN_CODE_PDF_KINDS.has(doc.kind)) return { ok: false, status: 403, reason: COPY_SCAN_CODE_REFUSED };
  const meta = await x.store.meta(doc.kind, doc.number);
  if (!meta) return { ok: false, status: 404, reason: NO_COPY_YET, none: true };
  if (meta.companyId !== null && x.allowedCompanyIds && !x.allowedCompanyIds.includes(meta.companyId)) return { ok: false, status: 403, reason: COPY_COMPANY_REFUSED };
  if (meta.showsCost && !x.sight.finance && !x.sight.productCost) return { ok: false, status: 403, reason: COPY_COST_REFUSED };
  const bytes = await x.store.bytes(meta);
  if (!bytes) return { ok: false, status: 404, reason: NO_COPY_YET, none: true };
  const current = meta.docVersion && doc.version ? meta.docVersion === doc.version : null;
  const printed = `Printed on ${mytTime(meta.printedAt)} by ${meta.printedByName}`;
  const notice =
    current === false
      ? `${printed}; the document was changed after that, print again for the current version.`
      : current === null
        ? `${printed}; whether the document changed since could not be told.`
        : `${printed}; the document has not changed since.`;
  return { ok: true, meta, bytes, current, notice };
}
