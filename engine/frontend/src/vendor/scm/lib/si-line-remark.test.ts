/* A sales invoice line's remark prints in place of the description (finance, 30 Dec 2026). */
import { afterEach, describe, expect, test, vi } from 'vitest';
import { changedRemarks } from '../../../pages/scm/SalesInvoiceRemarks';
import { lineRemarkOf } from './si-line-remark';
import type { SiHeader, SiItem } from './sales-invoice-pdf';

const SI: SiHeader = {
  invoice_number: 'TC-SI-2612-901', status: 'SENT', so_doc_no: null, debtor_code: null, debtor_name: 'Test Customer', invoice_date: '2026-12-30', due_date: null,
  currency: 'MYR', subtotal_sen: 0, discount_sen: 0, tax_sen: 0, total_sen: 0, paid_sen: 0, notes: null,
};
const line = (over: Partial<SiItem>): SiItem => ({ id: 'a', item_code: 'CUS-SOFA', description: 'Customer Sofa', qty: 1, unit_price_sen: 0, line_total_sen: 0, ...over });

afterEach(() => { vi.restoreAllMocks(); });

async function printed(items: SiItem[]): Promise<string> {
  const [{ jsPDF }, autoTable, { renderSalesInvoiceInto }] = await Promise.all([import('jspdf'), import('jspdf-autotable').then((m) => m.default), import('./sales-invoice-pdf')]);
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const text = vi.spyOn(doc, 'text');
  await renderSalesInvoiceInto(doc, autoTable, SI, items);
  return text.mock.calls.map(([t]) => (Array.isArray(t) ? t.join(' ') : String(t))).join(' ');
}

describe("a sales invoice line's remark", () => {
  test('prints in place of the description; a line without one keeps its description', async () => {
    const all = await printed([line({ notes: 'L-shape sofa, grey' }), line({ id: 'b', item_code: 'FUR-1', description: 'Coffee table', notes: '  ' })]);
    expect(all).toContain('L-shape sofa, grey');
    expect(all).not.toContain('Customer Sofa');
    expect(all).toContain('Coffee table');
  });

  test("a delivery order's note and a cleaning invoice's job numbers never print", async () => {
    const all = await printed([line({ notes: 'call before delivery', do_item_id: 'd1' }), line({ id: 'b', description: 'Cleaning', notes: 'tasks:12,13' })]);
    expect(all).toContain('Customer Sofa');
    expect(all).toContain('Cleaning');
    expect(all).not.toMatch(/call before|tasks:/);
    expect(lineRemarkOf({ notes: null })).toBe('');
  });

  test('only the remarks that changed are saved', () => {
    const rows = [{ id: 'a', item_code: 'A', description: null, notes: 'old' }, { id: 'b', item_code: 'B', description: null }, { id: 'c', item_code: 'C', description: null, notes: 'tasks:1' }];
    expect(changedRemarks(rows, { a: 'old ', b: ' new ', c: 'x' })).toEqual([{ itemId: 'b', notes: 'new' }]);
    expect(changedRemarks(rows, { a: '' })).toEqual([{ itemId: 'a', notes: '' }]);
  });
});
