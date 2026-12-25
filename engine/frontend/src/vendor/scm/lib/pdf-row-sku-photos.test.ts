import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CellHookData } from 'jspdf-autotable';
import type { PdfPhotoImage } from './pdf-item-photos';

const thumbUrlByCode = vi.hoisted(() => new Map<string, string | null>());

vi.mock('./mfg-products-queries', () => ({
  loadSkuPhotoThumbUrl: (itemCode: string) => Promise.resolve(thumbUrlByCode.get(itemCode) ?? null),
}));

const { ROW_PHOTO_MM, loadRowSkuPhotos, rowSkuPhotoHooks } = await import('./pdf-row-sku-photos');

const deskPhoto: PdfPhotoImage = { dataUrl: 'data:image/jpeg;base64,AAAA', format: 'JPEG', w: 400, h: 400 };

function photoCell(section: 'head' | 'body', columnIndex: number, rowIndex: number) {
  const padding = { top: 1.5, right: 1.5, bottom: 1.5, left: 1.5 };
  const cell = {
    x: 50, y: 80,
    styles: { cellPadding: padding as CellHookData['cell']['styles']['cellPadding'], minCellHeight: 0 },
    padding: (side: 'top' | 'right' | 'bottom' | 'left') => {
      const current = cell.styles.cellPadding as typeof padding;
      return current[side];
    },
  };
  return { section, column: { index: columnIndex }, row: { index: rowIndex }, cell } as unknown as CellHookData;
}

afterEach(() => {
  thumbUrlByCode.clear();
  vi.unstubAllGlobals();
});

describe('SKU photo inside a PO / DO row', () => {
  it('makes room left of the description and draws the photo there', () => {
    const addImage = vi.fn();
    const hooks = rowSkuPhotoHooks({ addImage }, 2, (rowIndex) => (rowIndex === 0 ? deskPhoto : undefined));
    const descCell = photoCell('body', 2, 0);
    hooks.didParseCell(descCell);
    expect(descCell.cell.padding('left')).toBeCloseTo(1.5 + ROW_PHOTO_MM + 2);
    expect(descCell.cell.styles.minCellHeight).toBeCloseTo(ROW_PHOTO_MM + 3);
    hooks.didDrawCell(descCell);
    expect(addImage).toHaveBeenCalledWith(deskPhoto.dataUrl, 'JPEG', 51.5, 81.5, ROW_PHOTO_MM, ROW_PHOTO_MM);
  });

  it('leaves rows without a photo, other columns and the header untouched', () => {
    const addImage = vi.fn();
    const hooks = rowSkuPhotoHooks({ addImage }, 2, (rowIndex) => (rowIndex === 0 ? deskPhoto : undefined));
    for (const untouchedCell of [photoCell('body', 2, 1), photoCell('body', 1, 0), photoCell('head', 2, 0)]) {
      hooks.didParseCell(untouchedCell);
      hooks.didDrawCell(untouchedCell);
      expect(untouchedCell.cell.padding('left')).toBe(1.5);
    }
    expect(addImage).not.toHaveBeenCalled();
  });

  it('loads one photo per SKU code and skips codes whose photo is missing or fails', async () => {
    thumbUrlByCode.set('FUR-HLM-122022', '/api/scm/mfg-products/p1/photo/desk.webp.thumb');
    thumbUrlByCode.set('FUR-HLM-655142', '/api/scm/mfg-products/p2/photo/chair.webp.thumb');
    const fetchMock = vi.fn((url: string) => Promise.resolve(
      url.includes('chair') ? new Response(null, { status: 404 }) : new Response(new Blob(['x'])),
    ));
    vi.stubGlobal('fetch', fetchMock);
    const photosByCode = await loadRowSkuPhotos(
      ['FUR-HLM-122022', 'FUR-HLM-122022 ', 'FUR-HLM-655142', 'BED-HKA-1013-Q'],
      () => Promise.resolve(deskPhoto),
    );
    expect([...photosByCode.keys()]).toEqual(['FUR-HLM-122022']);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
