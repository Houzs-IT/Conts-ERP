import { describe, expect, test } from 'vitest';
import {
  soPaidSen, soOutstandingSen, soPaidInputsOf, soBalanceSen, soDisplayTotalSen, soOrderPaidSen, soInvoiceReceiptsSen,
} from './so-outstanding';

describe('the columns the rule reads off a mfg_sales_orders row', () => {
  test('the total comes from total_revenue_sen, and balance_sen is ignored', () => {
    const inputs = soPaidInputsOf(
      { total_revenue_sen: 500_00, balance_sen: 999_00, deposit_sen: 100_00 },
      0, false, 0
    );
    expect(inputs.totalRevenueSen).toBe(500_00);
    expect(inputs.headerDepositSen).toBe(100_00);
    expect(soOutstandingSen(inputs)).toBe(400_00);
  });

  test('an absent or non-numeric column reads as 0 rather than NaN', () => {
    expect(soPaidInputsOf({}, 0, false, 0)).toEqual({
      totalRevenueSen: 0, localTotalSen: 0, headerDepositSen: 0,
      ledgerPaidSen: 0, depositInLedger: false, invoiceReceiptsSen: 0,
    });
    expect(soPaidInputsOf({ total_revenue_sen: null, deposit_sen: '5' }, 0, false, 0).totalRevenueSen)
      .toBe(0);
    expect(soPaidInputsOf(null, 0, false, 0).headerDepositSen).toBe(0);
  });

  test('local_total_sen is read too — a migrated order has no other total', () => {
    const inputs = soPaidInputsOf(
      { local_total_sen: 3_200_00, total_revenue_sen: 0, balance_sen: 1_600_00 },
      1_600_00, true, 0
    );
    expect(inputs.localTotalSen).toBe(3_200_00);
    expect(inputs.totalRevenueSen).toBe(0);
  });
});

describe('the total a human is shown, when only one column has been filled', () => {
  const migrated = {
    totalRevenueSen: 0,
    localTotalSen: 3_200_00,
    headerDepositSen: 0,
    ledgerPaidSen: 1_600_00,
    depositInLedger: true, invoiceReceiptsSen: 0,
  };

  test('a recomputed order still answers off total_revenue_sen', () => {
    expect(soDisplayTotalSen({ ...migrated, totalRevenueSen: 4_000_00 })).toBe(4_000_00);
  });

  test('a migrated order falls back to local_total_sen', () => {
    expect(soDisplayTotalSen(migrated)).toBe(3_200_00);
  });

  test('and its balance is the money still owed, not 0', () => {
    expect(soBalanceSen(migrated)).toBe(1_600_00);
  });

  test('a fully-paid migrated order is still 0 — the fallback is not a floor', () => {
    expect(soBalanceSen({ ...migrated, ledgerPaidSen: 3_200_00 })).toBe(0);
  });

  test('an over-collected migrated order goes negative, not clamped to 0', () => {
    expect(soBalanceSen({ ...migrated, ledgerPaidSen: 4_000_00 })).toBe(-800_00);
  });

  test('an order with no total at all still answers 0', () => {
    expect(soBalanceSen({ ...migrated, localTotalSen: 0 })).toBe(0);
  });

  test('the write-back rule does NOT fall back — a migrated order stays 0 there', () => {
    expect(soOutstandingSen(migrated)).toBe(0);
  });
});

describe('what a sales order still owes', () => {
  const base = {
    totalRevenueSen: 500_00,
    headerDepositSen: 0,
    ledgerPaidSen: 0,
    depositInLedger: false, invoiceReceiptsSen: 0,
  };

  test('nothing paid means the whole total is outstanding', () => {
    expect(soOutstandingSen(base)).toBe(500_00);
    expect(soPaidSen(base)).toBe(0);
  });

  test('the payments ledger is the paid amount', () => {
    expect(soOutstandingSen({ ...base, ledgerPaidSen: 200_00 })).toBe(300_00);
  });

  test('a legacy header deposit counts — the ledger has no is_deposit row for it', () => {
    expect(soPaidSen({ ...base, headerDepositSen: 150_00, ledgerPaidSen: 50_00 }))
      .toBe(200_00);
  });

  test('the same deposit does NOT count twice once it is in the ledger', () => {
    expect(soPaidSen({
      ...base, headerDepositSen: 150_00, ledgerPaidSen: 150_00, depositInLedger: true, invoiceReceiptsSen: 0,
    })).toBe(150_00);
  });

  test('an overpaid order is 0, never negative', () => {
    expect(soOutstandingSen({ ...base, ledgerPaidSen: 900_00 })).toBe(0);
  });

  test('a zero-total order owes nothing', () => {
    expect(soOutstandingSen({ ...base, totalRevenueSen: 0 })).toBe(0);
  });
});

describe('paid on the order counts what was taken on its invoices', () => {
  test('order payments + invoice receipts, once each', () => {
    const inputs = soPaidInputsOf({ local_total_sen: 80_000, total_revenue_sen: 80_000 }, 24_000, false, 10_000);
    expect(soPaidSen(inputs)).toBe(34_000);
    expect(soOrderPaidSen(inputs)).toBe(24_000);
    expect(soBalanceSen(inputs)).toBe(46_000);
  });

  test('only live invoices count, each capped at its own total', () => {
    expect(soInvoiceReceiptsSen([
      { status: 'SENT', total_sen: 24_000, paid_sen: 10_000 },
      { status: 'PAID', total_sen: 86_400, paid_sen: 86_400 },
      { status: 'CANCELLED', total_sen: 86_400, paid_sen: 86_400 },
      { status: 'DRAFT', total_sen: 5_000, paid_sen: 5_000 },
      { status: 'PAID', total_sen: 1_000, paid_sen: 1_500 },
    ])).toBe(10_000 + 86_400 + 1_000);
  });
});
