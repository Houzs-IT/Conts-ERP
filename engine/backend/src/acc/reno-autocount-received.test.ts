import { describe, expect, it } from 'vitest';
import { fakeSb } from '../scm/lib/fake-postgrest';
import { applyAutocountReceived, previewAutocountReceived } from './reno-autocount-received';

/* chew, 30 Nov 2026 ("那8张补"): AutoCount's collection is set on a renovation contract, or on any other live order of the
   company in so_autocount_received; never on a cancelled order or another company's. */
const world = () => fakeSb({
  mfg_sales_orders: [
    { doc_no: 'TC-SO-2611-044', company_id: 1, status: 'RENO_CONFIRMED' },
    { doc_no: 'TC-SO-2611-052', company_id: 1, status: 'CONFIRMED' },
    { doc_no: 'TC-SO-2611-099', company_id: 1, status: 'CANCELLED' },
    { doc_no: 'HC-SO-2611-001', company_id: 2, status: 'CONFIRMED' },
  ],
  reno_so_contracts: [{ so_doc_no: 'TC-SO-2611-044', autocount_received_sen: null }],
  so_autocount_received: [],
});

describe('AutoCount collection per order', () => {
  it('a contract takes it on the contract, a standard order in its own table', async () => {
    const sb = world();
    const r = await applyAutocountReceived(sb, 1, [{ soDocNo: 'TC-SO-2611-044', receivedSen: 1_947_405 }, { soDocNo: 'TC-SO-2611-052', receivedSen: 204_990 }], 'Chew');
    expect(r).toEqual({ ok: true, applied: 2 });
    expect(sb.tables.reno_so_contracts[0]).toMatchObject({ autocount_received_sen: 1_947_405 });
    expect(sb.tables.so_autocount_received).toHaveLength(1);
    expect(sb.tables.so_autocount_received[0]).toMatchObject({ so_doc_no: 'TC-SO-2611-052', company_id: 1, received_sen: 204_990, set_by: 'Chew' });
    const again = await previewAutocountReceived(sb, 1, [{ soDocNo: 'TC-SO-2611-052', receivedSen: 204_990 }]);
    expect(again.ok && again.rows[0]!.currentSen).toBe(204_990);
    /* Blank takes it back. */
    expect(await applyAutocountReceived(sb, 1, [{ soDocNo: 'TC-SO-2611-052', receivedSen: null }])).toEqual({ ok: true, applied: 1 });
    expect(sb.tables.so_autocount_received).toHaveLength(0);
  });
  it("a cancelled order or another company's is refused, and nothing is written", async () => {
    const sb = world();
    const r = await applyAutocountReceived(sb, 1, [{ soDocNo: 'TC-SO-2611-052', receivedSen: 100 }, { soDocNo: 'TC-SO-2611-099', receivedSen: 100 }, { soDocNo: 'HC-SO-2611-001', receivedSen: 100 }]);
    expect(r.ok).toBe(false);
    if (r.ok || r.status !== 'problems') throw new Error('expected problems');
    expect(r.rows.map((x) => x.problems.length)).toEqual([0, 1, 1]);
    expect(sb.tables.so_autocount_received).toHaveLength(0);
  });
});
