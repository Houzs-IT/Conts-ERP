// A supplier bill posted as a document with no journal is owed on the AP invoices list and missing from the Supplier
// ledger and the Creditor ageing (walk finding W5-28: "Posted, RM 700.00 outstanding" against "We owe RM 0.00").
// The list must mark it and the ageing must count it on its own line.
import { describe, expect, test } from 'vitest';
import { fakeSb, type Row } from '../scm/lib/fake-postgrest';
import { billLedgerState, billsNotInLedger, flagBillsNotInLedger } from './bills-not-in-ledger';

const pi = (over: Row): Row => ({
  company_id: 1, invoice_date: '2026-11-20', total_sen: 70_000, paid_sen: 0, status: 'POSTED', exchange_rate: 1,
  migrated_no_stock: false, opening_balance: false, ...over,
});
const je = (source_type: string, source_doc_no: string, over: Row = {}): Row => ({ company_id: 1, source_type, source_doc_no, posted: true, reversed: false, ...over });

const world = () => fakeSb({
  purchase_invoices: [
    pi({ id: 'p1', invoice_number: 'TC-PI-2611-001' }),
    pi({ id: 'p2', invoice_number: 'TC-PI-2611-002' }),
    pi({ id: 'p3', invoice_number: 'TC-PI-2611-003', total_sen: 50_000, paid_sen: 20_000, status: 'PARTIALLY_PAID', exchange_rate: 2 }),
    pi({ id: 'p4', invoice_number: 'TC-PI-2611-004', status: 'PAID', paid_sen: 70_000 }),
    pi({ id: 'p5', invoice_number: 'TC-PI-2610-OLD', migrated_no_stock: true }),
    pi({ id: 'p6', invoice_number: 'TC-PI-OPEN-1', opening_balance: true }),
    pi({ id: 'p7', invoice_number: 'TC-PI-2611-007', status: 'CANCELLED' }),
    pi({ id: 'p8', invoice_number: 'TC-PI-2611-008' }),
    pi({ id: 'p9', invoice_number: 'TC-PI-2612-001', invoice_date: '2026-12-05' }),
    pi({ id: 'p10', invoice_number: 'OTHER-PI-1', company_id: 2 }),
  ],
  ap_invoices: [
    { id: 'a1', company_id: 1, invoice_number: 'TC-API-2611-001', invoice_date: '2026-11-21', total_sen: 30_000, paid_sen: 0, status: 'POSTED' },
    { id: 'a2', company_id: 1, invoice_number: 'TC-API-2611-002', invoice_date: '2026-11-22', total_sen: 12_000, paid_sen: 0, status: 'DRAFT' },
  ],
  journal_entries: [
    { id: 'j1', ...je('PI', 'TC-PI-2611-001') },
    { id: 'j2', ...je('API', 'TC-API-2611-001') },
    // Not a live journal: one reversed, one still a draft, one for another company's bill of the same number.
    { id: 'j3', ...je('PI', 'TC-PI-2611-002', { reversed: true }) },
    { id: 'j4', ...je('PI', 'TC-PI-2611-008', { posted: false }) },
    { id: 'j5', ...je('PI', 'TC-PI-2611-003', { company_id: 2 }) },
  ],
});

describe('bills not in the ledger', () => {
  test('a posted bill is in the ledger only through a live journal or the opening entry', () => {
    const bill = { status: 'POSTED', totalSen: 70_000 };
    expect(billLedgerState(bill, true)).toEqual({ inLedger: true, notInLedgerReason: null });
    expect(billLedgerState(bill, false)).toEqual({ inLedger: false, notInLedgerReason: 'no_journal' });
    expect(billLedgerState({ ...bill, opening: true }, false)).toEqual({ inLedger: true, notInLedgerReason: null });
    expect(billLedgerState({ ...bill, migrated: true }, false)).toEqual({ inLedger: false, notInLedgerReason: 'migrated' });
    expect(billLedgerState({ ...bill, status: 'PAID' }, false).notInLedgerReason).toBe('no_journal');
    for (const none of [{ ...bill, status: 'DRAFT' }, { ...bill, status: 'CANCELLED' }, { ...bill, totalSen: 0 }]) {
      expect(billLedgerState(none, false)).toEqual({ inLedger: null, notInLedgerReason: null });
    }
  });

  test('the AP invoices list marks a posted bill with no journal', async () => {
    const rows: Row[] = [
      { kind: 'PI', invoiceNumber: 'TC-PI-2611-001', status: 'POSTED', totalSen: 70_000 },
      { kind: 'PI', invoiceNumber: 'TC-PI-2611-002', status: 'POSTED', totalSen: 70_000 },
      { kind: 'PI', invoiceNumber: 'TC-PI-2611-008', status: 'POSTED', totalSen: 70_000 },
      { kind: 'PI', invoiceNumber: 'TC-PI-2610-OLD', status: 'POSTED', totalSen: 70_000, migratedNoStock: true },
      { kind: 'PI', invoiceNumber: 'TC-PI-OPEN-1', status: 'POSTED', totalSen: 70_000, openingBalance: true },
      { kind: 'API', invoiceNumber: 'TC-API-2611-001', status: 'POSTED', totalSen: 30_000 },
      { kind: 'API', invoiceNumber: 'TC-API-2611-002', status: 'DRAFT', totalSen: 12_000 },
      // The same number as a journalled purchase invoice, but an AP invoice: the kinds never stand in for each other.
      { kind: 'API', invoiceNumber: 'TC-PI-2611-001', status: 'POSTED', totalSen: 5_000 },
    ];
    expect(await flagBillsNotInLedger(world(), 1, rows)).toEqual({ ok: true });
    expect(rows.map((r) => [r.inLedger, r.notInLedgerReason])).toEqual([
      [true, null], [false, 'no_journal'], [false, 'no_journal'], [false, 'migrated'], [true, null], [true, null], [null, null], [false, 'no_journal'],
    ]);
  });

  test('the Creditor ageing counts them on their own line: open, dated up to the day, this company, in MYR', async () => {
    // 002 (reversed journal) RM 700, 003 (another company's journal) RM 300 x 2, 008 (draft journal) RM 700.
    expect(await billsNotInLedger(world(), 1, '2026-11-30')).toEqual({ ok: true, notInLedger: { count: 3, sen: 70_000 + 60_000 + 70_000 } });
    // December's bill joins once the report reaches its date.
    expect(await billsNotInLedger(world(), 1, '2026-12-31')).toEqual({ ok: true, notInLedger: { count: 4, sen: 270_000 } });
    expect(await billsNotInLedger(world(), 3, '2026-12-31')).toEqual({ ok: true, notInLedger: { count: 0, sen: 0 } });
  });

  test('a read that fails is reported, never read as "nothing missing"', async () => {
    const sb = fakeSb({ purchase_invoices: [pi({ id: 'p1', invoice_number: 'X' })], ap_invoices: [], journal_entries: [] }, { journal_entries: ['source_doc_no'] });
    expect((await billsNotInLedger(sb, 1, '2026-12-31')).ok).toBe(false);
    expect(await flagBillsNotInLedger(sb, 1, [{ kind: 'PI', invoiceNumber: 'X', status: 'POSTED', totalSen: 1 }])).toHaveProperty('error');
  });
});
