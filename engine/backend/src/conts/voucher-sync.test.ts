/* What finance corrects on a voucher goes back to the requests and claims it pays (chew, 16 Nov 2026). Pinned:
     · a request alone on the voucher takes its payee; a request paid by this voucher alone takes its lines and total,
       keeping what was first asked;
     · on a voucher to several payees the line's payee prefix is not carried back; a claim takes its lines and total;
     · a part-paid request paid by an earlier voucher too keeps its lines; a cancelled voucher carries nothing;
     · a claim split over projects on its voucher keeps its whole amount, and each part the PO its money paid for (chew,
       17 Dec 2026: CLM-2612-056 came to its first line alone); one taken off the draft waits to be paid again. */
import { describe, expect, test } from 'vitest';
import { fakeSb } from '../scm/lib/fake-postgrest';
import { cameFrom, syncFromVoucherBestEffort } from './voucher-sync';

const req = (id: string, payee: string, amount: number) => ({ id, status: 'SUBMITTED', payee_name: payee, supplier_id: null, amount_sen: amount, asked_lines: null });
const qline = (id: string, q: string, amount: number, description: string) => ({ id, request_id: q, department: 'rental', sub_department_id: null, unit_id: null, maintenance_issue_id: null, project_id: null, account_code: null, amount_sen: amount, description, sort: 0 });
const pvLine = (n: number, amount: number, description: string, links: Record<string, string>) => ({ pv_id: 'PV1', line_no: n, description, amount_sen: amount, department: 'rental', sub_department_id: null, project_id: null as number | null, unit_id: null, debit_account_code: '601-0001', ...links });

describe('a voucher carries back', () => {
  test('one request: its payee, lines and total; what was asked kept', async () => {
    const sb = fakeSb({
      payment_vouchers: [{ id: 'PV1', status: 'DRAFT', payee_name: 'Tenaga Nasional Berhad', supplier_id: null, payment_request_id: 'Q1' }],
      payment_voucher_lines: [pvLine(1, 5_200, 'Electricity Oct A-12-06', { payment_request_id: 'Q1' })],
      payment_requests: [req('Q1', 'tnb', 5_000)], payment_request_lines: [qline('L1', 'Q1', 5_000, 'elec')],
      staff_receipts: [], staff_receipt_lines: [],
    });
    await syncFromVoucherBestEffort(sb, 'PV1');
    expect(sb.tables.payment_requests[0]).toMatchObject({ payee_name: 'Tenaga Nasional Berhad', amount_sen: 5_200, asked_amount_sen: 5_000 });
    expect(sb.tables.payment_request_lines.map(l => [l.description, l.amount_sen, l.account_code])).toEqual([['Electricity Oct A-12-06', 5_200, '601-0001']]);
  });
  test('several payees: no prefix carried back, payees kept; a claim takes its lines', async () => {
    const sb = fakeSb({
      payment_vouchers: [{ id: 'PV1', status: 'DRAFT', payee_name: 'Various (2)', supplier_id: null, payment_request_id: null }],
      payment_voucher_lines: [pvLine(1, 3_000, 'Ah Seng · Pipe fix', { payment_request_id: 'Q1' }), pvLine(2, 1_500, 'Siti · Detergent 5L', { staff_receipt_id: 'R1' })],
      payment_requests: [req('Q1', 'Ah Seng', 3_000)], payment_request_lines: [qline('L1', 'Q1', 3_000, 'pipe')],
      staff_receipts: [{ id: 'R1', status: 'CHECKED', payback_pv_id: 'PV1', amount_sen: 1_400 }],
      staff_receipt_lines: [{ id: 'RL1', receipt_id: 'R1', department: 'rental', unit_id: null, maintenance_issue_id: null, project_id: null, account_code: '601-0002', amount_sen: 1_400, description: 'detergent', sort: 0, purchase_order_id: 'PO1' }],
    });
    await syncFromVoucherBestEffort(sb, 'PV1');
    expect(sb.tables.payment_requests[0]).toMatchObject({ payee_name: 'Ah Seng' });
    expect(sb.tables.payment_request_lines.map(l => l.description)).toEqual(['Pipe fix']);
    expect(sb.tables.staff_receipt_lines.map(l => [l.description, l.amount_sen, l.purchase_order_id])).toEqual([['Detergent 5L', 1_500, 'PO1']]);
    expect(sb.tables.staff_receipts[0]).toMatchObject({ amount_sen: 1_500 });
  });
  test('paid by an earlier voucher too: lines kept; a cancelled voucher carries nothing', async () => {
    const sb = fakeSb({
      payment_vouchers: [{ id: 'PV0', status: 'POSTED', payee_name: 'Ah Seng', payment_request_id: 'Q1' }, { id: 'PV1', status: 'DRAFT', payee_name: 'Ah Seng', supplier_id: null, payment_request_id: 'Q1' }],
      payment_voucher_lines: [{ pv_id: 'PV0', line_no: 1, amount_sen: 1_000, payment_request_id: 'Q1' }, pvLine(1, 2_000, 'rest', { payment_request_id: 'Q1' })],
      payment_requests: [{ ...req('Q1', 'Ah Seng', 3_000), status: 'PART_PAID' }], payment_request_lines: [qline('L1', 'Q1', 3_000, 'pipe')],
      staff_receipts: [], staff_receipt_lines: [],
    });
    await syncFromVoucherBestEffort(sb, 'PV1');
    expect(sb.tables.payment_request_lines.map(l => [l.description, l.amount_sen])).toEqual([['pipe', 3_000]]);
    sb.tables.payment_vouchers[1]!.status = 'CANCELLED';
    sb.tables.payment_vouchers[1]!.payee_name = 'Someone else';
    await syncFromVoucherBestEffort(sb, 'PV1');
    expect(sb.tables.payment_requests[0]).toMatchObject({ payee_name: 'Ah Seng' });
  });
});

