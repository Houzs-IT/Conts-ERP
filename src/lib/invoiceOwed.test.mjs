// Formal invoices owed (chew, 18 Dec 2026): what finance needs a formal invoice for is listed for the person on My claims
// (Invoice owed) and the portal, owed ones first, and says what finance asked for.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, next) {
  try { return await next(s, c); } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return next(s + '.ts', c); throw e; }
}`));

const { owedFileHref, owedItems, owedWords } = await import('./invoiceOwed.ts');

const QUOTE = { id: 'F1', fileName: 'quote.pdf', mime: 'application/pdf' };
const SENT = { id: 'F2', fileName: 'invoice.pdf', mime: 'application/pdf', officialDoc: true };
const fi = (state, extra = {}) => ({ state, note: null, at: null, by: null, auto: false, ...extra });
const request = (id, no, createdAt, formalInvoice, extra = {}) => ({
  id, requestNo: no, type: 'PAYMENT', payeeName: 'ACE TILES', amountSen: 120000, status: 'PAID', reason: null, createdAt, wantedOn: null, note: null,
  lines: [{ description: 'Tiles' }, { description: null }], files: [], vouchers: [], formalInvoice, ...extra,
});
const receipt = (id, no, spendDate, formalInvoice) => ({
  id, receiptNo: no, submitterName: 'Wei Wen', floatId: null, spendDate, amountSen: 4500, vendorName: 'Hardware', note: null, status: 'CHECKED',
  rejectReason: null, lines: [{ description: 'Bolts' }], files: [], formalInvoice,
});

test('owed ones first, then those sent; newest first in each; one with nothing owed is left out', () => {
  const items = owedItems({
    requests: [
      request('Q1', 'PRQ-2612-001', '2026-12-01T02:00:00Z', fi('RECEIVED')),
      request('Q2', 'PRQ-2612-002', '2026-12-02T02:00:00Z', fi('OWED', { auto: true }), { apInvoice: { invoiceNumber: 'HCAPI-2612-002', provisional: true }, files: [QUOTE, SENT] }),
      request('Q3', 'PRQ-2612-003', '2026-12-03T02:00:00Z', null),
    ],
    receipts: [receipt('R1', 'CLM-2612-001', '2026-12-05', fi('OWED', { note: 'The tax invoice' }))],
  });
  assert.deepEqual(items.map(o => `${o.no}:${o.formalInvoice.state}`), ['CLM-2612-001:OWED', 'PRQ-2612-002:OWED', 'PRQ-2612-001:RECEIVED']);
  assert.deepEqual(items[1], {
    kind: 'request', id: 'Q2', no: 'PRQ-2612-002', on: '2026-12-02', from: 'ACE TILES', what: 'Tiles', amountSen: 120000,
    formalInvoice: fi('OWED', { auto: true }), quotation: 'HCAPI-2612-002', papers: [QUOTE],
  });
  assert.equal(items[0].kind, 'receipt');
  assert.equal(items[0].from, 'Hardware');
  assert.deepEqual(owedItems(null), []);
});

test('what it says: what finance asked for, a quotation, or that it was sent', () => {
  assert.equal(owedWords({ formalInvoice: fi('OWED', { note: 'The tax invoice' }), quotation: null }), 'Finance asked for: The tax invoice');
  assert.equal(owedWords({ formalInvoice: fi('OWED', { auto: true }), quotation: 'HCAPI-2612-002' }),
    "Paid on the quotation HCAPI-2612-002: send the supplier's formal invoice.");
  assert.equal(owedWords({ formalInvoice: fi('OWED'), quotation: null }), 'Finance needs the formal invoice.');
  assert.equal(owedWords({ formalInvoice: fi('RECEIVED', { note: 'The tax invoice' }), quotation: null }), 'Sent. Waiting for finance to check it.');
});

test('the quotation and papers sent with it open from the list; the formal invoice sent later is left out', () => {
  const [o] = owedItems({ requests: [request('Q2', 'PRQ-2612-002', '2026-12-02T02:00:00Z', fi('OWED', { auto: true }), { files: [QUOTE, SENT] })], receipts: [] });
  assert.deepEqual(o.papers, [QUOTE]);
  assert.equal(owedFileHref(o, 'F1'), '/api/claims/requests/Q2/files/F1');
  assert.equal(owedFileHref({ kind: 'receipt', id: 'R1' }, 'F9'), '/api/claims/receipts/R1/files/F9');
});
