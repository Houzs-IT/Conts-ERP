/* The voucher list's Unit / Project column (chew, 4 Dec 2026): each voucher's units and projects, from its own lines and
 * from the lines of the AP invoices it pays, each once in line order; a failed read leaves the column empty. */
import { describe, expect, test } from 'vitest';
import { fakeSb } from '../lib/fake-postgrest';
import { voucherTargets } from './payment-vouchers-listing';
import type { CompanyScopeCtx } from '../lib/companyScope';

const ctx = (companyId: number | undefined): CompanyScopeCtx => ({ get: (k: string) => (k === 'companyId' ? companyId : undefined) }) as unknown as CompanyScopeCtx;

const world = () => ({
  payment_voucher_lines: [
    { company_id: 1, pv_id: 'pv-1', line_no: 1, unit_id: 'u-1', project_id: null },
    { company_id: 1, pv_id: 'pv-1', line_no: 2, unit_id: 'u-1', project_id: null },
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
  projects: [{ id: 7, company_id: 1, code: 'P-007', name: 'Chen reno' }],
});

describe('the units and projects each voucher is for', () => {
  test("its own lines' unit and project, each once; an AP payment names its bills' units and projects", async () => {
    const got = await voucherTargets(fakeSb(world()), ctx(1), [{ id: 'pv-1' }, { id: 'pv-2' }, { id: 'pv-3' }]);
    expect(got.get('pv-1')).toEqual(['SKYLINE EMBASSY B-43A-08', 'P-007 Chen reno']);
    expect(got.get('pv-2')).toEqual(['ASTRUM R-16-22', 'P-007 Chen reno']);
    expect(got.get('pv-3')).toEqual([]);
  });

  test('a read that fails leaves the column empty, not the list', async () => {
    const got = await voucherTargets(fakeSb(world(), { payment_voucher_lines: ['unit_id'] }), ctx(1), [{ id: 'pv-1' }]);
    expect(got.size).toBe(0);
  });
});