describe('the line each line came from', () => {
  const l = (amount_sen: number, description = '') => ({ amount_sen, description });
  const from = (now: Array<ReturnType<typeof l>>, had: Array<ReturnType<typeof l>>) => cameFrom(now, had).map(x => (x ? had.indexOf(x) : null));
  const A = l(1_000, 'PO-A');
  const B = l(500, 'PO-B');

  test('left as they were, or changed in place: each its own', () => {
    expect(from([A, B], [A, B])).toEqual([0, 1]);
    expect(from([l(900, 'PO-A'), l(650, 'PO-B, delivery')], [A, B])).toEqual([0, 1]);
  });
  test('one split, the rest added below it or at the end: each part the one split', () => {
    expect(from([l(400, 'PO-A'), l(600), B], [A, B])).toEqual([0, 0, 1]);
    expect(from([l(400, 'PO-A'), B, l(600)], [A, B])).toEqual([0, 1, 0]);
    /* The part typed like the next line, down to its amount, is still the line above's. */
    expect(from([l(500, 'PO-A'), l(500, 'PO-B'), B], [A, B])).toEqual([0, 0, 1]);
  });
  test('both split, the parts added at the end in any order', () => {
    expect(from([l(400, 'PO-A'), l(200, 'PO-B'), l(600), l(300)], [A, B])).toEqual([0, 1, 0, 1]);
    expect(from([l(400, 'PO-A'), l(200, 'PO-B'), l(300), l(600)], [A, B])).toEqual([0, 1, 1, 0]);
  });
  test('two alike stay two, in their order', () => {
    const X = l(230, 'PASS KEY');
    const Y = l(230, 'PASS KEY');
    expect(from([l(230, 'PASS KEY'), l(230, 'PASS KEY')], [X, Y])).toEqual([0, 1]);
    expect(from([l(100, 'PASS KEY'), l(130, 'PASS KEY'), l(230, 'PASS KEY')], [X, Y])).toEqual([0, 0, 1]);
  });
  test('one taken off moves no other', () => {
    const C = l(300, 'PO-C');
    expect(from([B, C], [A, B, C])).toEqual([1, 2]);
    expect(from([B, C, l(50, 'delivery')], [A, B, C])).toEqual([1, 2, 0]);
  });
  test('more than was asked: what the line above it was; with no lines before, none', () => {
    expect(from([A, B, l(80, 'delivery')], [A, B])).toEqual([0, 1, 1]);
    expect(from([l(80)], [])).toEqual([null]);
  });
});

