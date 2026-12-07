/* The voucher list's Unit / Project column (chew, 4 Dec 2026): each voucher's units and projects, from its own lines and
 * from the lines of the AP invoices it pays, each once in line order; a failed read leaves the column empty. */
import { describe, expect, test } from 'vitest';
import { fakeSb } from '../lib/fake-postgrest';
import { pvIdsMatching, sortByComputed, voucherSources } from './payment-vouchers-listing';
import type { CompanyScopeCtx } from '../lib/companyScope';

const ctx = (companyId: number | undefined): CompanyScopeCtx => ({ get: (k: string) => (k === 'companyId' ? companyId : undefined) }) as unknown as CompanyScopeCtx;

const world = () => ({
  payment_voucher_lines: [
    { company_id: 1, pv_id: 'pv-1', line_no: 1, unit_id: 'u-1', project_id: null, payment_request_id: 'prq-1' },
    { company_id: 1, pv_id: 'pv-1', line_no: 2, unit_id: 'u-1', project_id: null, payment_request_id: 'prq-2' },
    { company_id: 1, pv_id: 'pv-1', line_no: 3, unit_id: null, project_id: 7 },
    { company_id: 1, pv_id: 'pv-2', line_no: 1, unit_id: null, project_id: null },
    { company_id: 1, pv_id: 'pv-3', line_no: 1, unit_id: null, project_id: null },
  ],
  pv_allocations: [{ company_id: 1, pv_id: 'pv-2', ap_invoice_id: 'api-1', created_at: '2026-11-30T00:00:00Z' }],
  ap_invoice_lines: [
    { company_id: 1, invoice_id: 'api-1', line_no: 1, unit_id: 'u-2', project_id: null },
    { company_id: 1, invoice_id: 'api-1', line_no: 2, unit_id: null, project_id: 7 },
  ],
  conts_units: [
    { id: 'u-1', building: 'SKYLINE EMBASSY', unit_number: 'B-43A-08', unit_code: null },
    { id: 'u-2', building: 'ASTRUM', unit_number: 'R1622', unit_code: 'R-16-22' },
  ],
  conts_maintenance_jobs: [],
  conts_staff: [{ id: 's-ivy', full_name: 'Ivy' }, { id: 's-anson', full_name: 'Anson' }, { id: 's-fong', full_name: 'Fong' }, { id: 's-kim', full_name: 'Kim' }],
  staff_receipts: [{ id: 'sr-1', company_id: 1, submitter_user_id: 's-fong' }],
  petty_cash_floats: [{ id: 'pcf-1', company_id: 1, keeper_user_id: 's-kim' }],
  payment_requests: [
    { id: 'prq-1', company_id: 1, ap_invoice_id: null, wanted_on: '2026-12-10', requester_user_id: 's-ivy' },
    { id: 'prq-2', company_id: 1, ap_invoice_id: null, wanted_on: '2026-12-05', requester_user_id: 's-ivy' },
    { id: 'prq-3', company_id: 1, ap_invoice_id: 'api-1', wanted_on: '2026-12-08', requester_user_id: 's-anson' },
    { id: 'prq-4', company_id: 1, ap_invoice_id: null, wanted_on: null },
  ],
  projects: [{ id: 7, company_id: 1, code: 'P-007', name: 'Chen reno' }],
});

describe('the units and projects each voucher is for', () => {
  test("its own lines' unit and project, each once; an AP payment names its bills' units and projects", async () => {
    const got = await voucherSources(fakeSb(world()), ctx(1), [{ id: 'pv-1' }, { id: 'pv-2' }, { id: 'pv-3', payment_request_id: 'prq-4' }]);
    expect(got.get('pv-1')?.targets).toEqual(['SKYLINE EMBASSY B-43A-08', 'P-007 Chen reno']);
    expect(got.get('pv-2')?.targets).toEqual(['ASTRUM R-16-22', 'P-007 Chen reno']);
    expect(got.get('pv-3')?.targets).toEqual([]);
  });

  test('Wanted by: the soonest of its requests (on its lines, or behind an AP invoice it pays); none is null', async () => {
    const got = await voucherSources(fakeSb(world()), ctx(1), [{ id: 'pv-1' }, { id: 'pv-2' }, { id: 'pv-3', payment_request_id: 'prq-4' }]);
    expect(got.get('pv-1')?.wantedOn).toBe('2026-12-05');
    expect(got.get('pv-2')?.wantedOn).toBe('2026-12-08');
    expect(got.get('pv-3')?.wantedOn).toBeNull();
  });

  test('a read that fails leaves the column empty, not the list', async () => {
    const got = await voucherSources(fakeSb(world(), { payment_voucher_lines: ['unit_id'] }), ctx(1), [{ id: 'pv-1' }]);
    expect(got.size).toBe(0);
  });

  test('Requester: who asked for each request it pays, whose claim it pays back, who keeps the float it tops up', async () => {
    const got = await voucherSources(fakeSb(world()), ctx(1), [
      { id: 'pv-1' }, { id: 'pv-2', staff_receipt_id: 'sr-1' }, { id: 'pv-3', payment_request_id: 'prq-4', petty_cash_float_id: 'pcf-1' },
    ]);
    expect(got.get('pv-1')?.requesters).toEqual(['Ivy']);
    expect(got.get('pv-2')?.requesters).toEqual(['Anson', 'Fong']);
    expect(got.get('pv-3')?.requesters).toEqual(['Kim']);
  });
});

