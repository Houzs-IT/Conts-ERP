import type { DocFile, DocType } from '../../../components/doc-attachments/docAttachmentsApi';
import type { PhotoGroup } from './pdf-item-photos';

const ATTACHMENT_KEY = 'attachment:';
const attachmentKey = (f: DocFile) => `${ATTACHMENT_KEY}${f.id}`;

export const isAttachmentKey = (key: string): boolean => key.startsWith(ATTACHMENT_KEY);

export interface DocPdfPhotos {
  lineKeys: (lineId: string | null | undefined) => string[];
  documentGroups: PhotoGroup[];
  readBlob: (key: string) => Promise<Blob>;
}

const NONE: DocPdfPhotos = {
  lineKeys: () => [],
  documentGroups: [],
  readBlob: () => Promise.reject(new Error('no_document')),
};

export async function loadDocPdfPhotos(type: DocType, id: string | null | undefined): Promise<DocPdfPhotos> {
  if (!id) return NONE;
  try {
    const { fetchDocFileBlob, listDocFiles } = await import('../../../components/doc-attachments/docAttachmentsApi');
    const r = await listDocFiles(type, id);
    const byLine = new Map<string, string[]>();
    for (const line of r.lines ?? []) {
      const keys = line.files.filter((f) => f.kind === 'image').map(attachmentKey);
      if (keys.length) byLine.set(line.id, keys);
    }
    const images = (r.files ?? []).filter((f) => f.kind === 'image');
    const group = (chip: string, files: DocFile[]): PhotoGroup[] =>
      files.length ? [{ chip, code: '', photoKeys: files.map(attachmentKey), document: true }] : [];
    return {
      lineKeys: (lineId) => byLine.get(lineId ?? '') ?? [],
      documentGroups: [
        ...group('Document', images.filter((f) => f.source !== 'pod')),
        ...group(type === 'goods_received' ? 'Proof of receipt' : 'Proof of delivery', images.filter((f) => f.source === 'pod')),
      ],
      readBlob: (key) => fetchDocFileBlob(type, id, key.slice(ATTACHMENT_KEY.length)),
    };
  } catch {
    return NONE;
  }
}
