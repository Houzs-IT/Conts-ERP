import { describe, expect, it } from 'vitest';
import {
  paymentRowMutable,
  PAYMENT_WINDOW_CLOSED_MESSAGE,
  type PaymentReconciledBy,
} from './so-field-policy';

const TODAY = '2026-09-10';
const OLD = '2026-08-02';

const merchant: PaymentReconciledBy = { kind: 'merchant', on: '2026-08-05' };
const bank: PaymentReconciledBy = { kind: 'bank', jeNo: 'JE-2608-0031' };
const month: PaymentReconciledBy = { kind: 'month', accountCode: '310-0010', month: '2026-08' };

describe('the same-day window, unchanged', () => {
  it('still lets today be corrected by anyone', () => {
    expect(paymentRowMutable(TODAY, TODAY, false)).toEqual({ mutable: true, problem: null, via: 'same_day' });
  });

  it('still locks an older payment for somebody without the right', () => {
    const r = paymentRowMutable(OLD, TODAY, false);
    expect(r.mutable).toBe(false);
    expect(r.problem).toBe(PAYMENT_WINDOW_CLOSED_MESSAGE);
  });

  it('still exempts a DRAFT sales order', () => {
    expect(paymentRowMutable('2020-01-01', TODAY, true).mutable).toBe(true);
  });
});

describe("Finance's amend right", () => {
  it('opens an old payment for a holder of the right', () => {
    expect(paymentRowMutable(OLD, TODAY, false, { mayAmend: true }))
      .toEqual({ mutable: true, problem: null, via: 'amend' });
  });

  it('changes nothing for somebody who does not hold it', () => {
    expect(paymentRowMutable(OLD, TODAY, false, { mayAmend: false }).mutable).toBe(false);
    expect(paymentRowMutable(OLD, TODAY, false, {}).mutable).toBe(false);
  });

  it('is not needed on the day the payment was keyed', () => {
    expect(paymentRowMutable(TODAY, TODAY, false, { mayAmend: false }).mutable).toBe(true);
  });
});

describe('a RECONCILED payment is closed to everyone', () => {
  it('refuses the holder of the amend right', () => {
    const r = paymentRowMutable(OLD, TODAY, false, { mayAmend: true, reconciled: merchant });
    expect(r.mutable).toBe(false);
    expect(r.problem).not.toBe(PAYMENT_WINDOW_CLOSED_MESSAGE);
  });

  it('refuses even on the day it was keyed', () => {
    expect(paymentRowMutable(TODAY, TODAY, false, { reconciled: merchant }).mutable).toBe(false);
  });

  it('names WHICH reconciliation closed it, so the operator can go and look', () => {
    expect(paymentRowMutable(OLD, TODAY, false, { mayAmend: true, reconciled: merchant }).problem)
      .toMatch(/merchant settlement report/i);
    expect(paymentRowMutable(OLD, TODAY, false, { mayAmend: true, reconciled: bank }).problem)
      .toMatch(/JE-2608-0031/);
    expect(paymentRowMutable(OLD, TODAY, false, { mayAmend: true, reconciled: month }).problem)
      .toMatch(/310-0010/);
  });

  it('says what to do instead, rather than only that the door is shut', () => {
    const msg = paymentRowMutable(OLD, TODAY, false, { mayAmend: true, reconciled: bank }).problem;
    expect(msg).toMatch(/record a new payment|credit note/i);
  });

  it('every refusal stays plain language, short, and free of jargon', () => {
    for (const reconciled of [merchant, bank, month]) {
      const msg = paymentRowMutable(OLD, TODAY, false, { mayAmend: true, reconciled }).problem;
      expect(msg).not.toBeNull();
      expect(msg as string).not.toMatch(/[{}]|\bnull\b|\bundefined\b|payment_edit_locked/);
      expect((msg as string).length).toBeLessThan(200);
    }
  });

  it('leaves the DRAFT exemption alone, on purpose', () => {
    expect(paymentRowMutable(OLD, TODAY, true, { reconciled: merchant }).mutable).toBe(true);
  });
});

describe('the predicate says WHY a row may change', () => {
  it('names the draft exemption', () => {
    expect(paymentRowMutable(OLD, TODAY, true).via).toBe('draft');
  });

  it('names the same-day window', () => {
    expect(paymentRowMutable(TODAY, TODAY, false).via).toBe('same_day');
    expect(paymentRowMutable(TODAY, TODAY, false, { mayAmend: true }).via).toBe('same_day');
  });

  it('names the amend right, and only when it was what opened the door', () => {
    expect(paymentRowMutable(OLD, TODAY, false, { mayAmend: true }).via).toBe('amend');
  });

  it('names nothing when the row may not change', () => {
    expect(paymentRowMutable(OLD, TODAY, false).via).toBeNull();
    expect(paymentRowMutable(OLD, TODAY, false, { mayAmend: true, reconciled: merchant }).via).toBeNull();
  });
});
