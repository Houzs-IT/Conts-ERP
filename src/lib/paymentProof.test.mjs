// node --test src/lib/paymentProof.test.mjs. Walk W5-7 (26 Dec 2026): My claims showed a draft voucher's file as
// "Payment proof from finance" while the request still waited for payment. The proof section shows once a voucher
// paying the request is posted; the engine serves only posted vouchers' files (my-claims-routes.test.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { hasPaymentProof } from './paymentProof.ts';

test('a draft or cancelled voucher gives no proof section; a posted one does', () => {
  assert.equal(hasPaymentProof({ vouchers: [] }), false);
  assert.equal(hasPaymentProof({ vouchers: [{ status: 'DRAFT' }] }), false);
  assert.equal(hasPaymentProof({ vouchers: [{ status: 'CANCELLED' }] }), false);
  assert.equal(hasPaymentProof({ vouchers: [{ status: 'CANCELLED' }, { status: 'POSTED' }] }), true);
});

test('My claims asks hasPaymentProof before it shows the proof, and lets the voucher number wrap', () => {
  const page = readFileSync(new URL('../pages/MyClaimsPage.tsx', import.meta.url), 'utf8');
  assert.ok(/hasPaymentProof\(request\) && <PaidPapers/.test(page), 'the proof section waits for a posted voucher');
  assert.ok(/label: 'Payment voucher', value: <WrappedFact text=\{vouchers\} \/>/.test(page), 'the voucher cell wraps instead of clipping');
});
