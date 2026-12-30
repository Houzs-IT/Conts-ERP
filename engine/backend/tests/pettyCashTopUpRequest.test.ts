// A petty cash keeper's top-up ask is a payment request (chew, 26 Nov 2026): its key names the float it tops up.
import { describe, expect, test } from 'vitest';
import { checkClaimLinks } from '../src/conts/combined-voucher';
import { askTopUp, TOP_UP_KEY, topUpFloatOf, topUpsDue } from '../src/conts/petty-cash-topup';
import { fakeSb, publicTablesOnly } from '../src/scm/lib/fake-postgrest';

describe('topUpFloatOf', () => {
  test('a top-up request names its float', () => {
    expect(topUpFloatOf(`${TOP_UP_KEY}1484447e-75eb-4dff-a2a7-30fa24dc1a71:1764150000000`)).toBe('1484447e-75eb-4dff-a2a7-30fa24dc1a71');
  });
  test('any other request is not a top-up', () => {
    expect(topUpFloatOf('utility:batch:TNB')).toBeNull();
    expect(topUpFloatOf(null)).toBeNull();
    expect(topUpFloatOf(TOP_UP_KEY)).toBeNull();
  });
});

/* finance, 24 Dec 2026: the float was raised from RM 1,000 to RM 2,000 after the keeper asked for RM 1,139.45. */
const CO = 1;
const float = { id: 'F1', company_id: CO, department_id: 'pm', keeper_user_id: 'u1', float_sen: 200_000, warn_pct: 20, active: true, topup_requested_at: null, account_code: '315-0070', opening_sen: 0 };
const asked = { id: 'Q1', company_id: CO, request_no: 'PRQ-2612-553', status: 'SUBMITTED', source_key: `${TOP_UP_KEY}F1:1`, amount_sen: 113_945 };
const world = (requests: Array<Record<string, unknown>>, vouchers: Array<Record<string, unknown>> = []) => publicTablesOnly(fakeSb({
  payment_requests: requests, payment_request_lines: [], payment_vouchers: vouchers, payment_voucher_lines: [], petty_cash_floats: [{ ...float }], petty_cash_events: [],
  staff_receipts: [{ id: 'R1', company_id: CO, float_id: 'F1', amount_sen: 13_945, status: 'CHECKED' }], ap_invoices: [],
  conts_departments: [{ id: 'pm', name: 'Property Management' }], conts_staff: [{ id: 'u1', full_name: 'Fong' }],
}), ['conts_departments', 'conts_staff']);

describe('what an open top-up needs now', () => {
  test('follows the float as it stands, not the amount asked; paid and other requests carry nothing', async () => {
    const rows = [asked, { ...asked, id: 'Q2', status: 'PAID' }, { ...asked, id: 'Q3', source_key: null }];
    const due = await topUpsDue(world(rows), CO, rows);
    expect([...due.keys()]).toEqual(['Q1']);
    expect(due.get('Q1')).toEqual({ floatId: 'F1', departmentName: 'Property Management', accountCode: '315-0070', floatSen: 200_000, balanceSen: -13_945, toPaySen: 213_945 });
  });
});

describe('an ordinary voucher never pays a top-up request', () => {
  test('refused by name, as the float would stay empty', async () => {
    const r = await checkClaimLinks(world([asked]), CO, [{ paymentRequestId: 'Q1' }], 1);
    expect(r).toMatchObject({ ok: false, status: 409, body: { message: expect.stringContaining('PRQ-2612-553 tops a petty cash float up') } });
    expect(await checkClaimLinks(world([{ ...asked, source_key: null }]), CO, [{ paymentRequestId: 'Q1' }], 1)).toMatchObject({ ok: true });
  });
});

describe('asking while finance prepares one', () => {
  const draft = { id: 'PV1', company_id: CO, status: 'DRAFT', petty_cash_float_id: 'F1' };
  test('no second request while a draft tops the float up; asked once it is cancelled', async () => {
    const sb = world([], [draft]);
    expect(await askTopUp(sb, CO, 'u1', float)).toMatchObject({ ok: false, status: 409, error: 'top_up_open', message: 'Finance is already preparing your top-up.' });
    expect(sb.tables.payment_requests).toHaveLength(0);
    sb.tables.payment_vouchers[0]!.status = 'CANCELLED';
    expect(await askTopUp(sb, CO, 'u1', float)).toMatchObject({ ok: true, created: true, amountSen: 213_945 });
  });
});
