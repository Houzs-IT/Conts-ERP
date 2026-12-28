// A renovation PO line prints its category but not its room (owner, 24 Nov 2026), and its project when the PO is for several.
import { expect, it, vi } from 'vitest';
import { writeFileSync } from 'node:fs';
import type { RenoDocInfo } from './renovation-doc-print';
vi.mock('../../../hooks/useBranding', () => ({ ensureBrandingForActiveCompany: async () => {} }));
vi.mock('./sales-order-queries', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  loadSofaCompartmentArtForPrint: async () => new Map(),
}));
// Delivery is not what this test checks: without this mock jsdom's doc.save wrote a PDF file into the working folder
// and the printed-copy archive posted it to /api/doc-pdfs. A test never writes files or calls the server.
vi.mock('./pdf-common', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  deliverPdf: vi.fn(),
  deliverPdfBlob: vi.fn(),
}));

type PoArgs = Parameters<typeof import('./purchase-order-pdf').generatePurchaseOrderPdf>;

const HEADER: PoArgs[0] = {
  id: 'po-1', po_number: 'TC-PO-2611-014', supplier_id: null, status: 'SUBMITTED',
  po_date: '2026-11-24', expected_at: '2026-12-20', currency: 'MYR',
  subtotal_sen: 300000, tax_sen: 0, total_sen: 300000, notes: null,
  source_so_doc_no: 'TC-SO-2611-001', purchase_location_name: 'ON-SITE',
  supplier: { code: '400-B001', name: 'BUILT-IN WORKS SDN BHD' },
};
const CABINET: PoArgs[1][number] = {
  id: 'l1', line_no: 1, item_code: 'RN-KITCHEN_CABINET', material_name: 'Built-in - Kitchen cabinet',
  supplier_sku: 'RN-KITCHEN_CABINET', qty: 1, unit_price_sen: 300000, line_total_sen: 300000, uom: 'FT',
  item_group: 'renovation', variants: {}, notes: 'Tall cabinet, soft-close hinges', delivery_date: '2026-12-10', so_doc_no: 'TC-SO-2611-001',
};
const printed = async (items: PoArgs[1], renovation: RenoDocInfo): Promise<string> => {
  const { generatePurchaseOrderPdf } = await import('./purchase-order-pdf');
  let pdf = '';
  await generatePurchaseOrderPdf(HEADER, items, {
    renovation,
    appendAfter: async (doc) => {
      const bytes = Buffer.from(doc.output('arraybuffer'));
      if (process.env.PO_RENO_PDF_OUT) writeFileSync(process.env.PO_RENO_PDF_OUT, bytes);
      pdf = bytes.toString('latin1');
    },
  });
  return pdf;
};

it('prints the line category and no Room on a renovation PO', async () => {
  const pdf = await printed([CABINET], { ready: true, info: null, lines: { l1: { room: 'Common area', categoryGroup: 'BUILTIN', subCategory: '' } } });
  expect(pdf).toContain('(Built-in)');
  expect(pdf).toContain('Remark: Tall cabinet');
  expect(pdf).not.toContain('Room:');
  expect(pdf).not.toContain('Common area');
  expect(pdf).not.toContain('Delivery: ');
});

// chew, 16 Dec 2026: "per item line 可能多个project呢？"
it('names each line’s project when the PO is for several, and the PO’s once when it is for one', async () => {
  const info = { projectId: 7, projectCode: 'RN-2612-007', projectName: 'BLOSSOM', building: '', unitNo: '', soDocNos: [], poNumbers: [] };
  const line = (id: number, code: string, name: string) => ({ room: '', categoryGroup: '', subCategory: '', project: { id, code, name } });
  const items = [CABINET, { ...CABINET, id: 'l2', line_no: 2 }];
  const several = await printed(items, { ready: true, info, lines: { l1: line(7, 'RN-2612-007', 'BLOSSOM'), l2: line(8, 'RN-2612-008', 'CEDAR') } });
  expect(several).toContain('(Project: RN-2612-007');
  expect(several).toContain('(Project: RN-2612-008');
  expect(several).toContain('See each line');
  expect(several).not.toContain('Project ID');
  const one = await printed(items, { ready: true, info, lines: { l1: line(7, 'RN-2612-007', 'BLOSSOM'), l2: line(7, 'RN-2612-007', 'BLOSSOM') } });
  expect(one).toContain('Project ID');
  expect(one).not.toContain('(Project: RN-2612-007');
});

it('ends the file name with the project, and leaves it out when there is none or several', async () => {
  const { purchaseOrderFileName } = await import('./purchase-order-pdf');
  const po = { po_number: 'TC-PO-2612-240', revision: 0 };
  const line = (id: number) => ({ room: '', categoryGroup: '', subCategory: '', project: { id, code: null, name: null } });
  const info = { projectId: 9, projectCode: null, projectName: 'SO - ASTER HILL B16-15 MR LIMA', projectTitle: 'ASTER HILL B16-15', building: '', unitNo: '', soDocNos: [], poNumbers: [] };
  expect(purchaseOrderFileName(po, 'CRAFTED FLOORS SDN BHD', { ready: true, info, lines: { l1: line(9) } })).toBe('TC-PO-2612-240-CRAFTED FLOORS SDN BHD (ASTER HILL B16-15).pdf');
  expect(purchaseOrderFileName(po, 'CRAFTED FLOORS SDN BHD', { ready: true, info, lines: { l1: line(9), l2: line(8) } })).toBe('TC-PO-2612-240-CRAFTED FLOORS SDN BHD.pdf');
  expect(purchaseOrderFileName(po, 'CRAFTED FLOORS SDN BHD', null)).toBe('TC-PO-2612-240-CRAFTED FLOORS SDN BHD.pdf');
});
