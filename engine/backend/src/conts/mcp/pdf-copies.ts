// Conts only (Dream Crafter AI Connector), PDF option (c), owner 13 Dec 2026: the engine draws document PDFs in the
// browser (jsPDF), so the server cannot make one. Instead, every time the screen prints, saves or previews a document
// PDF, it uploads that exact PDF in the background, and the connector returns the latest stored copy as the file itself.
//
// One copy per document (doc kind + number): a new print REPLACES the old one in storage, so the connector always
// answers with the latest print and storage stays one file per document. Each copy records the document's version
// (its updated_at) when it was drawn, who printed it, when, the company, the size and whether it may show cost.
//
// Both directions check the person through the document's OWN route (`open`): uploading needs the person to be able to
// open that document now (so nobody can plant a PDF on a record they cannot see), and fetching needs the same, plus the
// copy's company among the person's companies, plus cost visibility when the copy may show cost (security review 3).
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
  number: string;
  bytes: Uint8Array;
  person: { id: number; name: string };
  companyId: number | null;
  showsCost: boolean;
  now: Date;
}): Promise<Accepted> {
  if (x.bytes.byteLength === 0 || x.bytes.byteLength > PDF_COPY_MAX_BYTES) return { ok: false, status: 413, reason: "The PDF is empty or over 15 MB." };
  if (!isPdf(x.bytes)) return { ok: false, status: 415, reason: "That is not a PDF." };
  const doc = await x.open(x.number);
  if (!doc.ok) return { ok: false, status: doc.status, reason: doc.reason };
  const meta: PdfCopyMeta = {
    docKind: doc.kind,
    docNumber: doc.number,
    companyId: x.companyId,
    docVersion: doc.version,
    printedById: x.person.id,
    printedByName: x.person.name.slice(0, 120),
    printedAt: x.now.toISOString(),
    sizeBytes: x.bytes.byteLength,
    showsCost: x.showsCost || COST_PDF_KINDS.has(doc.kind),
  };
  await x.store.put(meta, x.bytes);
  return { ok: true, meta };
}

export type Served =
  | { ok: true; meta: PdfCopyMeta; bytes: Uint8Array; current: boolean | null; notice: string }
  | { ok: false; status: number; reason: string; none?: boolean };

export const NO_COPY_YET =
  "No PDF has been printed for this document yet. Printing it once in Dream Crafter ERP (Print, Save or Preview on its page) makes it available here.";
export const COPY_COST_REFUSED =
  "The stored PDF of this document shows cost or supplier prices, which your role does not see in Dream Crafter ERP, and a PDF cannot be stripped of them.";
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