describe('a claim finance splits on its voucher', () => {
  const claim = (over: Record<string, unknown> = {}) => ({ id: 'R1', status: 'CHECKED', payback_pv_id: 'PV1', amount_sen: 1_500, submitter_user_id: 'u-keng', payee_account_name: 'LIM WEI LIANG', ...over });
  const rline = (id: string, sort: number, amount: number, po: string | null, over: Record<string, unknown> = {}) => ({ id, receipt_id: 'R1', department: 'supply', sub_department_id: null, unit_id: null,
    maintenance_issue_id: null, project_id: null, account_code: null, amount_sen: amount, description: po, sort, purchase_order_id: po, ...over });
  const world = (pv: Record<string, unknown>, lines: Array<ReturnType<typeof pvLine>>, receipt: Record<string, unknown> = {}) => fakeSb({
    payment_vouchers: [{ id: 'PV1', status: 'DRAFT', supplier_id: null, payment_request_id: null, staff_receipt_id: null, ...pv }], payment_voucher_lines: lines,
    payment_requests: [], payment_request_lines: [], conts_staff: [{ id: 'u-keng', full_name: 'CHIN SU KENG' }],
    staff_receipts: [claim(receipt)], staff_receipt_lines: [rline('RL1', 0, 1_000, 'PO-A'), rline('RL2', 1, 500, 'PO-B')],
  });

  test('a line naming nothing on the claim\'s own voucher is the claim\'s: the whole amount, each part its PO', async () => {
    const sb = world({ payee_name: 'LIM WEI LIANG', staff_receipt_id: 'R1' }, [
      pvLine(1, 400, 'PO-A', { staff_receipt_id: 'R1' }), { ...pvLine(2, 600, '', {}), project_id: 8 }, pvLine(3, 500, 'PO-B', { staff_receipt_id: 'R1' }),
    ]);
    await syncFromVoucherBestEffort(sb, 'PV1');
    expect(sb.tables.staff_receipts[0]).toMatchObject({ amount_sen: 1_500, status: 'CHECKED', payback_pv_id: 'PV1' });
    expect(sb.tables.staff_receipt_lines.map(l => [l.amount_sen, l.project_id, l.purchase_order_id])).toEqual([[400, null, 'PO-A'], [600, 8, 'PO-A'], [500, null, 'PO-B']]);
  });
  test('its job stays with its money too', async () => {
    const sb = world({ payee_name: 'CHIN SU KENG', staff_receipt_id: 'R1' }, [pvLine(1, 1_000, 'PO-A', {}), pvLine(2, 200, 'PO-B', {}), pvLine(3, 300, 'PO-B, second unit', {})]);
    sb.tables.staff_receipt_lines[1]!.maintenance_issue_id = 'JOB-7';
    await syncFromVoucherBestEffort(sb, 'PV1');
    expect(sb.tables.staff_receipt_lines.map(l => l.maintenance_issue_id)).toEqual([null, 'JOB-7', 'JOB-7']);
  });
  test('the payee each line begins with is not carried back, whatever the voucher\'s payee was typed as', async () => {
    const sb = world({ payee_name: 'Mr Lim and others' }, [
      pvLine(1, 1_000, 'Lim Wei Liang · PO-A', { staff_receipt_id: 'R1' }), pvLine(2, 300, 'CHIN SU KENG · PO-B', { staff_receipt_id: 'R1' }), pvLine(3, 200, 'Toilet · pipe', { staff_receipt_id: 'R1' }),
    ]);
    await syncFromVoucherBestEffort(sb, 'PV1');
    expect(sb.tables.staff_receipt_lines.map(l => l.description)).toEqual(['PO-A', 'PO-B', 'Toilet · pipe']);
  });
  test('on a "Various" voucher too, only the payee goes', async () => {
    const sb = world({ payee_name: 'Various (2)' }, [pvLine(1, 1_000, 'LIM WEI LIANG · PO-A', { staff_receipt_id: 'R1' }), pvLine(2, 500, 'Toilet · pipe', { staff_receipt_id: 'R1' })]);
    await syncFromVoucherBestEffort(sb, 'PV1');
    expect(sb.tables.staff_receipt_lines.map(l => l.description)).toEqual(['PO-A', 'Toilet · pipe']);
  });
  test('a claim with no line left on the draft waits to be paid again, as it was; a posted voucher lets none go', async () => {
    const other = [pvLine(1, 900, 'x', { staff_receipt_id: 'R2' })];
    const sb = world({ payee_name: 'Various (2)' }, other);
    sb.tables.staff_receipts.push({ ...claim(), id: 'R2', amount_sen: 900 });
    await syncFromVoucherBestEffort(sb, 'PV1');
    expect(sb.tables.staff_receipts.map(r => [r.id, r.status, r.payback_pv_id, r.amount_sen])).toEqual([['R1', 'CHECKED', null, 1_500], ['R2', 'CHECKED', 'PV1', 900]]);
    expect(sb.tables.staff_receipt_lines.filter(l => l.receipt_id === 'R1')).toHaveLength(2);
    const posted = world({ payee_name: 'Various (2)', status: 'POSTED' }, other);
    posted.tables.staff_receipts.push({ ...claim(), id: 'R2', amount_sen: 900 });
    await syncFromVoucherBestEffort(posted, 'PV1');
    expect(posted.tables.staff_receipts.map(r => r.payback_pv_id)).toEqual(['PV1', 'PV1']);
  });
});
