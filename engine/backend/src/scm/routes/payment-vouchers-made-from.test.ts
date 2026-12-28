/* A voucher made from a payment request, a claim or a petty cash top-up keeps its lines, but finance chooses each line's
 * account (chew, 7 Dec 2026: "the account code is decided by finance, not by the submitter"). Pinned: an edit that only
 * changes accounts names those changes; one that changes an amount, a description, a unit, a project, a sub-department
 * or the number of lines is refused. */
import { describe, expect, test } from 'vitest';
import { fakeSb } from '../lib/fake-postgrest';
import { buildLines, madeFromAccountsOnly } from './payment-vouchers';

const stored = () => ({
  payment_voucher_lines: [
    { pv_id: 'pv-1', line_no: 1, description: 'MR DIY', debit_account_code: '604-0000', amount_sen: 1490, unit_id: null, project_id: 12, sub_department_id: 'sub-reno' },
    { pv_id: 'pv-1', line_no: 2, description: 'Grab', debit_account_code: '650-0050', amount_sen: 2300, unit_id: 'u-1', project_id: null, sub_department_id: null },
  ],
});
const line = (over: Record<string, unknown> = {}) => ({ description: 'MR DIY', debitAccountCode: '604-0000', amountSen: 1490, projectId: 12, subDepartmentId: 'sub-reno', ...over });
const second = (over: Record<string, unknown> = {}) => ({ description: 'Grab', debitAccountCode: '650-0050', amountSen: 2300, unitId: 'u-1', department: 'rental', ...over });
const rows = (raw: unknown[]) => { const b = buildLines(raw); if ('error' in b) throw new Error(b.error); return b.rows; };

describe("a made-from voucher: only the lines' accounts change", () => {
  test('a changed account is named; the rest of the line stays', async () => {
    const got = await madeFromAccountsOnly(fakeSb(stored()), 'pv-1', rows([line({ debitAccountCode: '605-0010' }), second()]), '2026-12-07');
    expect(got).toEqual({ changes: [{ lineNo: 1, code: '605-0010' }], lines: [{ line_no: 1, debit_account_code: '605-0010' }, { line_no: 2, debit_account_code: '650-0050' }] });
  });

  test('saved unchanged: nothing changes', async () => {
    const got = await madeFromAccountsOnly(fakeSb(stored()), 'pv-1', rows([line(), second()]), '2026-12-07');
    expect('changes' in got && got.changes).toEqual([]);
  });

  test.each([
    ['the amount', [line({ amountSen: 1500 }), second()]],
    ['the description', [line({ description: 'MR DIY (2)' }), second()]],
    ['the project', [line({ projectId: 13 }), second()]],
    ['the sub-department', [line({ subDepartmentId: 'sub-other' }), second()]],
    ['the unit', [line(), second({ unitId: 'u-2' })]],
    ['a line added', [line(), second(), line({ description: 'Extra' })]],
    ['a line removed', [line()]],
  ])('%s changed: refused', async (_what, raw) => {
    const got = await madeFromAccountsOnly(fakeSb(stored()), 'pv-1', rows(raw), '2026-12-07');
    expect('resp' in got && got.resp.body.error).toBe('lines_fixed');
  });
});
