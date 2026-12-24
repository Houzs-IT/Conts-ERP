import { describe, expect, it } from 'vitest';
import { writeFileSync } from 'node:fs';
import { purchaseOrderPdfBase64 } from './purchase-order-pdf';

const asItems = (rows: unknown[]) => rows as never;

const header = {
  po_number: '2990-PO-TEST-001',
  supplier_id: null,
  status: 'SUBMITTED',
  po_date: '2026-07-27',
  expected_at: '2026-08-22',
  currency: 'MYR',
  subtotal_sen: 207900,
  tax_sen: 0,
  total_sen: 207900,
  notes: 'From SOs: 2990-SO-2607-016',
  your_ref_no: '2990-SO-2607-016',
  purchase_location_name: 'KL',
  supplier: {
    code: '400-TEST',
    name: 'TEST SUPPLIER SDN. BHD.',
    address: '1 JALAN TEST, 47000 SUNGAI BULOH',
  },
} as never;

const sofaLine = (moduleId: string) => ({
  item_code: `XAMMAR-${moduleId}`,
  material_name: `SOFA XAMMAR ${moduleId}`,
  supplier_sku: `5531-${moduleId}`,
  qty: 1,
  unit_price_sen: 103950,
  line_total_sen: 103950,
  uom: 'UNIT',
  item_group: 'sofa',
  so_doc_no: '2990-SO-2607-016',
  variants: {},
});

describe('purchase-order-pdf sofa layout (reinstated 2026-07-27)', () => {
  it('draws the orientation schematic for a geometry-less sofa PO', async () => {
    const b64 = await purchaseOrderPdfBase64(
      header,
      asItems([sofaLine('2A(LHF)'), sofaLine('L(RHF)')]),
    );
    const pdf = Buffer.from(b64, 'base64');
    const raw = pdf.toString('latin1');
    expect(raw).toContain('Sofa layout');
    expect(raw).toContain('viewed from above');
    expect(raw).toContain('front faces the TV');
    expect(raw).not.toContain('LHF·RHF');
    expect(raw).toContain('2A\\(LHF\\)');
    expect(raw).toContain('L\\(RHF\\)');
    expect(raw).toContain('2990-SO-2607-016');
    if (process.env.SOFA_PDF_OUT) writeFileSync(process.env.SOFA_PDF_OUT, pdf);
  });

  it('captions a geometry sofa from its module codes, not a stale summary', async () => {
    const staleSummary = 'L(LHF) + 2A(RHF) · 24" · EZ/Colour KIV';
    const geoLine = (moduleId: string, x: number, cellIndex: number) => ({
      item_code: `SIYYP-${moduleId}`,
      material_name: `SOFA SIYYP ${moduleId}`,
      supplier_sku: `9053-${moduleId}`,
      qty: 1,
      unit_price_sen: 50000,
      line_total_sen: 50000,
      uom: 'UNIT',
      item_group: 'sofa',
      so_doc_no: '2990-SO-2608-040',
      variants: { x, y: 0, rot: 0, cellIndex, summary: staleSummary },
    });
    const b64 = await purchaseOrderPdfBase64(
      header,
      asItems([geoLine('L(LHF)', 0, 0), geoLine('1NA', 95, 1), geoLine('1A(P)(RHF)', 170, 2)]),
    );
    const raw = Buffer.from(b64, 'base64').toString('latin1');
    expect(raw).toContain('Sofa layout');
    expect(raw).toContain('1NA');
    expect(raw).toContain('1A\\(P\\)\\(RHF\\)');
    expect(raw).not.toContain('2A\\(RHF\\)');
  });

  it('draws nothing sofa-shaped for a non-sofa PO', async () => {
    const b64 = await purchaseOrderPdfBase64(header, asItems([{
      item_code: 'ANGGN-FIRM-K',
      material_name: '2990 ANGGN-FIRM MATTRESS (183X190X35CM)',
      supplier_sku: 'NF-ANGGN-K',
      qty: 1,
      unit_price_sen: 127000,
      line_total_sen: 127000,
      uom: 'UNIT',
      item_group: 'mattress',
      so_doc_no: null,
      variants: {},
    }]));
    const raw = Buffer.from(b64, 'base64').toString('latin1');
    expect(raw).not.toContain('Sofa layout');
  });
});
