/* The printed "Payments received" list's rows (owner 2026-10-06): the order's
   own rows and the invoice's, oldest first, amounts as numbers. */
import { describe, expect, test } from 'vitest';
import { invoiceReceipts } from './si-receipts';

describe('every sum received towards an invoice', () => {
  test("the order's rows and the invoice's own, each oldest first", () => {
    const r = invoiceReceipts({
      so_doc_no: '2990-SO-2606-012', order_collected_sen: 300_000, autocount_sen: 0, applied_sen: 300_000,
      transactions: [
        { id: 't2', paid_at: '2026-06-20', method: 'installment', amount_sen: 200_000, account_sheet: null, note: null },
        { id: 't1', paid_at: '2026-06-15', method: 'cash', amount_sen: 100_000, account_sheet: null, note: null },
      ],
    }, [{ paid_at: '2026-07-02', method: 'transfer', amount_sen: '36500' }]);
    expect(r).toEqual({
      order: [
        { paid_at: '2026-06-15', method: 'cash', amount_sen: 100_000 },
        { paid_at: '2026-06-20', method: 'installment', amount_sen: 200_000 },
      ],
      invoice: [{ paid_at: '2026-07-02', method: 'transfer', amount_sen: 36_500 }],
    });
  });

  test("money from AutoCount beside the order's: no order rows, or one payment would print on two invoices", () => {
    /* 1,000 from AutoCount paid the first invoice and the order's 1,000 the second. */
    for (const autocount of [100_000, -100_000]) {
      const r = invoiceReceipts({
        so_doc_no: '2990-SO-2606-012', order_collected_sen: 200_000, autocount_sen: autocount, applied_sen: 100_000,
        transactions: [{ id: 't1', paid_at: '2026-06-15', method: 'cash', amount_sen: 100_000, account_sheet: null, note: null }],
      }, [{ paid_at: '2026-07-02', method: 'transfer', amount_sen: 36_500 }]);
      expect(r).toEqual({ order: [], invoice: [{ paid_at: '2026-07-02', method: 'transfer', amount_sen: 36_500 }] });
    }
  });

  test('no order money and no receipts: two empty lists', () => {
    expect(invoiceReceipts(null, [])).toEqual({ order: [], invoice: [] });
  });
});
