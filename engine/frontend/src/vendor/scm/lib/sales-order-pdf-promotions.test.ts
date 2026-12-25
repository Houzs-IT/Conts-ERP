import { afterEach, describe, expect, test, vi } from 'vitest';

import { DEFAULT_BRANDING, clearBrandingLogoCache, setBrandingCache } from '../../../lib/branding';
import type { SoPdfOptions } from './sales-order-pdf';

type JsPdf = import('jspdf').jsPDF;

/* Each text drawn, with the page it was drawn on and its baseline in mm. */
function captureTextPages(doc: JsPdf): Array<{ text: string; page: number; topMm: number }> {
  const drawn: Array<{ text: string; page: number; topMm: number }> = [];
  const original = doc.text.bind(doc);
  vi.spyOn(doc, 'text').mockImplementation(((...args: Parameters<typeof doc.text>) => {
    const [value, , topMm] = args;
    const page = doc.getCurrentPageInfo().pageNumber;
    for (const line of Array.isArray(value) ? value.map(String) : [String(value)]) drawn.push({ text: line.trim(), page, topMm: Number(topMm) });
    return original(...args);
  }) as typeof doc.text);
  return drawn;
}

afterEach(() => {
  setBrandingCache({ ...DEFAULT_BRANDING }, 'HOUZS');
  clearBrandingLogoCache();
  vi.restoreAllMocks();
});

const FOOTER_TOP_MM = 290;
const TWO_PROMOTIONS = [{ text: 'Show room discount', color: '#ffe08a' }, { text: 'Free upgrade', color: null }];

async function printed(lineCount: number, opts: SoPdfOptions) {
  setBrandingCache({ ...DEFAULT_BRANDING, logoR2Key: '' }, 'HOUZS');
  const [{ jsPDF }, { default: autoTable }, { renderSalesOrderInto }] = await Promise.all([
    import('jspdf'),
    import('jspdf-autotable'),
    import('./sales-order-pdf'),
  ]);
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const drawn = captureTextPages(doc);
  const lines = Array.from({ length: lineCount }, (_, index) => ({
    id: `line-${index}`, item_group: 'RENOVATION', item_code: `RN-${index}`, description: `Work item ${index + 1}`,
    uom: 'UNIT', qty: 1, unit_price_sen: 100000, discount_sen: 0, total_sen: 100000, variants: null,
  }));
  await renderSalesOrderInto(doc, autoTable, {
    doc_no: 'TC-QT-PR', so_date: '2026-12-23', status: 'RENO_CONFIRMED',
    debtor_code: 'C-1', debtor_name: 'Test Customer', agent: null,
    branding: null, venue: null, ref: null, po_doc_no: null, phone: null,
    address1: '1 Jalan Test', address2: null, address3: null, address4: null,
    mattress_sofa_sen: 0, bedframe_sen: 0, accessories_sen: 0, others_sen: 0,
    local_total_sen: lineCount * 100000, line_count: lineCount, currency: 'MYR', note: null, paid_sen_total: 0,
  }, lines, [], [], opts);
  return { drawn, pageCount: doc.getNumberOfPages() };
}

const pagesOf = (drawn: Array<{ text: string; page: number }>, text: string) =>
  [...new Set(drawn.filter((entry) => entry.text.includes(text)).map((entry) => entry.page))];

describe('sales order PDF: promotions', () => {
  test.each([2, 30, 60])('%i lines: promotions, the no-signature note and terms share the last page', async (lineCount) => {
    const { drawn, pageCount } = await printed(lineCount, { quotation: true, promoLines: TWO_PROMOTIONS });
    for (const text of ['PROMOTIONS', 'Show room discount', 'Free upgrade', 'computer-generated document', 'Terms & Conditions']) {
      expect(pagesOf(drawn, text)).toEqual([pageCount]);
    }
  });

  test('more promotions than one page holds: every one prints above the footer', async () => {
    const promoLines = Array.from({ length: 20 }, (_, index) => ({ text: `Offer ${index + 1}: ${'free upgrade on carpentry '.repeat(10)}` }));
    const { drawn, pageCount } = await printed(2, { quotation: true, promoLines });
    for (let index = 1; index <= promoLines.length; index += 1) expect(pagesOf(drawn, `Offer ${index}:`)).toHaveLength(1);
    expect(drawn.every((entry) => entry.topMm <= FOOTER_TOP_MM)).toBe(true);
    expect(pagesOf(drawn, 'computer-generated document')).toEqual([pageCount]);
    expect(pagesOf(drawn, 'Offer 20:')).toEqual([pageCount]);
  });

  test('blank promotion text prints no heading', async () => {
    const { drawn } = await printed(2, { promoLines: [{ text: '   ', color: '#ffe08a' }] });
    expect(pagesOf(drawn, 'PROMOTIONS')).toEqual([]);
  });

  test('a timetable prints no promotions', async () => {
    const { drawn } = await printed(2, { timetable: {}, promoLines: TWO_PROMOTIONS });
    expect(pagesOf(drawn, 'PROMOTIONS')).toEqual([]);
    expect(pagesOf(drawn, 'Show room discount')).toEqual([]);
  });
});
