/* A voucher cancelled while its copy stands (chew, 21 Dec 2026): a request's voucher was copied to change its date, then
   cancelled; the request went back to "to pay" although the copy had paid it, and was paid again. Pinned, through Cancel:
     · the one live copy takes the request or claim, and it stays paid; the answer and the copy's history say so;
     · either of the two may be the older one, no more than 25 days apart;
     · several on one voucher go over line by line, only to a copy with the same lines;
     · what is not its copy takes nothing, and the request waits to be paid again. */
import { Hono } from 'hono';
import { describe, expect, test } from 'vitest';
import { fakeSb, type Row } from '../scm/lib/fake-postgrest';
import { cancelPaymentVoucherHandler } from '../scm/routes/payment-vouchers';

const CO = 1;
const pv = (id: string, over: Row = {}): Row => ({ id, company_id: CO, pv_number: `HPV-${id}`, status: 'POSTED', purpose: 'OTHER', payee_name: 'FAST NET SDN BHD', total_sen: 20_000, voucher_date: '2026-11-26',
  currency: 'MYR', exchange_rate: 1, notes: 'PRQ-1 FAST NET SDN BHD — internet', payment_request_id: null, staff_receipt_id: null, petty_cash_float_id: null, debtor_code: null, ...over });
const line = (pvId: string, n: number, over: Row = {}): Row => ({ id: `${pvId}-${n}`, pv_id: pvId, line_no: n, amount_sen: 20_000, payment_request_id: null, staff_receipt_id: null, ...over });
const request = (id: string, over: Row = {}): Row => ({ id, company_id: CO, request_no: `PRQ-${id.slice(1)}`, type: 'PAYMENT', amount_sen: 20_000, status: 'PAID', ap_invoice_id: null, ap_paid_before_sen: 0, ...over });
const receipt = (id: string, over: Row = {}): Row => ({ id, company_id: CO, receipt_no: `CLM-${id.slice(1)}`, float_id: null, status: 'PAID_BACK', payback_pv_id: 'a', ...over });

/** Cancels voucher `a`. */
async function cancel(tables: Record<string, Row[]>) {
  const sb = fakeSb({ entity_audit_log: [], journal_entries: [], pv_allocations: [], acc_supplier_advances: [], staff_receipts: [], payment_requests: [request('Q1')], payment_request_lines: [], ...tables });
  const app = new Hono<{ Variables: Record<string, unknown> }>();
  app.use('*', async (c, next) => {
    c.set('supabase', sb); c.set('companyId', CO); c.set('houzsUser', { name: 'Chew', permissions_set: ['scm.payment_voucher.cancel'] });
    await next();
  });
  app.post('/v/:id/cancel', cancelPaymentVoucherHandler);
  const res = await app.request('/v/a/cancel', { method: 'POST' });
  expect(res.status).toBe(200);
  const of = (table: string, id: string) => (sb.tables[table] as Row[]).find(r => r.id === id)!;
  return { sb, of, body: (await res.json()) as { handedOver?: { pvNumber: string; papers: string[] } } };
}
/* New rows each time: the fake writes on them. */
const paidAlone = () => [pv('a', { payment_request_id: 'Q1' }), pv('b')];
const itsLines = () => [line('a', 1, { payment_request_id: 'Q1' }), line('b', 1)];

