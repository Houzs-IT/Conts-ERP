/* One voucher for several payment requests and staff claims (chew, 16 Nov 2026). Pinned:
     · ticked requests to different payees and a claim become one ordinary voucher ("Various"), each line on the account
       finance chose and naming what it pays; the bank on the claim goes into the notes;
     · posting settles each by its own lines (a part paid one, the rest later); cancelling puts them back;
     · a request already on a draft, or paid through an AP invoice, is refused by name and nothing is made. */
import { Hono } from 'hono';
import { afterEach, describe, expect, test } from 'vitest';
import { fakeSb, publicTablesOnly } from '../scm/lib/fake-postgrest';
import { combinedVoucherHandler } from './combined-voucher';
import { afterVoucherCancelledBestEffort, afterVoucherPostedBestEffort } from './claims-voucher-hooks';
import { claimsDeps, FULL_KEY } from './petty-cash-routes';
/* eslint-disable @typescript-eslint/no-explicit-any -- Hono context and PostgREST client, untyped as in the routes they test */

const CO = 1;
const req = (id: string, no: string, payee: string, amount: number) => ({ id, company_id: CO, request_no: no, type: 'PAYMENT', requester_user_id: 'u1', supplier_id: null, payee_name: payee,
  payee_to_check: true, note: null, amount_sen: amount, status: 'SUBMITTED', ap_invoice_id: null, ap_paid_before_sen: 0 });
const line = (id: string, requestId: string, amount: number, extra: Record<string, unknown> = {}) => ({ id, request_id: requestId, department: 'rental', unit_id: null, maintenance_issue_id: null,
  project_id: null, account_code: null, amount_sen: amount, description: `Line ${id}`, sort: 0, ...extra });

const world = () => publicTablesOnly(fakeSb({
  payment_requests: [req('Q1', 'PRQ-2611-001', 'Ah Seng Plumbing', 3_000), req('Q2', 'PRQ-2611-002', 'Kedai Lim', 2_000)],
  payment_request_lines: [line('L1', 'Q1', 3_000, { unit_id: 'UNIT-A01' }), line('L2', 'Q2', 2_000)],
  staff_receipts: [{ id: 'R1', company_id: CO, receipt_no: 'RC-2611-001', submitter_user_id: 'u-siti', float_id: null, status: 'CHECKED', payback_pv_id: null,
    payee_bank_name: 'Maybank', payee_account_no: '1234567890', payee_account_name: 'SITI' }],
  staff_receipt_lines: [{ id: 'RL1', receipt_id: 'R1', department: 'rental', unit_id: null, maintenance_issue_id: null, project_id: null, account_code: '601-0002', amount_sen: 1_500, description: 'Detergent', sort: 0 }],
  staff_bank_details: [], conts_employee_bank: [], conts_staff: [{ id: 'u-siti', full_name: 'Siti' }],
  payment_vouchers: [], payment_voucher_lines: [], petty_cash_floats: [], ap_invoices: [], pv_allocations: [], staff_receipt_recoveries: [],
}), ['conts_staff', 'conts_employee_bank']);

const finance = (sb: ReturnType<typeof world>) => {
  const a = new Hono<{ Variables: Record<string, unknown> }>();
  a.use('*', async (c, next) => { c.set('supabase', sb); c.set('companyId', CO); c.set('houzsUser', { name: 'Chew', permissions_set: new Set([FULL_KEY]) }); await next(); });
  a.post('/v', combinedVoucherHandler);
  return a;
};
const post = (a: Hono<any>, body: unknown) => a.request('/v', { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } });
const realCreate = claimsDeps.createVoucher;
afterEach(() => { claimsDeps.createVoucher = realCreate; });
const capture = (sb: ReturnType<typeof world>) => {
  const bodies: Array<Record<string, any>> = [];
  claimsDeps.createVoucher = async (_c, b) => {
    bodies.push(b);
    const id = `PV${bodies.length}`;
    sb.tables.payment_vouchers.push({ id, company_id: CO, pv_number: id, status: 'DRAFT', submitted_at: null, payment_request_id: null, staff_receipt_id: null, voucher_date: '2026-11-16', petty_cash_float_id: null });
    (b.lines as Array<{ debitAccountCode: string; amountSen: number }>).forEach((l, i) => sb.tables.payment_voucher_lines.push({ id: `${id}-${i + 1}`, pv_id: id, company_id: CO, line_no: i + 1, debit_account_code: l.debitAccountCode, amount_sen: l.amountSen }));
    return { ok: true, id, pvNumber: id };
  };
  return bodies;
};

