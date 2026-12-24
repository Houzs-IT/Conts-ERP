import { afterEach, describe, expect, test, vi } from 'vitest';
import {
  DEFAULT_BRANDING,
  clearBrandingLogoCache,
  setBrandingCache,
} from '../../../lib/branding';
import { statusLabel } from './status-pill';
import type { PvPdfAllocation, PvPdfHeader, PvPdfLine } from './payment-voucher-pdf';

type JsPdf = import('jspdf').jsPDF;
type TextDraw = { text: string; y: number };

function captureTextDraws(doc: JsPdf): TextDraw[] {
  const draws: TextDraw[] = [];
  const original = doc.text.bind(doc);
  vi.spyOn(doc, 'text').mockImplementation(((...args: Parameters<typeof doc.text>) => {
    const [value, , y] = args;
    if (typeof y === 'number') {
      const lines = Array.isArray(value) ? value.map(String) : [String(value)];
      for (const line of lines) draws.push({ text: line.trim(), y });
    }
    return original(...args);
  }) as typeof doc.text);
  return draws;
}

const setUpBranding = () => setBrandingCache({ ...DEFAULT_BRANDING, logoR2Key: '' }, 'HOUZS');

afterEach(() => {
  setBrandingCache({ ...DEFAULT_BRANDING }, 'HOUZS');
  clearBrandingLogoCache();
  vi.restoreAllMocks();
});

const HEADER: PvPdfHeader = {
  pv_number: 'HC-PV-2609-012', status: 'POSTED', voucher_date: '2026-09-03',
  payee_name: 'ABC Freight Forwarding', notes: 'Bill INV-88',
  currency: 'MYR', exchange_rate: 1, credit_account_code: '310-0010',
  total_sen: 123456,
  supplier: null,
  submitted_at: '2026-09-03T01:00:00Z', submitted_by: 'Ah Hua',
  checked_at: '2026-09-03T02:00:00Z',   checked_by: 'Mei Ling',
  approved_at: '2026-09-03T03:00:00Z',  approved_by: 'The Boss',
};
const LINES: PvPdfLine[] = [
  { description: 'Freight — container', debit_account_code: '900-A002', amount_sen: 100000 },
  { description: null, debit_account_code: '900-A002', amount_sen: 23456 },
];
const ALLOCS: PvPdfAllocation[] = [
  { invoiceNumber: '2990-PI-2609-001', supplierInvoiceRef: 'INV-88', amountSen: 100000 },
];

const nameOf = (code: string) => (code === '310-0010' ? 'Bank — Maybank'
  : code === '900-A002' ? 'Advertisement' : null);

async function render(over: Partial<PvPdfHeader> = {}, allocations: PvPdfAllocation[] = ALLOCS): Promise<TextDraw[]> {
  setUpBranding();
  const [{ jsPDF }, { default: autoTable }, { renderPaymentVoucherInto }] = await Promise.all([
    import('jspdf'),
    import('jspdf-autotable'),
    import('./payment-voucher-pdf'),
  ]);
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const draws = captureTextDraws(doc);
  await renderPaymentVoucherInto(doc, autoTable, { ...HEADER, ...over }, LINES, allocations, nameOf);
  return draws;
}

const has = (draws: TextDraw[], needle: string): boolean =>
  draws.some((d) => d.text.includes(needle));

describe('the payment voucher sheet', () => {
  test('the four-layer strip is the signature block — recorded names in their boxes, Received by left blank', async () => {
    const draws = await render();
    for (const boxLabel of ['Prepared by', 'Checked by', 'Approved by', 'Received by']) {
      expect(has(draws, boxLabel), boxLabel).toBe(true);
    }
    expect(has(draws, 'Ah Hua')).toBe(true);
    expect(has(draws, 'Mei Ling')).toBe(true);
    expect(has(draws, 'The Boss')).toBe(true);
    expect(draws.filter((d) => d.text === 'Name / Date')).toHaveLength(1);
  });

  test('the status word comes from the one home — POSTED prints as statusLabel says, not as the raw status', async () => {
    const draws = await render();
    expect(has(draws, statusLabel('pv', 'POSTED'))).toBe(true);
    expect(has(draws, 'PAYMENT VOUCHER')).toBe(true);
    expect(has(draws, 'HC-PV-2609-012')).toBe(true);
    expect(has(draws, 'ABC Freight Forwarding')).toBe(true);
    expect(has(draws, '310-0010 · Bank — Maybank')).toBe(true);
    expect(has(draws, 'Account Code')).toBe(true);
    expect(has(draws, 'Account Name')).toBe(true);
    expect(has(draws, '900-A002')).toBe(true);
    expect(has(draws, 'Advertisement')).toBe(true);
    expect(has(draws, '900-A002 · Advertisement')).toBe(false);
    expect(has(draws, '2990-PI-2609-001')).toBe(true);
  });

  test('a draft prints how far it has been signed: Draft, Prepared, Checked (finance, 22 Dec 2026)', async () => {
    const unsigned = { status: 'DRAFT', submitted_at: null, checked_at: null, approved_at: null };
    const says = async (over: Partial<PvPdfHeader>) => {
      const draws = await render({ ...unsigned, ...over });
      return ['Draft', 'Prepared', 'Checked', 'Approved', 'Cancelled'].filter((w) => draws.some((d) => d.text.replace(/^:\s*/, '') === w));
    };
    expect(await says({})).toEqual(['Draft']);
    expect(await says({ submitted_at: '2026-12-22T01:00:00Z' })).toEqual(['Prepared']);
    expect(await says({ submitted_at: '2026-12-22T01:00:00Z', checked_at: '2026-12-22T02:00:00Z' })).toEqual(['Checked']);
    expect(await says({ status: 'CANCELLED', checked_at: '2026-12-22T02:00:00Z' })).toEqual(['Cancelled']);
  });

  test('MYR spells the total in words; a foreign voucher must NOT, and shows the posted-to-GL line instead', async () => {
    const myr = await render();
    expect(has(myr, 'RINGGIT MALAYSIA')).toBe(true);
    expect(has(myr, 'Posted to GL as')).toBe(false);

    const cny = await render({ currency: 'CNY', exchange_rate: 0.62 });
    expect(has(cny, 'RINGGIT MALAYSIA')).toBe(false);
    expect(has(cny, 'Posted to GL as')).toBe(true);
    expect(has(cny, 'CNY @ 0.62')).toBe(true);
  });

  test('no settlement, no settlement table', async () => {
    const draws = await render({}, []);
    expect(has(draws, 'Settles invoice')).toBe(false);
  });
});

describe('the Customer Refund sheet (§14)', () => {
  test('the paper says what it is — CUSTOMER REFUND, refund to the customer, and the document it refunds', async () => {
    const draws = await render({ purpose: 'CUSTOMER_REFUND', payee_name: 'Ah Meng', refund_source_type: 'SO', refund_source_doc_no: '2990-SO-2607-001', supplier: null }, []);
    expect(has(draws, 'CUSTOMER REFUND')).toBe(true);
    expect(has(draws, 'PAYMENT VOUCHER')).toBe(false);
    expect(has(draws, 'REFUND TO')).toBe(true);
    expect(has(draws, 'SO 2990-SO-2607-001')).toBe(true);
    expect(has(draws, 'Ah Meng')).toBe(true);
    expect(has(draws, 'Advertisement · Ah Meng')).toBe(true);
    const plain = await render({}, []);
    expect(has(plain, 'Advertisement · ')).toBe(false);
  });
});