describe('a voucher cancelled while its copy stands', () => {
  test('the copy pays the request now: it stays paid, and the answer and the history say so', async () => {
    const { of, sb, body } = await cancel({ payment_vouchers: paidAlone(), payment_voucher_lines: itsLines() });
    expect(body.handedOver).toEqual({ pvNumber: 'HPV-b', papers: ['PRQ-1'] });
    expect(of('payment_vouchers', 'b')).toMatchObject({ payment_request_id: 'Q1', status: 'POSTED' });
    expect(of('payment_voucher_lines', 'b-1')).toMatchObject({ payment_request_id: 'Q1' });
    expect(of('payment_requests', 'Q1').status).toBe('PAID');
    expect((sb.tables.entity_audit_log as Row[]).filter(r => r.entity_id === 'b')).toEqual([expect.objectContaining({ note: expect.stringContaining('PRQ-1') })]);
  });

  test('a copy split over more lines, or made first, is its copy too', async () => {
    const split = await cancel({ payment_vouchers: paidAlone(), payment_voucher_lines: [itsLines()[0]!, line('b', 1, { amount_sen: 5_000 }), line('b', 2, { amount_sen: 15_000 })] });
    expect(split.of('payment_requests', 'Q1').status).toBe('PAID');
    expect(split.of('payment_voucher_lines', 'b-2')).toMatchObject({ payment_request_id: 'Q1' });
    /* Paid by the copy in November, and by a second voucher 21 days later: the second is cancelled. */
    const later = await cancel({ payment_vouchers: [pv('a', { payment_request_id: 'Q1', voucher_date: '2026-12-17' }), pv('b')], payment_voucher_lines: itsLines() });
    expect(later.body.handedOver?.pvNumber).toBe('HPV-b');
  });

  test('a claim goes with it; on a copy not posted yet it waits for the post', async () => {
    const claim = (status: string) => cancel({ payment_requests: [], staff_receipts: [receipt('R7')],
      payment_vouchers: [pv('a', { staff_receipt_id: 'R7', notes: 'CLM-7 Siti' }), pv('b', { notes: 'CLM-7 Siti', status })], payment_voucher_lines: [line('a', 1, { staff_receipt_id: 'R7' }), line('b', 1)] });
    expect((await claim('POSTED')).of('staff_receipts', 'R7')).toMatchObject({ payback_pv_id: 'b', status: 'PAID_BACK' });
    expect((await claim('DRAFT')).of('staff_receipts', 'R7')).toMatchObject({ payback_pv_id: 'b', status: 'CHECKED' });
  });

  test('one voucher for several: line by line, to a copy with the same lines only', async () => {
    const notes = 'PRQ-1 FAST NET\nCLM-7 Siti';
    const several = (amounts: number[]) => cancel({ payment_requests: [request('Q1', { amount_sen: 5_000 })], staff_receipts: [receipt('R7')],
      payment_vouchers: [pv('a', { notes }), pv('b', { notes })],
      payment_voucher_lines: [line('a', 1, { amount_sen: 5_000, payment_request_id: 'Q1' }), line('a', 2, { amount_sen: 15_000, staff_receipt_id: 'R7' }), ...amounts.map((amount_sen, i) => line('b', i + 1, { amount_sen }))] });
    const same = await several([5_000, 15_000]);
    expect(same.body.handedOver?.papers).toEqual(['PRQ-1', 'CLM-7']);
    expect(same.of('payment_vouchers', 'b').payment_request_id).toBeNull();
    expect([same.of('payment_requests', 'Q1').status, same.of('staff_receipts', 'R7').status]).toEqual(['PAID', 'PAID_BACK']);
    const other = await several([10_000, 10_000]);
    expect(other.body.handedOver).toBeUndefined();
    expect([other.of('payment_requests', 'Q1').status, other.of('staff_receipts', 'R7').status]).toEqual(['SUBMITTED', 'CHECKED']);
  });

  test.each<[string, Row]>([
    ['next month\'s', { voucher_date: '2026-12-26' }],
    ['another amount', { total_sen: 20_100 }],
    ['another payee', { payee_name: 'SLOW NET' }],
    ['only mentioning the number', { notes: 'Internet, split from PRQ-1' }],
    ['a longer number', { notes: 'PRQ-12 FAST NET SDN BHD' }],
    ['cancelled as well', { status: 'CANCELLED' }],
    ['a petty cash top-up', { petty_cash_float_id: 'F' }],
    ['paying another request', { payment_request_id: 'Q2' }],
  ])('%s: not its copy, and the request waits to be paid again', async (_what, over) => {
    const { of, body } = await cancel({ payment_requests: [request('Q1'), request('Q2')], payment_vouchers: [paidAlone()[0]!, pv('b', over)], payment_voucher_lines: itsLines() });
    expect(body.handedOver).toBeUndefined();
    expect(of('payment_requests', 'Q1').status).toBe('SUBMITTED');
  });

  test('one paying a supplier\'s bill, two that could be it, or a request another voucher pays already: nothing moves', async () => {
    const paysBill = await cancel({ payment_vouchers: paidAlone(), payment_voucher_lines: itsLines(), pv_allocations: [{ id: 'al', pv_id: 'b', ap_invoice_id: 'A', amount_sen: 20_000 }] });
    expect([paysBill.body.handedOver, paysBill.of('payment_requests', 'Q1').status]).toEqual([undefined, 'SUBMITTED']);
    const two = await cancel({ payment_vouchers: [...paidAlone(), pv('c')], payment_voucher_lines: [...itsLines(), line('c', 1)] });
    expect([two.body.handedOver, two.of('payment_requests', 'Q1').status]).toEqual([undefined, 'SUBMITTED']);
    const paidAgain = await cancel({ payment_vouchers: [...paidAlone(), pv('c', { payment_request_id: 'Q1', payee_name: 'FAST NET' })], payment_voucher_lines: [...itsLines(), line('c', 1, { payment_request_id: 'Q1' })] });
    expect(paidAgain.of('payment_vouchers', 'b').payment_request_id).toBeNull();
    expect(paidAgain.of('payment_requests', 'Q1').status).toBe('PAID');
  });
});
