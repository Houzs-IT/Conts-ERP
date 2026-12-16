import { describe, expect, it } from 'vitest';
import { fakeSb, type Row } from '../scm/lib/fake-postgrest';
import { claimedSen, claimsOnPos } from './po-claims';

const CO = 1;
const claim = (no: string, po: string | null, sen: number, status = 'HANDED_IN', company = CO): Row => ({ id: no, company_id: company, receipt_no: no, purchase_order_id: po, amount_sen: sen, status });
const line = (id: string, receipt: string, po: string | null, sen: number): Row => ({ id, receipt_id: receipt, purchase_order_id: po, amount_sen: sen });

describe('what staff claims have paid on a PO', () => {
  it('is the whole of a claim that names it, and only its own lines of one that pays several', async () => {
    const sb = fakeSb({
      staff_receipts: [claim('CLM-1', 'po-1', 5_000, 'PAID_BACK'), claim('CLM-2', null, 9_000), claim('CLM-9', null, 700, 'HANDED_IN', 2)],
      staff_receipt_lines: [
        line('a', 'CLM-1', null, 5_000), line('b', 'CLM-2', 'po-1', 2_000), line('c', 'CLM-2', 'po-1', 1_000), line('d', 'CLM-2', 'po-2', 6_000),
        line('e', 'CLM-9', 'po-2', 700),
      ],
    });
    const on = await claimsOnPos(sb, CO, ['po-1', 'po-2', 'po-3']);
    expect(on.get('po-1')).toEqual([
      { receiptId: 'CLM-1', receiptNo: 'CLM-1', status: 'PAID_BACK', sen: 5_000 }, { receiptId: 'CLM-2', receiptNo: 'CLM-2', status: 'HANDED_IN', sen: 3_000 },
    ]);
    expect(on.get('po-2')).toEqual([{ receiptId: 'CLM-2', receiptNo: 'CLM-2', status: 'HANDED_IN', sen: 6_000 }]);
    expect([claimedSen(on.get('po-1')), claimedSen(on.get('po-3'))]).toEqual([8_000, 0]);
  });

  it('is nothing from a claim turned down or replaced by another', async () => {
    const dead = ['REJECTED', 'REPAID', 'WRITTEN_OFF', 'REPLACED'];
    const sb = fakeSb({
      staff_receipts: [...dead.map((s) => claim(`H-${s}`, 'po-1', 100, s)), ...dead.map((s) => claim(`L-${s}`, null, 100, s))],
      staff_receipt_lines: dead.map((s, i) => line(`l${i}`, `L-${s}`, 'po-1', 100)),
    });
    expect((await claimsOnPos(sb, CO, ['po-1'])).size).toBe(0);
  });
});
