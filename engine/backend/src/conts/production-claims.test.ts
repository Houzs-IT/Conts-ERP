import { describe, expect, it } from 'vitest';
import { fakeSb } from '../scm/lib/fake-postgrest';
import { claimedMeanwhile, claimsOnProductionOrders } from './production-claims';

const claim = (no: string, status = 'HANDED_IN', company = 1) => ({ id: no, company_id: company, receipt_no: no, status });
const line = (id: string, receipt: string, order: string) => ({ id, receipt_id: receipt, production_order_id: order });

describe('claims on production orders', () => {
  it('are the standing ones of this company, each once', async () => {
    const dead = ['REJECTED', 'REPAID', 'WRITTEN_OFF', 'REPLACED'];
    const sb = fakeSb({
      staff_receipts: [claim('CLM-1', 'PAID_BACK'), claim('CLM-2', 'HANDED_IN', 2), ...dead.map((s) => claim(s, s))],
      staff_receipt_lines: [line('a', 'CLM-1', 'T1'), line('b', 'CLM-1', 'T1'), line('c', 'CLM-2', 'T2'), ...dead.map((s) => line(s, s, 'T3'))],
    });
    expect([...await claimsOnProductionOrders(sb, 1, ['T1', 'T2', 'T3'])]).toEqual([['T1', [{ receiptId: 'CLM-1', receiptNo: 'CLM-1' }]]]);
  });
  it('two handed in at the same moment: the other one is named, and a claim alone is fine', async () => {
    const sb = fakeSb({ staff_receipts: [claim('CLM-1'), claim('CLM-2')], staff_receipt_lines: [line('a', 'CLM-1', 'T1'), line('b', 'CLM-2', 'T1'), line('c', 'CLM-2', 'T2')] });
    expect(await claimedMeanwhile(sb, 1, 'CLM-2', ['T1', 'T2'])).toMatch(/CLM-1/);
    expect(await claimedMeanwhile(sb, 1, 'CLM-2', ['T2'])).toBeNull();
  });
});
