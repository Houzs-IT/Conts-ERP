// A combined print numbers each document's own pages: the second PO used to start at "Page 3 of 4".
import { expect, it, vi } from 'vitest';
import type { jsPDF } from 'jspdf';

const saved: jsPDF[] = [];
vi.mock('../../../hooks/useBranding', () => ({ ensureBrandingForActiveCompany: async () => {} }));
vi.mock('./sales-order-queries', async (orig) => ({ ...(await orig<Record<string, unknown>>()), loadSofaCompartmentArtForPrint: async () => new Map() }));
vi.mock('./pdf-common', async (orig) => ({ ...(await orig<Record<string, unknown>>()), deliverPdf: (doc: jsPDF) => { saved.push(doc); } }));

import { generateCombinedPurchaseOrderPdf } from './purchase-order-pdf';
import { generateCombinedProductionOrderPdf } from './production-order-pdf';

const order = (id: string) => ({
  header: {
    id, po_number: id, supplier_id: null, status: 'SUBMITTED', po_date: '2026-12-01', expected_at: null, currency: 'MYR',
    subtotal_sen: 0, tax_sen: 0, total_sen: 0, notes: null, purchase_location_name: 'MAIN', supplier: { code: 'S-1', name: 'Sample Supplier' },
  },
  items: Array.from({ length: 40 }, (_, i) => ({
    id: `${id}-${i}`, item_code: `ITEM-${i}`, material_name: 'Sample', supplier_sku: null, qty: 1, unit_price_sen: 0, line_total_sen: 0,
    uom: 'UNIT', item_group: 'others', variants: {}, delivery_date: null,
  })),
});

const pageLabels = (doc: jsPDF): string[] => {
  const raw = new TextDecoder('latin1').decode(doc.output('arraybuffer'));
  return [...raw.matchAll(/\((?:[^()]*· |[^()]*\xb7 )?(Page \d+ of [^\s()]+)/g)].map((m) => m[1]!);
};

it.each([
  ['purchase orders', generateCombinedPurchaseOrderPdf],
  ['production orders', generateCombinedProductionOrderPdf],
])('%s printed together', async (_name, print) => {
  saved.length = 0;
  await print([order('PO-A'), order('PO-B')]);
  const labels = pageLabels(saved[0]!);
  const perOrder = saved[0]!.getNumberOfPages() / 2;
  expect(perOrder).toBeGreaterThan(1);
  expect(labels.filter((l) => l === `Page 1 of ${perOrder}`)).toHaveLength(2);
  expect(new Set(labels)).toEqual(new Set(Array.from({ length: perOrder }, (_, i) => `Page ${i + 1} of ${perOrder}`)));
});