describe('one voucher for what was ticked', () => {
  test('different payees and a claim: one ordinary voucher, each line naming what it pays', async () => {
    const sb = world();
    const bodies = capture(sb);
    /* No account on L2: refused by name, nothing made. */
    const missing = await post(finance(sb), { requestIds: ['Q1', 'Q2'], receiptIds: ['R1'], bankAccountCode: '310-0010', accounts: { L1: '601-0001' } });
    expect(missing.status).toBe(409);
    expect((await missing.json() as { message: string }).message).toContain('PRQ-2611-002');
    expect(bodies).toHaveLength(0);
    const res = await post(finance(sb), { requestIds: ['Q1', 'Q2'], receiptIds: ['R1'], bankAccountCode: '310-0010', accounts: { L1: '601-0001', L2: '601-0003' } });
    expect(res.status).toBe(201);
    expect(bodies[0]).toMatchObject({ purpose: 'OTHER', payeeName: 'Various (3)', creditAccountCode: '310-0010' });
    expect(bodies[0]!.lines.map((l: { debitAccountCode: string; amountSen: number }) => [l.debitAccountCode, l.amountSen])).toEqual([['601-0001', 3_000], ['601-0003', 2_000], ['601-0002', 1_500]]);
    expect(String(bodies[0]!.notes)).toContain('Maybank 1234567890');
    expect(sb.tables.payment_voucher_lines.map(l => [l.payment_request_id, l.staff_receipt_id, l.unit_id])).toEqual([['Q1', null, 'UNIT-A01'], ['Q2', null, null], [null, 'R1', null]]);
    expect(sb.tables.payment_vouchers[0]).toMatchObject({ payment_request_id: null, staff_receipt_id: null });
    expect(sb.tables.staff_receipts[0].payback_pv_id).toBe('PV1');
    /* Ticked again while on the draft: refused, the same money is never on two vouchers. */
    expect((await post(finance(sb), { requestIds: ['Q1'], bankAccountCode: '310-0010', accounts: { L1: '601-0001' } })).status).toBe(409);

    sb.tables.payment_vouchers[0]!.status = 'POSTED';
    await afterVoucherPostedBestEffort(sb, 'PV1');
    expect(sb.tables.payment_requests.map(q => q.status)).toEqual(['PAID', 'PAID']);
    expect(sb.tables.staff_receipts[0].status).toBe('PAID_BACK');
    sb.tables.payment_vouchers[0]!.status = 'CANCELLED';
    await afterVoucherCancelledBestEffort(sb, 'PV1');
    expect(sb.tables.payment_requests.map(q => q.status)).toEqual(['SUBMITTED', 'SUBMITTED']);
    expect(sb.tables.staff_receipts[0]).toMatchObject({ status: 'CHECKED', payback_pv_id: null });
  });

  test('one request alone is also named on the voucher; one paid through an AP invoice is refused', async () => {
    const sb = world();
    capture(sb);
    expect((await post(finance(sb), { requestIds: ['Q1'], bankAccountCode: '310-0010', accounts: { L1: '601-0001' } })).status).toBe(201);
    expect(sb.tables.payment_vouchers[0]).toMatchObject({ payment_request_id: 'Q1' });
    sb.tables.ap_invoices.push({ id: 'API-1', invoice_number: 'HCAPI-2611-001', status: 'POSTED' });
    sb.tables.payment_requests[1]!.ap_invoice_id = 'API-1';
    const res = await post(finance(sb), { requestIds: ['Q2'], bankAccountCode: '310-0010', accounts: { L2: '601-0003' } });
    expect(res.status).toBe(409);
    expect((await res.json() as { message: string }).message).toContain('HCAPI-2611-001');
  });
});

