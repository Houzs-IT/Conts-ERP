/* The same supplier bill number, however and wherever it was typed (chew, 21 Dec 2026). Pinned: spaces, dashes, slashes,
   case and leading zeros do not make another number, but the split of the digits does; a number without a digit is no
   number; AP invoices and purchase invoices are looked in together; a bill brought from AutoCount answers to the number
   it was opened under and to its formal invoice's, and pairs with a quotation and a formal invoice alike; a quotation
   never pairs with a formal invoice. Made-up names throughout. */
import { describe, expect, test } from 'vitest';
import { fakeSb, type Row } from './fake-postgrest';
import { duplicateBillRefusal, findDuplicateSupplierBill, sameBillNumber, type OnQuotation } from './duplicate-supplier-bill';

const CO = 1;
const api = (id: string, ref: string | null, over: Row = {}): Row =>
  ({ id, company_id: CO, supplier_id: 'S1', invoice_number: `API-${id}`, supplier_invoice_ref: ref, provisional: false, status: 'POSTED', ...over });
const pi = (id: string, ref: string | null, over: Row = {}): Row =>
  ({ id, company_id: CO, supplier_id: 'S1', invoice_number: `PI-${id}`, supplier_invoice_ref: ref, opening_balance: false, linked_ac_docno: null, status: 'POSTED', ...over });
const brought = (id: string, no: string, over: Row = {}): Row => pi(id, null, { invoice_number: no, linked_ac_docno: no, opening_balance: true, ...over });

const find = async (tables: Record<string, Row[]>, ref: string, quotation: OnQuotation = false, excludeId: string | null = null) => {
  const r = await findDuplicateSupplierBill(fakeSb({ ap_invoices: [], purchase_invoices: [], ...tables }), { companyId: CO, supplierId: 'S1', ref, excludeId, quotation });
  if (!r.ok) throw new Error(r.reason);
  return r.duplicate;
};

describe('the same bill number', () => {
  test('spaces, dashes, slashes, case and leading zeros do not count', () => {
    for (const other of ['AB/2609/00841', 'ab-2609-841', 'ab 2609 0841', 'AB2609841', 'AB260900841']) expect(sameBillNumber('AB/2609/00841', other)).toBe(true);
  });
  test('the split of the digits, a suffix and another number do', () => {
    expect(sameBillNumber('1-12', '11-2')).toBe(false);
    expect(sameBillNumber('JK5005', 'JK5005 PI')).toBe(false);
    expect(sameBillNumber('AB-0841', 'AB-0842')).toBe(false);
    expect(sameBillNumber('SO/2609/00841', 'AB/2609/00841')).toBe(false);
  });
  test('without a digit it is no number', () => {
    for (const no of ['-', 'NIL', 'CASH', '', null]) expect(sameBillNumber(no, no)).toBe(false);
  });
});

describe('the live bill a supplier already has with this number', () => {
  test('is found on the other page too, and named with its page', async () => {
    expect(await find({ purchase_invoices: [pi('1', 'AB-77')] }, 'ab 077')).toEqual({ id: '1', kind: 'PI', invoiceNumber: 'PI-1', status: 'POSTED', fromAutoCount: false });
    expect(await find({ ap_invoices: [api('2', 'AB-77')] }, 'AB77')).toMatchObject({ id: '2', kind: 'API' });
  });

  test('brought from AutoCount: by the number it was opened under, and by its formal invoice once that is on it', async () => {
    const t = { purchase_invoices: [brought('9', 'SO/2609/01107', { supplier_invoice_ref: 'AB/2609/00840', invoice_number: 'AB/2609/00840' })] };
    for (const q of [true, false]) {
      expect(await find(t, 'SO-2609-1107', q)).toMatchObject({ id: '9', fromAutoCount: true });
      expect(await find(t, 'ab/2609/840', q)).toMatchObject({ id: '9', fromAutoCount: true });
    }
    expect(duplicateBillRefusal('AB/2609/840', (await find(t, 'AB/2609/840'))!)).toMatchObject({
      error: 'duplicate_supplier_bill',
      message: "This supplier's bill AB/2609/840 is already booked as AB/2609/00840 (POSTED), brought from AutoCount. Open that one, or cancel it first if it is wrong.",
    });
    /* AutoCount's own way of telling apart a number its supplier repeats is not that number. */
    expect(await find({ purchase_invoices: [brought('8', '1 400-X001 2026-10-31')] }, '1')).toBeNull();
  });

  test('a quotation and a formal invoice never pair, on either page; two of a kind do', async () => {
    expect(await find({ ap_invoices: [api('2', 'Q-5', { provisional: true })] }, 'Q-5', false)).toBeNull();
    expect(await find({ purchase_invoices: [pi('1', 'Q-5')] }, 'Q-5', true)).toBeNull();
    expect(await find({ ap_invoices: [api('2', 'Q-5', { provisional: true })] }, 'q 05', true)).toMatchObject({ id: '2' });
  });

  test('not a cancelled one, another supplier\'s, another company\'s, nor the bill itself', async () => {
    expect(await find({ ap_invoices: [api('2', 'AB-77', { status: 'CANCELLED' }), api('3', 'AB-77', { supplier_id: 'S2' }), api('4', 'AB-77', { company_id: 2 })] }, 'AB-77')).toBeNull();
    expect(await find({ ap_invoices: [api('2', 'AB-77')] }, 'AB-77', false, '2')).toBeNull();
  });
});
