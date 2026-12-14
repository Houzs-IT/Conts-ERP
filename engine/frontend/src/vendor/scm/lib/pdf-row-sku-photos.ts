import type { CellHookData } from 'jspdf-autotable';
import { resolveApiAssetUrl } from '../../../components/scm-v2/PhotoGallery';
import { correlatedFetch } from '../../../lib/requestCorrelation';
import { loadSkuPhotoThumbUrl } from './mfg-products-queries';
import type { PdfPhotoImage } from './pdf-item-photos';

export const ROW_PHOTO_MM = 14;
const ROW_PHOTO_GAP_MM = 2;
export const ROW_PHOTO_PX = 400;

type RowPhotoDoc = {
  addImage(dataUrl: string, format: string, x: number, y: number, w: number, h: number): unknown;
};

async function fetchRowSkuPhoto(
  itemCode: string,
  toImage: (blob: Blob) => Promise<PdfPhotoImage | null>,
): Promise<PdfPhotoImage | null> {
  try {
    const thumbUrl = await loadSkuPhotoThumbUrl(itemCode);
    if (!thumbUrl) return null;
    const response = await correlatedFetch(resolveApiAssetUrl(thumbUrl));
    if (!response.ok) return null;
    return await toImage(await response.blob());
  } catch {
    return null;
  }
}

export async function loadRowSkuPhotos(
  itemCodes: readonly string[],
  toImage: (blob: Blob) => Promise<PdfPhotoImage | null>,
): Promise<Map<string, PdfPhotoImage>> {
  const uniqueCodes = [...new Set(itemCodes.map((itemCode) => itemCode.trim()).filter(Boolean))];
  const photos = await Promise.all(uniqueCodes.map((itemCode) => fetchRowSkuPhoto(itemCode, toImage)));
  const photosByCode = new Map<string, PdfPhotoImage>();
  uniqueCodes.forEach((itemCode, codeIndex) => {
    const photo = photos[codeIndex];
    if (photo) photosByCode.set(itemCode, photo);
  });
  return photosByCode;
}

export function rowSkuPhotoHooks(
  doc: RowPhotoDoc,
  photoColumnIndex: number,
  photoForRow: (rowIndex: number) => PdfPhotoImage | undefined,
): { didParseCell: (hook: CellHookData) => void; didDrawCell: (hook: CellHookData) => void } {
  const isPhotoCell = (hook: CellHookData): boolean =>
    hook.section === 'body' && hook.column.index === photoColumnIndex && photoForRow(hook.row.index) !== undefined;
  return {
    didParseCell: (hook) => {
      if (!isPhotoCell(hook)) return;
      const cell = hook.cell;
      cell.styles.cellPadding = {
        top: cell.padding('top'),
        right: cell.padding('right'),
        bottom: cell.padding('bottom'),
        left: cell.padding('left') + ROW_PHOTO_MM + ROW_PHOTO_GAP_MM,
      };
      cell.styles.minCellHeight = Math.max(
        cell.styles.minCellHeight,
        ROW_PHOTO_MM + cell.padding('top') + cell.padding('bottom'),
      );
    },
    didDrawCell: (hook) => {
      const photo = isPhotoCell(hook) ? photoForRow(hook.row.index) : undefined;
      if (!photo) return;
      const cell = hook.cell;
      const photoX = cell.x + cell.padding('left') - ROW_PHOTO_MM - ROW_PHOTO_GAP_MM;
      doc.addImage(photo.dataUrl, photo.format, photoX, cell.y + cell.padding('top'), ROW_PHOTO_MM, ROW_PHOTO_MM);
    },
  };
}
