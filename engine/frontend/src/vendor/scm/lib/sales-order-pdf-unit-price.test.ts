import { afterEach, describe, expect, test, vi } from 'vitest';

import { DEFAULT_BRANDING, clearBrandingLogoCache, setBrandingCache } from '../../../lib/branding';
import { ALL_SO_PDF_COLUMNS, type SoPdfColumns } from './sales-order-pdf';

type JsPdf = import('jspdf').jsPDF;

function captureText(doc: JsPdf): string[] {
  const drawn: string[] = [];
  const original = doc.text.bind(doc);
  vi.spyOn(doc, 'text').mockImplementation(((...args: Parameters<typeof doc.text>) => {
    const [value] = args;
    for (const line of Array.isArray(value) ? value.map(String) : [String(value)]) drawn.push(line.trim());
    return original(...args);
  }) as typeof doc.text);
  return drawn;
}

afterEach(() => {
  setBrandingCache({ ...DEFAULT_BRANDING }, 'HOUZS');
  clearBrandingLogoCache();
  vi.restoreAllMocks();
});

async function printedText(unticked: Partial<SoPdfColumns> = {}): Promise<string[]> {
  setBrandingCache({ ...DEFAULT_BRANDING, logoR2Key: '' }, 'HOUZS');
  const [{ jsPDF }, { default: autoTable }, { renderSalesOrderInto }] = await Promise.all([
    import('jspdf'),
    import('jspdf-autotable'),
    import('./sales-order-pdf'),
  ]);
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const drawn = captureText(doc);
  await renderSalesOrderInto(doc, autoTable, {
    doc_no: 'TC-SO-2', so_date: '2026-11-19', status: 'RENO_CONFIRMED',
    debtor_code: 'C-1', debtor_name: 'Test Customer', agent: null,
    branding: null, venue: null, ref: null, po_doc_no: null, phone: null,
    address1: '1 Jalan Test', address2: null, address3: null, address4: null,
    mattress_sofa_sen: 0, bedframe_sen: 0, accessories_sen: 0, others_sen: 0,
    local_total_sen: 300000, line_count: 1, currency: 'MYR', note: null, paid_sen_total: 0,
  }, [{
    id: 'a', item_group: 'RENOVATION', item_code: 'RN-WIRING', description: 'Works - Electrical - Looping new socket', uom: 'POINT',
    qty: 2, unit_price_sen: 150000, discount_sen: 0, total_sen: 300000, variants: null,
  }], [], [], {
    rooms: { order: ['Wiring works'], byItem: { a: 'Wiring works' } },
    columns: { ...ALL_SO_PDF_COLUMNS, ...unticked },
  });
  return drawn;
}

describe('sales order PDF: column ticks', () => {
  test('unticking Price drops the Unit Price column and keeps description, qty, discount and amount', async () => {
    const drawn = await printedText({ price: false });
    expect(drawn.filter((text) => text.includes('Unit Price'))).toEqual([]);
    expect(drawn.filter((text) => text.includes('RM 1,500.00'))).toEqual([]);
    expect(drawn).toContain('Works - Electrical - Looping new socket');
    expect(drawn).toContain('2 POINT');
    expect(drawn).toContain('Discount');
    expect(drawn.some((text) => text.includes('RM 3,000.00'))).toBe(true);
  });

  test('unticking Amount blanks the line amount under SubTotal (RM) and keeps the room subtotal and totals', async () => {
    const amounts = (drawn: string[]) => drawn.filter((text) => text.includes('RM 3,000.00')).length;
    const shown = await printedText();
    const drawn = await printedText({ price: false, discount: false, amount: false });
    expect(drawn.filter((text) => text.includes('Unit Price') || text === 'Discount' || text.includes('RM 1,500.00'))).toEqual([]);
    expect(drawn).toContain('2 POINT');
    expect(drawn).toContain('SubTotal (RM)');
    expect(drawn).not.toContain('Amount (RM)');
    expect(drawn).toContain('Subtotal - Wiring works');
    expect(amounts(drawn)).toBe(amounts(shown) - 1);
    expect(amounts(drawn)).toBeGreaterThan(0);
  });

  test('unticking Subtotal drops the room subtotal rows and keeps the line amounts and the Total', async () => {
    const drawn = await printedText({ subtotal: false });
    expect(drawn).not.toContain('Subtotal - Wiring works');
    expect(drawn).toContain('Amount (RM)');
    expect(drawn).toContain('Total');
    expect(drawn.some((text) => text.includes('RM 3,000.00'))).toBe(true);
  });

  test('unticking Amount and Subtotal removes the SubTotal (RM) column; the Total still prints', async () => {
    const drawn = await printedText({ amount: false, subtotal: false });
    expect(drawn).not.toContain('SubTotal (RM)');
    expect(drawn).not.toContain('Amount (RM)');
    expect(drawn).not.toContain('Subtotal - Wiring works');
    expect(drawn).toContain('Unit Price');
    expect(drawn).toContain('Total');
    expect(drawn.some((text) => text.includes('RM 3,000.00'))).toBe(true);
  });

  test('unticking Unit prints the bare qty; unticking Qty prints the unit alone', async () => {
    expect(await printedText({ unit: false })).toContain('2');
    expect(await printedText({ unit: false })).not.toContain('2 POINT');
    const unitOnly = await printedText({ qty: false });
    expect(unitOnly).toContain('POINT');
    expect(unitOnly).toContain('Unit');
  });

  test('unticking Qty and Unit drops the column', async () => {
    const drawn = await printedText({ qty: false, unit: false });
    expect(drawn).not.toContain('Qty');
    expect(drawn).not.toContain('2 POINT');
  });

  test('prints every column by default', async () => {
    const drawn = await printedText();
    expect(drawn).toContain('Unit Price');
    expect(drawn).toContain('Amount (RM)');
    expect(drawn).toContain('2 POINT');
    expect(drawn.some((text) => text.includes('RM 1,500.00'))).toBe(true);
  });
});

