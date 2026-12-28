import { api } from '../api/client';

export function documentNumberOf(fileName: string): string | null {
  const m = /^((?:[A-Z0-9]{1,6}-)?(?:SO|PO|SI|DO|GRN|PI)-\d{4}-\d{3,5}(?:_R\d{1,3})?)(?:-|\.pdf$)/i.exec(fileName.trim());
  return m ? m[1].toUpperCase() : null;
}

let renderedVersion: string | null = null;

export function noteRenderedFrom(header: unknown): void {
  const h = (header && typeof header === 'object' ? header : {}) as Record<string, unknown>;
  const u = h.updated_at ?? h.updatedAt;
  renderedVersion = typeof u === 'string' && u ? u : null;
}

export function markDocumentNumber(doc: { setProperties: (p: { subject?: string }) => unknown }, fileName: string): void {
  const number = documentNumberOf(fileName);
  if (number) doc.setProperties({ subject: number });
}

export type ArchiveSend = (path: string, body: Blob) => Promise<unknown>;
const defaultSend: ArchiveSend = (path, body) => api.postBinary(path, body, 'application/pdf');

export function archivePrintedPdf(pdf: Blob | (() => Blob), fileName: string, send: ArchiveSend = defaultSend): void {
  const version = renderedVersion;
  renderedVersion = null;
  const number = documentNumberOf(fileName);
  if (!number) return;
  setTimeout(() => {
    try {
      const blob = typeof pdf === 'function' ? pdf() : pdf;
      const q = new URLSearchParams({ number, ...(version ? { version } : {}) });
      void send(`/api/doc-pdfs?${q.toString()}`, blob).catch(() => undefined);
    } catch {
      /* a copy not kept is not an error the person needs to see */
    }
  }, 0);
}
