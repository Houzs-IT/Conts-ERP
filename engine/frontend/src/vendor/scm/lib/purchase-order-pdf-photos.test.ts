import { describe, expect, it, vi, beforeAll } from 'vitest';
import { readFileSync, writeFileSync } from 'node:fs';
import { Blob as NodeBlob } from 'node:buffer';

const TINY_JPEG_B64 = '/9j/4AAQSkZJRgABAQEAYABgAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwcJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPDIzNP/AABEIAAEAAQMBIgACEQEDEQH/xAAfAAABBQEBAQEBAQAAAAAAAAAAAQIDBAUGBwgJCgv/xAC1EAACAQMDAgQDBQUEBAAAAX0BAgMABBEFEiExQQYTUWEHInEUMoGRoQgjQrHBFVLR8CQzYnKCCQoLhcYGRomJygkKDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/9oADAMBAAIRAxEAPwD3+iiigD//2Q==';

const PHOTO_KEY = 'so-items/HC-SO-013422/376d3ab1-a904-4464-b439-4b4e56a89970/ac-919030-1.jpg';

let jpeg: Buffer;
let dataUrl: string;

vi.mock('./sales-order-queries', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  fetchPoItemPhotoBlob: async (_poId: string, _itemId: string, key: string) => {
    if (key.endsWith('.thumb')) throw new Error('404');
    return new NodeBlob([jpeg], { type: 'image/jpeg' }) as unknown as Blob;
  },
  loadSofaCompartmentArtForPrint: async () => new Map(),
}));

beforeAll(() => {
  jpeg = process.env.PHOTO_PDF_SRC
    ? readFileSync(process.env.PHOTO_PDF_SRC)
    : Buffer.from(TINY_JPEG_B64, 'base64');
  dataUrl = `data:image/jpeg;base64,${jpeg.toString('base64')}`;

  (globalThis as { createImageBitmap?: unknown }).createImageBitmap = async () => ({
    width: 600, height: 800, close() {},
  });
  const proto = globalThis.HTMLCanvasElement.prototype as unknown as Record<string, unknown>;
  proto.getContext = () => ({ fillStyle: '', fillRect() {}, drawImage() {} });
  proto.toDataURL = () => dataUrl;
});

type PoArgs = Parameters<typeof import('./purchase-order-pdf').purchaseOrderPdfBase64>;

const header: PoArgs[0] = {
  id: 'po-1',
  po_number: 'HC-PO-010148',
  supplier_id: null,
  status: 'SUBMITTED',
  po_date: '2026-09-07',
  expected_at: null,
  currency: 'MYR',
  subtotal_sen: 100000,
  tax_sen: 0,
  total_sen: 100000,
  notes: null,
  supplier: { code: '400-TEST', name: 'TEST SUPPLIER SDN. BHD.', address: '1 JALAN TEST' },
};

const line = (photos: string[]): PoArgs[1][number] => ({
  id: 'po-line-1',
  item_code: '9058-1A(LHF)',
  material_name: 'SOFA 9058 1A LHF',
  supplier_sku: 'HOK-9058-1A',
  qty: 1,
  unit_price_sen: 100000,
  line_total_sen: 100000,
  uom: 'UNIT',
  item_group: 'sofa',
  so_doc_no: 'HC-SO-013422',
  variants: {},
  photo_urls: photos,
});

const render = async (photos: string[]) => {
  const { purchaseOrderPdfBase64 } = await import('./purchase-order-pdf');
  const pdf = Buffer.from(await purchaseOrderPdfBase64(header, [line(photos)]), 'base64');
  return { pdf, raw: pdf.toString('latin1') };
};

describe('purchase-order-pdf — a line that carries a photo prints it', () => {
  it('puts the photograph and the ITEM PHOTOS block on the document', async () => {
    const { pdf, raw } = await render([PHOTO_KEY]);
    expect(raw).toContain('ITEM PHOTOS');
    expect(raw).toContain('HOK-9058-1A');
    expect(raw).toContain('/Subtype /Image');
    if (process.env.PHOTO_PDF_OUT) writeFileSync(process.env.PHOTO_PDF_OUT, pdf);
  });

  it('prints no photo block at all when the line carries no key', async () => {
    const { raw } = await render([]);
    expect(raw).not.toContain('ITEM PHOTOS');
    expect(raw.match(/\/Subtype \/Image/g)?.length ?? 0).toBeLessThanOrEqual(1);
  });
});