/* A quotation with a header discount: one sofa at RM 26,600 and a RENO-DISCOUNT row of -RM 6,600 (renovation-so.ts:203-208). */
async function printedQuote(
  unticked: Partial<SoPdfColumns> = {},
  pricedLineIds: string[] = [],
): Promise<string[]> {
  setBrandingCache({ ...DEFAULT_BRANDING, logoR2Key: '' }, 'HOUZS');
  const [{ jsPDF }, { default: autoTable }, { renderSalesOrderInto }] = await Promise.all([
    import('jspdf'),
    import('jspdf-autotable'),
    import('./sales-order-pdf'),
  ]);
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const drawn = captureText(doc);
  const line = (id: string, item_code: string, description: string, amount: number) => ({
    id, item_group: 'RENOVATION', item_code, description, uom: 'LOT', qty: 1,
    unit_price_sen: amount, discount_sen: 0, total_sen: amount, variants: null,
  });
  await renderSalesOrderInto(doc, autoTable, {
    doc_no: 'QT-TEST-1', so_date: '2026-12-21', status: 'DRAFT',
    debtor_code: 'C-1', debtor_name: 'Test Customer', agent: null,
    branding: null, venue: null, ref: null, po_doc_no: null, phone: null,
    address1: '1 Jalan Test', address2: null, address3: null, address4: null,
    mattress_sofa_sen: 0, bedframe_sen: 0, accessories_sen: 0, others_sen: 0,
    local_total_sen: 2000000, line_count: 2, currency: 'MYR', note: null, paid_sen_total: 0,
  }, [
    line('sofa', 'RN-SOFA', 'Three-seater sofa', 2660000),
    line('disc', 'RENO-DISCOUNT', 'Discount', -660000),
  ], [], [], {
    quotation: true,
    columns: { ...ALL_SO_PDF_COLUMNS, ...unticked },
    pricedLineIds,
  });
  return drawn;
}

describe('sales order PDF: original total and per-line price (0129, 0130)', () => {
  test('original total off by default: no Original total row, the net Total prints', async () => {
    const drawn = await printedQuote();
    expect(drawn).not.toContain('Original total');
    expect(drawn.some((text) => text.includes('RM 20,000.00'))).toBe(true);
  });

  test('the total discount prints under Subtotal, not as an item row (owner, 24 Dec 2026)', async () => {
    const drawn = await printedQuote({ original: true, price: false, discount: false, amount: false });
    /* Subtotal already is the sum before the total discount, so no Original total row repeats it. */
    expect(drawn).not.toContain('Original total');
    expect(drawn).toContain('Subtotal');
    expect(drawn.some((text) => text.includes('RM 26,600.00'))).toBe(true);
    expect(drawn).toContain('Total discount');
    expect(drawn.some((text) => text.includes('- RM 6,600.00'))).toBe(true);
    expect(drawn.some((text) => text.includes('RM 20,000.00'))).toBe(true);
    expect(drawn).not.toContain('Unit Price');
    expect(drawn.some((text) => text.includes('Three-seater sofa'))).toBe(true);
  });

  test('a line discount (discount_sen, no header row) is summed back: original is the pre-discount sum', async () => {
    setBrandingCache({ ...DEFAULT_BRANDING, logoR2Key: '' }, 'HOUZS');
    const [{ jsPDF }, { default: autoTable }, { renderSalesOrderInto }] = await Promise.all([
      import('jspdf'), import('jspdf-autotable'), import('./sales-order-pdf'),
    ]);
    const doc = new jsPDF({ unit: 'mm', format: 'a4' });
    const drawn = captureText(doc);
    await renderSalesOrderInto(doc, autoTable, {
      doc_no: 'SO-TEST-2', so_date: '2026-12-21', status: 'DRAFT', debtor_code: 'C-1', debtor_name: 'Test Customer', agent: null,
      branding: null, venue: null, ref: null, po_doc_no: null, phone: null,
      address1: null, address2: null, address3: null, address4: null,
      mattress_sofa_sen: 0, bedframe_sen: 0, accessories_sen: 0, others_sen: 0,
      local_total_sen: 2000000, line_count: 1, currency: 'MYR', note: null, paid_sen_total: 0,
    }, [{
      id: 'sofa', item_group: 'SOFA', item_code: 'SOFA-A', description: 'Sofa A', uom: 'UNIT', qty: 1,
      unit_price_sen: 2660000, discount_sen: 660000, total_sen: 2000000, variants: null,
    }], [], [], {
      columns: { ...ALL_SO_PDF_COLUMNS, price: false, discount: false, amount: false, original: true },
    });
    expect(drawn).toContain('Original total');
    expect(drawn.some((text) => text.includes('RM 26,600.00'))).toBe(true);
    expect(drawn.some((text) => text.includes('RM 20,000.00'))).toBe(true);
  });

  test('pricedLineIds shows the unit price on that line only: the sofa keeps its price, the discount sits with the totals', async () => {
    const drawn = await printedQuote({ price: false, discount: false, amount: false }, ['sofa']);
    expect(drawn).toContain('Unit Price');
    expect(drawn.some((text) => text.includes('26,600.00'))).toBe(true);
    expect(drawn.some((text) => text.includes('- RM 6,600.00'))).toBe(true);
  });
});
