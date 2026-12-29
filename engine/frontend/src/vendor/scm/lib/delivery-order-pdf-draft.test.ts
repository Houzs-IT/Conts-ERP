// A draft delivery order prints DRAFT across every page, so it cannot pass for the shipped one.
import { expect, it, vi } from 'vitest';
import type { jsPDF } from 'jspdf';

const saved: jsPDF[] = [];
vi.mock('../../../hooks/useBranding', () => ({ ensureBrandingForActiveCompany: async () => {} }));
vi.mock('./pdf-common', async (orig) => ({ ...(await orig<Record<string, unknown>>()), deliverPdf: (doc: jsPDF) => { saved.push(doc); } }));

import { generateCombinedDeliveryOrderPdf, generateDeliveryOrderPdf } from './delivery-order-pdf';

type Doc = Parameters<typeof generateCombinedDeliveryOrderPdf>[0][number];
const deliveryOrder = (status: string, lines: number): Doc => ({
  header: {
    id: `do-${status}`, do_number: `DO-${status.slice(0, 1)}`, status, do_date: '2026-12-01', debtor_name: 'Sample Customer', debtor_code: null, warehouse_id: null,
  } as Doc['header'],
  items: Array.from({ length: lines }, (_, i) => ({
    id: `${status}-${i}`, item_code: `ITEM-${i}`, description: 'Sample', qty: 1, m3_milli: null, unit_price_sen: 0, uom: 'UNIT', item_group: 'others', variants: {},
  })),
});
const marks = (doc: jsPDF): number => (new TextDecoder('latin1').decode(doc.output('arraybuffer')).match(/\(DRAFT\) Tj/g) ?? []).length;

it('marks every page of the draft and none of the delivered one printed with it', async () => {
  saved.length = 0;
  const draft = deliveryOrder('DRAFT', 80);
  await generateDeliveryOrderPdf(draft.header, draft.items);
  await generateCombinedDeliveryOrderPdf([draft, deliveryOrder('DELIVERED', 1)]);
  const [alone, together] = saved;
  const pages = alone!.getNumberOfPages();
  expect(pages).toBeGreaterThan(1);
  expect(marks(alone!)).toBe(pages);
  expect(together!.getNumberOfPages()).toBe(pages + 1);
  expect(marks(together!)).toBe(pages);
});