/* Searching the voucher list by what it pays (finance, 7 Dec 2026): a claim or request number, a requester, a unit. */
describe('search by what each voucher pays', () => {
  const searchWorld = () => {
    const w = world() as Record<string, Array<Record<string, unknown>>>;
    w.payment_vouchers = [
      { id: 'pv-1', company_id: 1, voucher_date: '2026-12-01', payment_request_id: null, staff_receipt_id: null, petty_cash_float_id: null },
      { id: 'pv-2', company_id: 1, voucher_date: '2026-12-02', payment_request_id: null, staff_receipt_id: 'sr-1', petty_cash_float_id: null },
      { id: 'pv-3', company_id: 1, voucher_date: '2026-12-03', payment_request_id: null, staff_receipt_id: null, petty_cash_float_id: 'pcf-1' },
    ];
    w.payment_requests = w.payment_requests!.map((r, i) => ({ ...r, request_no: `PRQ-2612-00${i + 1}` }));
    w.staff_receipts = [{ id: 'sr-1', company_id: 1, submitter_user_id: 's-fong', receipt_no: 'CLM-2611-008', payback_pv_id: null, float_id: null }];
    return w;
  };
  const find = (term: string) => pvIdsMatching(fakeSb(searchWorld()), ctx(1), term).then((ids) => [...ids].sort());

  test('a claim number finds the voucher paying it back; a request number the voucher whose line pays it', async () => {
    expect(await find('CLM-2611-008')).toEqual(['pv-2']);
    expect(await find('prq-2612-002')).toEqual(['pv-1']);
  });
  test("a requester's name finds the vouchers for their requests, claims and float", async () => {
    expect(await find('ivy')).toEqual(['pv-1']);
    expect(await find('Fong')).toEqual(['pv-2']);
    expect(await find('Kim')).toEqual(['pv-3']);
    /* Anson's request is behind the AP invoice pv-2 pays. */
    expect(await find('anson')).toEqual(['pv-2']);
  });
  test('a unit as the Unit / Project column names it, or a project', async () => {
    expect(await find('ASTRUM R-16-22')).toEqual(['pv-2']);
    expect(await find('skyline embassy')).toEqual(['pv-1']);
    expect(await find('Chen reno')).toEqual(['pv-1', 'pv-2']);
  });
  test('one letter, or nothing that matches, finds nothing more', async () => {
    expect(await find('a')).toEqual([]);
    expect(await find('ZZZ-NOTHING')).toEqual([]);
  });
});

describe('sorting by a column the list works out', () => {
  const rows = [
    { id: 'a', voucher_date: '2026-12-01', wanted_on: '2026-12-09', requesters: ['Kim'], targets: [], payee_bank: { accountNo: '222' } },
    { id: 'b', voucher_date: '2026-12-02', wanted_on: null, requesters: [], targets: ['ASTRUM R-16-22'], payee_bank: null },
    { id: 'c', voucher_date: '2026-12-03', wanted_on: '2026-12-05', requesters: ['Anson'], targets: ['SKYLINE'], payee_bank: { accountNo: '111' } },
  ];
  const order = (key: string, asc: boolean) => sortByComputed(rows, key, asc).map((r) => r.id);
  test('either way, the empty ones last', () => {
    expect(order('wanted_on', true)).toEqual(['c', 'a', 'b']);
    expect(order('wanted_on', false)).toEqual(['a', 'c', 'b']);
    expect(order('requesters', true)).toEqual(['c', 'a', 'b']);
    expect(order('targets', true)).toEqual(['b', 'c', 'a']);
    expect(order('payee_bank', false)).toEqual(['a', 'c', 'b']);
  });
});
