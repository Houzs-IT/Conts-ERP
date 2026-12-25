/* A receipt carries its payment's approval code, the Ref No. a The Conts receipt prints (3 Dec 2026). Pinned: an order
   payment's and an invoice payment's code each reach their own receipt; another company's payment, or a payment with
   no code, gives null. */
import { describe, expect, test } from 'vitest';
import { fakeSb } from '../src/scm/lib/fake-postgrest';
import { withApprovalCodes } from '../src/acc/receipts';

describe('withApprovalCodes', () => {
  test("each receipt gets its own payment's code", async () => {
    const sb = fakeSb({
      mfg_sales_order_payments: [
        { id: 'sp-1', company_id: 2, approval_code: ' HLB-778812 ' },
        { id: 'sp-2', company_id: 2, approval_code: null },
        { id: 'sp-3', company_id: 9, approval_code: 'OTHER-CO' },
      ],
      sales_invoice_payments: [{ id: 'ip-1', company_id: 2, approval_code: 'MBB-55120' }],
    });
    const out = await withApprovalCodes(sb, 2, [
      { payment_source: 'SOPAY', payment_id: 'sp-1' },
      { payment_source: 'SOPAY', payment_id: 'sp-2' },
      { payment_source: 'SOPAY', payment_id: 'sp-3' },
      { payment_source: 'SIPAY', payment_id: 'ip-1' },
      { payment_source: 'SIPAY', payment_id: 'sp-1' },
    ]);
    expect(out.map((r) => r.approval_code)).toEqual(['HLB-778812', null, null, 'MBB-55120', null]);
  });
});
