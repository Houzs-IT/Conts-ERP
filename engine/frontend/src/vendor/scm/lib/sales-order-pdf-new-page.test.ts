import { afterEach, describe, expect, test, vi } from 'vitest';

import { DEFAULT_BRANDING, clearBrandingLogoCache, setBrandingCache } from '../../../lib/branding';

type JsPdf = import('jspdf').jsPDF;

/* Each text drawn, with the page it was drawn on. */
function captureTextPages(doc: JsPdf): Array<{ text: string; page: number }> {
  const drawn: Array<{ text: string; page: number }> = [];
  const original = doc.text.bind(doc);
  vi.spyOn(doc, 'text').mockImplementation(((...args: Parameters<typeof doc.text>) => {
    const [value] = args;
    const page = doc.getCurrentPageInfo().pageNumber;
    for (const line of Array.isArray(value) ? value.map(String) : [String(value)]) drawn.push({ text: line.trim(), page });
    return original(...args);
  }) as typeof doc.text);
  return drawn;
}

afterEach(() => {
  setBrandingCache({ ...DEFAULT_BRANDING }, 'HOUZS');
  clearBrandingLogoCache();
  vi.restoreAllMocks();
});

async function printedPages(breakBefore: string[]) {
  setBrandingCache({ ...DEFAULT_BRANDING, logoR2Key: '' }, 'HOUZS');
  const [{ jsPDF }, { default: autoTable }, { renderSalesOrderInto }] = await Promise.all([
    import('jspdf'),
    import('jspdf-autotable'),
    import('./sales-order-pdf'),
  ]);
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const drawn = captureTextPages(doc);
  await renderSalesOrderInto(doc, autoTable, {
    doc_no: 'TC-QT-NP', so_date: '2026-12-21', status: 'RENO_CONFIRMED',
    debtor_code: 'C-1', debtor_name: 'Test Customer', agent: null,
    branding: null, venue: null, ref: null, po_doc_no: null, phone: null,
    address1: '1 Jalan Test', address2: null, address3: null, address4: null,
    mattress_sofa_sen: 0, bedframe_sen: 0, accessories_sen: 0, others_sen: 0,
    local_total_sen: 300000, line_count: 2, currency: 'MYR', note: null, paid_sen_total: 0,
  }, [
    { id: 'a', item_group: 'RENOVATION', item_code: 'RN-WALL', description: 'Plaster wall', uom: 'UNIT', qty: 1, unit_price_sen: 100000, discount_sen: 0, total_sen: 100000, variants: null },
    { id: 'b', item_group: 'RENOVATION', item_code: 'RN-PAINT', description: 'Paint walls', uom: 'UNIT', qty: 1, unit_price_sen: 200000, discount_sen: 0, total_sen: 200000, variants: null },
  ], [], [], {
    rooms: { order: ['LIVING', 'PAINTING'], byItem: { a: 'LIVING', b: 'PAINTING' }, breakBefore },
  });
  return drawn;
}

const pageOf = (drawn: Array<{ text: string; page: number }>, text: string) =>
  drawn.filter((d) => d.text.includes(text)).map((d) => d.page);

describe('sales order PDF: a room marked New page', () => {
  test('its band and first row start on page 2, and the room before stays on page 1', async () => {
    const drawn = await printedPages(['PAINTING']);
    expect(pageOf(drawn, 'Plaster wall').length).toBeGreaterThan(0);
    expect(pageOf(drawn, 'Plaster wall').every((p) => p === 1)).toBe(true);
    expect(pageOf(drawn, 'PAINTING').length).toBeGreaterThan(0);
    expect(pageOf(drawn, 'PAINTING').every((p) => p === 2)).toBe(true);
    expect(pageOf(drawn, 'Paint walls').length).toBeGreaterThan(0);
    expect(pageOf(drawn, 'Paint walls').every((p) => p === 2)).toBe(true);
  });

  test('the Page X of Y footer is drawn on each page, counting every page', async () => {
    const drawn = await printedPages(['PAINTING']);
    expect(drawn.filter((d) => d.text === 'Page 1 of 2').map((d) => d.page)).toEqual([1]);
    expect(drawn.filter((d) => d.text === 'Page 2 of 2').map((d) => d.page)).toEqual([2]);
  });

  test('no room marked: everything stays on page 1', async () => {
    const drawn = await printedPages([]);
    expect(pageOf(drawn, 'Paint walls')).toEqual([1]);
    expect(drawn.some((d) => d.text === 'Page 1 of 1')).toBe(true);
  });
});
