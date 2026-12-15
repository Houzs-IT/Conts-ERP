/* The official receipt of a receipt raised on the Receipts page (chew, 4 Dec 2026): the customer's official receipt
   without the address, the sales order or a Ref No. column. Pinned: OFFICIAL RECEIPT with its number and date; the
   payer under RECEIVED FROM; paid on and the account it went into under PAYMENT DETAILS; one row per line; AMOUNT
   RECEIVED and the words; the computer-generated note; a void receipt prints CANCELLED. */

import { afterEach, describe, expect, test, vi } from 'vitest';
import { DEFAULT_BRANDING, clearBrandingLogoCache, setBrandingCache } from '../../../lib/branding';
import type { GeneralReceiptPdfData } from './general-receipt-pdf';

type JsPdf = import('jspdf').jsPDF;
function captureText(doc: JsPdf): string[] {
  const out: string[] = [];
  const original = doc.text.bind(doc);
  vi.spyOn(doc, 'text').mockImplementation(((...args: Parameters<typeof doc.text>) => {
    const [value] = args;
    for (const line of Array.isArray(value) ? value.map(String) : [String(value)]) out.push(line.trim());
    return original(...args);
  }) as typeof doc.text);
  return out;
}
afterEach(() => {
  setBrandingCache({ ...DEFAULT_BRANDING }, 'HOUZS');
  clearBrandingLogoCache();
  vi.restoreAllMocks();
});

const RCT: GeneralReceiptPdfData = {
  receipt_number: 'TC-OR-2611-015', receipt_date: '2026-11-07', payer_name: 'TAN HUI JING', status: 'POSTED',
  money_account: 'HONG LEONG BANK', lines: [{ description: 'Rental deposit', amount_sen: 50_000 }, { description: 'Utilities', amount_sen: 20_000 }],
  total_sen: 70_000,
};

async function render(over: Partial<GeneralReceiptPdfData> = {}): Promise<string> {
  setBrandingCache({ ...DEFAULT_BRANDING, logoR2Key: '' }, 'HOUZS');
  const [{ jsPDF }, autoTable, { renderGeneralReceiptInto }] = await Promise.all([
    import('jspdf'), import('jspdf-autotable').then((m) => m.default), import('./general-receipt-pdf'),
  ]);
  const doc = new jsPDF({ unit: 'mm', format: 'a5', orientation: 'landscape' });
  const text = captureText(doc);
  renderGeneralReceiptInto(doc, autoTable as unknown as Parameters<typeof renderGeneralReceiptInto>[1], { ...RCT, ...over });
  return text.join(' ');
}

describe('the official receipt of a general receipt', () => {
  test('who paid, when and into which account; each line and the total; the note', async () => {
    const t = await render();
    expect(t).toContain('OFFICIAL RECEIPT');
    expect(t).toContain('OR No: TC-OR-2611-015');
    expect(t).toContain('RECEIVED FROM');
    expect(t).toContain('TAN HUI JING');
    expect(t).toContain('PAYMENT DETAILS');
    expect(t).toContain(': 07/11/2026');
    expect(t).toContain(': HONG LEONG BANK');
    expect(t).toContain('Rental deposit');
    expect(t).toContain('Utilities');
    expect(t).toContain('AMOUNT RECEIVED');
    expect(t).toContain('RM 700.00');
    expect(t).toContain('RINGGIT MALAYSIA SEVEN HUNDRED ONLY');
    expect(t).toContain('This receipt is computer generated, no signature and chop needed.');
  });

  test('no address, no sales order, no Ref No., no signature boxes', async () => {
    const t = await render();
    for (const gone of ['Address', 'Sales order', 'Ref No.', 'Method', 'Received by', 'Company chop', 'CANCELLED']) expect(t).not.toContain(gone);
  });

  test('the unit (or project) prints as Unit under PAYMENT DETAILS; none prints no Unit line', async () => {
    const t = await render({ unit: 'SKYLINE EMBASSY B-43A-08' });
    expect(t).toContain('Unit');
    expect(t).toContain(': SKYLINE EMBASSY B-43A-08');
    expect(await render()).not.toContain('Unit');
  });

  test('a void receipt prints CANCELLED across it', async () => {
    expect(await render({ status: 'VOID' })).toContain('CANCELLED');
  });

  test('a receipt with no lines prints one row for its total', async () => {
    const { generalReceiptRows } = await import('./general-receipt-pdf');
    expect(generalReceiptRows({ ...RCT, lines: [] })).toEqual([['1', 'Payment received', 'RM 700.00']]);
  });
});
