/* What each order's customer had paid in AutoCount before go-live, as the order's page, its print, the phone and the
   money box count it (owner, 29 Dec 2026: the print left it out). Pinned:
     • a contract's is worked out: what AutoCount had of it, less what its customer still owed at go-live;
     • any other order's is the figure finance gave for it;
     • only the orders that have any are in the map; a cancelled contract has none;
     • a read that fails is not "paid nothing". */
import { describe, expect, it } from 'vitest';
import { fakeSb } from './fake-postgrest';
import { readSoPaidBeforeGoLive } from './so-paid-before-golive';

const CO = 1;
const RM = (n: number): number => Math.round(n * 100);
const contract = (doc_no: string, code: string, status = 'RENO_CONFIRMED') => ({ company_id: CO, doc_no, so_kind: 'RENOVATION', status, debtor_code: code, so_date: '2026-08-05', local_total_sen: RM(20_000) });
const booked = (so_doc_no: string) => ({ so_doc_no, company_id: CO, golive_contract_sen: RM(20_000), billed_before_golive_sen: RM(6_000), autocount_received_sen: null });
const owes = (id: string, debtor_code: string, sen: number) => ({ id, company_id: CO, debtor_code, opening_balance: true, so_doc_no: null, status: 'SENT', total_sen: sen });

/** `missing`: columns the database does not have, so that table's read fails. */
const world = (missing: Record<string, string[]> = {}) => fakeSb({
  mfg_sales_orders: [contract('TC-SO-2608-901', '301-T901'), contract('TC-SO-2608-902', '301-T902'), contract('TC-SO-2608-903', '301-T903', 'CANCELLED')],
  reno_so_contracts: [booked('TC-SO-2608-901'), booked('TC-SO-2608-902'), booked('TC-SO-2608-903')],
  sales_invoices: [owes('o1', '301-T901', RM(17_000)), owes('o2', '301-T902', RM(20_000))],
  customer_credits: [],
  so_autocount_received: [{ so_doc_no: 'TC-SO-2611-904', company_id: CO, received_sen: RM(450) }],
}, missing);
const CONTRACTS = ['TC-SO-2608-901', 'TC-SO-2608-902', 'TC-SO-2608-903'].map((doc_no) => ({ doc_no, so_kind: 'RENOVATION' }));
const PLAIN = [{ doc_no: 'TC-SO-2611-904', so_kind: null }, { doc_no: 'TC-SO-2611-905' }];

describe('readSoPaidBeforeGoLive', () => {
  it('a contract: booked less what was still owed; another order: what finance gave; nothing for the rest', async () => {
    const got = await readSoPaidBeforeGoLive(world(), [...CONTRACTS, ...PLAIN], CO);
    expect(got.ok && [...got.sen]).toEqual([['TC-SO-2608-901', RM(3_000)], ['TC-SO-2611-904', RM(450)]]);
  });

  it('a read that fails, or a contract with no company, says so', async () => {
    expect(await readSoPaidBeforeGoLive(world({ sales_invoices: ['total_sen'] }), CONTRACTS, CO)).toMatchObject({ ok: false, reason: expect.stringContaining('opening invoices') });
    expect(await readSoPaidBeforeGoLive(world({ so_autocount_received: ['received_sen'] }), PLAIN, CO)).toMatchObject({ ok: false, reason: expect.stringContaining('collected in AutoCount') });
    expect(await readSoPaidBeforeGoLive(world(), CONTRACTS, null)).toMatchObject({ ok: false });
    expect(await readSoPaidBeforeGoLive(world(), PLAIN, null)).toMatchObject({ ok: true });
  });
});