/* The New voucher form opened from payment requests (chew, 16 Nov 2026: the accounts are chosen on the voucher): each
   line names what it pays; checked before the voucher is written, linked after. */
describe('a voucher made on the New voucher form from requests', () => {
  test('links checked first; then each line names its request, a claim takes the voucher', async () => {
    const { checkClaimLinks, linkClaimsToVoucher } = await import('./combined-voucher');
    const sb = world();
    expect(await checkClaimLinks(sb, CO, undefined, 2)).toEqual({ ok: true, links: [] });
    expect(await checkClaimLinks(sb, CO, [{ paymentRequestId: 'Q1' }], 2)).toMatchObject({ ok: false, status: 400 });
    sb.tables.payment_requests[1]!.status = 'WITHDRAWN';
    expect(await checkClaimLinks(sb, CO, [{ paymentRequestId: 'Q1' }, { paymentRequestId: 'Q2' }], 2)).toMatchObject({ ok: false, body: { message: expect.stringContaining('PRQ-2611-002') } });
    sb.tables.payment_requests[1]!.status = 'SUBMITTED';
    const ok = await checkClaimLinks(sb, CO, [{ paymentRequestId: 'Q1' }, { staffReceiptId: 'R1' }], 2);
    if (!ok.ok) throw new Error('the links should pass');
    sb.tables.payment_vouchers.push({ id: 'PV9', company_id: CO, pv_number: 'PV9', status: 'DRAFT', payment_request_id: null, staff_receipt_id: null });
    sb.tables.payment_voucher_lines.push({ id: 'a', pv_id: 'PV9', line_no: 1, amount_sen: 3_000 }, { id: 'b', pv_id: 'PV9', line_no: 2, amount_sen: 1_500 });
    expect(await linkClaimsToVoucher(sb, 'PV9', ok.links)).toBeNull();
    expect(sb.tables.payment_voucher_lines.map(l => [l.payment_request_id, l.staff_receipt_id])).toEqual([['Q1', null], [null, 'R1']]);
    expect(sb.tables.staff_receipts[0].payback_pv_id).toBe('PV9');
    /* Q1 is on that draft now: a second voucher for it is refused. */
    expect(await checkClaimLinks(sb, CO, [{ paymentRequestId: 'Q1' }], 1)).toMatchObject({ ok: false, body: { message: expect.stringContaining('PV9') } });
  });

  /* chew, 17 Dec 2026: finance split claims over projects on their vouchers, and each claim came to its first line. */
  test('a line naming nothing pays what the line above it pays; one above them all, the first named', async () => {
    const { checkClaimLinks } = await import('./combined-voucher');
    const links = async (raw: unknown[]) => { const r = await checkClaimLinks(world(), CO, raw, raw.length); return r.ok ? r.links.map(l => l.paymentRequestId ?? l.staffReceiptId) : r.body; };
    expect(await links([{ staffReceiptId: 'R1' }, null, { paymentRequestId: null, staffReceiptId: null }])).toEqual(['R1', 'R1', 'R1']);
    expect(await links([null, { staffReceiptId: 'R1' }, {}, { paymentRequestId: 'Q1' }, {}])).toEqual(['R1', 'R1', 'R1', 'Q1', 'Q1']);
    expect(await links([null, {}])).toEqual([null, null]);
  });
});

