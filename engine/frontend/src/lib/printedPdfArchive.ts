// Conts (Dream Crafter AI Connector), PDF option (c), owner 13 Dec 2026: every document PDF the screen prints, saves or
// previews is also sent, in the background, to the engine (POST /api/doc-pdfs), which keeps it as that document's
// latest copy so the AI connector can return the same PDF the person printed. Called from pdf-common.ts deliverPdf /
// deliverPdfBlob, the one exit every document PDF leaves through, so no generator needs its own call.
//
// The print itself never waits for this and never fails because of it: the upload starts after the current task,
// and any error is swallowed (a copy not kept only means the connector says "none printed yet").
import { api } from '../api/client';

/** The document number a PDF's file name starts with: "TC-SO-2612-006-ZZTEST Customer.pdf" -> "TC-SO-2612-006".
 *  Only the numbered document types the connector keeps copies of (SO, PO, SI, DO, GRN, PI); a list or a report
 *  ("sales-orders.pdf", "general-ledger-...pdf") is not a document and is not kept. */
export function documentNumberOf(fileName: string): string | null {
  const m = /^((?:[A-Z0-9]{1,6}-)?(?:SO|PO|SI|DO|GRN|PI)-\d{4}-\d{3,5}(?:_R\d{1,3})?)(?:-|\.pdf$)/i.exec(fileName.trim());
  return m ? m[1].toUpperCase() : null;
}

/** The updated_at of the document the next PDF is drawn from, set by the generator just before it delivers
 *  (noteRenderedFrom) and taken by the archive call that delivery makes. The engine keeps it as the copy's version, so
 *  "changed since it was printed" compares against what the screen actually drew (independent review of 8cbe2dde). */
let renderedVersion: string | null = null;

/** Called by a document generator with the header it drew from, right before deliverPdf. */
export function noteRenderedFrom(header: unknown): void {
  const h = (header && typeof header === 'object' ? header : {}) as Record<string, unknown>;
  const u = h.updated_at ?? h.updatedAt;
  renderedVersion = typeof u === 'string' && u ? u : null;
}

/** Writes the document number into the PDF's Subject (left as plain text in the file's Info dictionary), so the
 *  engine's "does this PDF carry the number" check also finds it when the page text is drawn in the CJK font, which
 *  jsPDF writes as glyph codes. Lists and reports are left alone. */
export function markDocumentNumber(doc: { setProperties: (p: { subject?: string }) => unknown }, fileName: string): void {
  const number = documentNumberOf(fileName);
  if (number) doc.setProperties({ subject: number });
}

export type ArchiveSend = (path: string, body: Blob) => Promise<unknown>;
const defaultSend: ArchiveSend = (path, body) => api.postBinary(path, body, 'application/pdf');

/** Starts the background upload of a printed document PDF. Returns at once; never throws. */
export function archivePrintedPdf(pdf: Blob | (() => Blob), fileName: string, send: ArchiveSend = defaultSend): void {
  // Taken now, synchronously inside the delivery, so a later print cannot pick up this one's version.
  const version = renderedVersion;
  renderedVersion = null;
  const number = documentNumberOf(fileName);
  if (!number) return;
  setTimeout(() => {
    try {
      const blob = typeof pdf === 'function' ? pdf() : pdf;
      // Whether the copy shows cost is decided by the engine from the document type alone.
      const q = new URLSearchParams({ number, ...(version ? { version } : {}) });
      void send(`/api/doc-pdfs?${q.toString()}`, blob).catch(() => undefined);
    } catch {
      /* a copy not kept is not an error the person needs to see */
    }
  }, 0);
}
