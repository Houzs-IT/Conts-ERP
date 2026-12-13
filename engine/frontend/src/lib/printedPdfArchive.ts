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

/** Purchasing documents show supplier prices; the engine marks them as showing cost whatever this says. */
const COST_DOC = /-(PO|GRN|PI)-/;

export type ArchiveSend = (path: string, body: Blob) => Promise<unknown>;
const defaultSend: ArchiveSend = (path, body) => api.postBinary(path, body, 'application/pdf');

/** Starts the background upload of a printed document PDF. Returns at once; never throws. */
export function archivePrintedPdf(pdf: Blob | (() => Blob), fileName: string, send: ArchiveSend = defaultSend): void {
  const number = documentNumberOf(fileName);
  if (!number) return;
  setTimeout(() => {
    try {
      const blob = typeof pdf === 'function' ? pdf() : pdf;
      const q = new URLSearchParams({ number, ...(COST_DOC.test(number) ? { cost: '1' } : {}) });
      void send(`/api/doc-pdfs?${q.toString()}`, blob).catch(() => undefined);
    } catch {
      /* a copy not kept is not an error the person needs to see */
    }
  }, 0);
}