/* chew, 16 Dec 2026: KENG hands claims in for others, so the money goes to another person's account. */
describe('claims one person hands in for others', () => {
  const forOther = (sb: ReturnType<typeof world>) => {
    sb.tables.staff_receipts.push({ id: 'R3', company_id: CO, receipt_no: 'RC-2611-003', submitter_user_id: 'u-siti', float_id: null, status: 'CHECKED', payback_pv_id: null,
      payee_bank_name: 'CIMB Bank', payee_account_no: '8000111222', payee_account_name: 'AH MENG' });
    sb.tables.staff_receipt_lines.push({ id: 'RL4', receipt_id: 'R3', department: 'rental', unit_id: null, maintenance_issue_id: null, project_id: null, account_code: '601-0002', amount_sen: 900, description: 'Paint', sort: 0 });
  };

  test('one for someone else is paid to them', async () => {
    const sb = world();
    const bodies = capture(sb);
    forOther(sb);
    expect((await post(finance(sb), { receiptIds: ['R3'], bankAccountCode: '310-0010' })).status).toBe(201);
    expect(bodies[0]).toMatchObject({ payeeName: 'AH MENG', notes: 'RC-2611-003 Siti — CIMB Bank 8000111222 (AH MENG)' });
  });

  test("with the person's own on the same voucher, two payees, each line under who is paid", async () => {
    const sb = world();
    const bodies = capture(sb);
    forOther(sb);
    expect((await post(finance(sb), { receiptIds: ['R1', 'R3'], bankAccountCode: '310-0010' })).status).toBe(201);
    expect(bodies[0]!.payeeName).toBe('Various (2)');
    expect((bodies[0]!.lines as Array<{ description: string }>).map(l => l.description)).toEqual(['Siti · Detergent', 'AH MENG · Paint']);
  });
});

/* A claim needs no Check of its own (chew, 30 Nov 2026: 选account的动作本来就应该是在pv 还是ap invoice): one handed in
   goes on the voucher, which checks it, its owner recovery brought within the voucher's lines, and the account chosen
   on the voucher carried back to the claim. */
describe('a handed-in claim paid back by voucher', () => {
  test('the voucher takes it, checks it and gives it its accounts', async () => {
    const sb = world();
    capture(sb);
    sb.tables.staff_receipts.push({ id: 'R2', company_id: CO, receipt_no: 'CLM-2611-079', submitter_user_id: 'u-siti', float_id: null, status: 'HANDED_IN', payback_pv_id: null,
      payee_bank_name: 'Hong Leong Bank', payee_account_no: '39550182723', payee_account_name: 'SITI', amount_sen: 400 });
    sb.tables.staff_receipt_lines.push(
      { id: 'RL2', receipt_id: 'R2', department: 'rental', unit_id: 'UNIT-D3807', maintenance_issue_id: null, project_id: null, account_code: null, amount_sen: 230, description: 'PASS KEY', sort: 0 },
      { id: 'RL3', receipt_id: 'R2', department: 'rental', unit_id: 'UNIT-D2105', maintenance_issue_id: null, project_id: null, account_code: null, amount_sen: 170, description: 'PASS KEY', sort: 1 });
    sb.tables.staff_receipt_recoveries.push({ receipt_id: 'R2', unit_id: 'UNIT-D3807', amount_sen: 500, adjustment_id: null });
    const res = await post(finance(sb), { receiptIds: ['R2'], bankAccountCode: '310-0010', accounts: { RL2: '605-0001', RL3: '605-0001' } });
    expect(res.status).toBe(201);
    expect(sb.tables.staff_receipts[1]).toMatchObject({ status: 'CHECKED', payback_pv_id: 'PV1', checked_by: 'Chew' });
    expect(sb.tables.staff_receipt_recoveries[0]).toMatchObject({ unit_id: 'UNIT-D3807', amount_sen: 230 });
    expect(sb.tables.staff_receipt_lines.filter(l => l.receipt_id === 'R2').map(l => l.account_code)).toEqual(['605-0001', '605-0001']);
    sb.tables.payment_vouchers[0]!.status = 'POSTED';
    await afterVoucherPostedBestEffort(sb, 'PV1');
    expect(sb.tables.staff_receipts[1].status).toBe('PAID_BACK');
  });
});
