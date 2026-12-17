/* The voucher list's Bank Account column (chew, 18 Nov 2026): the account each voucher's money goes to, and every account
 * when one voucher pays claims to several (chew, 16 Dec 2026: KENG hands claims in for others). */
import { describe, expect, test } from 'vitest';
import { fakeSb } from '../lib/fake-postgrest';
import { payeeBanksOf } from './payment-vouchers-listing';

const claim = (pvId: string, bankName: string, accountNo: string, accountName: string) => ({ company_id: 1, payback_pv_id: pvId, submitter_user_id: 'u-keng',
  payee_bank_name: bankName, payee_account_no: accountNo, payee_account_name: accountName });

describe('the accounts a voucher pays into', () => {
  test('claims to several accounts: each once, however its number is written; one account has no others', async () => {
    const got = await payeeBanksOf(fakeSb({
      staff_receipts: [
        claim('pv-1', 'Maybank', '1234567890', 'ALI BIN ABU'), claim('pv-1', 'CIMB Bank', '8000111222', 'AH MENG'), claim('pv-1', 'Maybank', '1234-567-890', 'Ali bin Abu'),
        claim('pv-2', 'Maybank', '1234567890', 'ALI BIN ABU'),
      ],
      staff_bank_details: [], conts_employee_bank: [],
    }), 1, [{ id: 'pv-1' }, { id: 'pv-2' }, { id: 'pv-3' }]);
    expect(got.get('pv-1')).toEqual({ bankName: 'Maybank', accountNo: '1234567890', accountName: 'ALI BIN ABU', others: [{ bankName: 'CIMB Bank', accountNo: '8000111222', accountName: 'AH MENG' }] });
    expect(got.get('pv-2')).toEqual({ bankName: 'Maybank', accountNo: '1234567890', accountName: 'ALI BIN ABU' });
    expect(got.has('pv-3')).toBe(false);
  });

  test("a supplier's voucher shows the supplier's own account", async () => {
    const got = await payeeBanksOf(fakeSb({ staff_receipts: [], staff_bank_details: [], conts_employee_bank: [] }), 1,
      [{ id: 'pv-1', supplier: { bank_name: 'Public Bank', bank_account_no: '3100222333', bank_account_name: 'STAR LED' } }]);
    expect(got.get('pv-1')).toEqual({ bankName: 'Public Bank', accountNo: '3100222333', accountName: 'STAR LED' });
  });
});
