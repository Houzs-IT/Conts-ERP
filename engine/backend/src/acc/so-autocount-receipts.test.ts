/* The AutoCount receipts behind what a customer had paid before go-live (owner, 29 Dec 2026). Pinned:
     • an order's receipts are taken only when they add up to its own figure, a contract's worked-out one or the one given;
     • they are taken in place of the ones it had, and the same list again changes nothing;
     • one order's fault stops that order alone;
     • they are read back oldest first, and not at all once they no longer add up. */
import { describe, expect, it } from 'vitest';
import { fakeSb } from '../scm/lib/fake-postgrest';
import { importEarlierReceipts, readEarlierReceipts, type EarlierReceiptRow } from './so-autocount-receipts';

const CO = 1;
const RM = (n: number): number => Math.round(n * 100);
const CONTRACT = 'TC-SO-2608-901';
const PLAIN = 'TC-SO-2611-904';

/** A contract AutoCount had whole, its customer owing RM 17,000 of RM 20,000 at go-live (RM 3,000 paid), and an order with RM 450 given. */
const world = (missing: Record<string, string[]> = {}) => fakeSb({
  mfg_sales_orders: [
    { doc_no: CONTRACT, company_id: CO, so_kind: 'RENOVATION', status: 'RENO_CONFIRMED', debtor_code: '301-T901', so_date: '2026-08-05', local_total_sen: RM(20_000) },
    { doc_no: PLAIN, company_id: CO, so_kind: null, status: 'CONFIRMED' },
    { doc_no: 'TC-SO-2611-905', company_id: CO, so_kind: null, status: 'CANCELLED' },
    { doc_no: 'HC-SO-2611-001', company_id: 2, so_kind: null, status: 'CONFIRMED' },
  ],
  reno_so_contracts: [{ so_doc_no: CONTRACT, company_id: CO, golive_contract_sen: RM(20_000), billed_before_golive_sen: RM(6_000), autocount_received_sen: null }],
  sales_invoices: [{ id: 'o1', company_id: CO, debtor_code: '301-T901', opening_balance: true, so_doc_no: null, status: 'SENT', total_sen: RM(17_000) }],
  customer_credits: [],
  so_autocount_received: [{ so_doc_no: PLAIN, company_id: CO, received_sen: RM(450) }],
  so_autocount_receipts: [],
}, missing);

const row = (soDocNo: string, receiptNo: string, receivedOn: string, amount: number, method?: string): EarlierReceiptRow => ({ soDocNo, receiptNo, receivedOn, amountSen: RM(amount), ...(method ? { method } : {}) });
const TWO = [row(CONTRACT, 'OR-009002', '2026-10-05', 1_000, 'Bank'), row(CONTRACT, 'OR-009001', '2026-08-20', 2_000)];

describe('the AutoCount receipts behind what was paid before go-live', () => {
  it('takes the ones that add up to the order, and reads them back oldest first', async () => {
    const sb = world();
    expect(await importEarlierReceipts(sb, CO, [...TWO, row(PLAIN, 'OR-009003', '2026-11-02', 450)], 'Finance')).toEqual({ created: 3, skipped: 0, errors: [] });
    expect(sb.tables.so_autocount_receipts[0]).toMatchObject({ so_doc_no: CONTRACT, company_id: CO, receipt_no: 'OR-009002', received_on: '2026-10-05', method: 'Bank', amount_sen: RM(1_000), set_by: 'Finance' });
    expect(await readEarlierReceipts(sb, CONTRACT, RM(3_000))).toEqual([
      { received_on: '2026-08-20', receipt_no: 'OR-009001', method: null, amount_sen: RM(2_000) },
      { received_on: '2026-10-05', receipt_no: 'OR-009002', method: 'Bank', amount_sen: RM(1_000) },
    ]);
  });

  it('refuses an order whose receipts do not add up, and takes the others', async () => {
    const sb = world();
    const r = await importEarlierReceipts(sb, CO, [TWO[0], row(PLAIN, 'OR-009003', '2026-11-02', 450)], null);
    expect(r).toEqual({ created: 1, skipped: 0, errors: [{ docNo: CONTRACT, error: 'Its receipts add up to RM 1,000.00, but RM 3,000.00 was paid on it before go-live.' }] });
    expect(sb.tables.so_autocount_receipts.map((x) => x.receipt_no)).toEqual(['OR-009003']);
  });

  it('the same list again changes nothing; a corrected one takes the place of the old', async () => {
    const sb = world();
    await importEarlierReceipts(sb, CO, TWO, null);
    expect(await importEarlierReceipts(sb, CO, TWO, null)).toEqual({ created: 0, skipped: 2, errors: [] });
    expect(await importEarlierReceipts(sb, CO, [TWO[0], row(CONTRACT, 'OR-009004', '2026-08-21', 2_000)], null)).toEqual({ created: 1, skipped: 1, errors: [] });
    expect((await readEarlierReceipts(sb, CONTRACT, RM(3_000)))?.map((x) => x.receipt_no)).toEqual(['OR-009004', 'OR-009002']);
  });

  it("refuses a cancelled order, another company's, a receipt given twice, and a row without a number, a date or an amount", async () => {
    const sb = world();
    const why = async (...rows: EarlierReceiptRow[]) => (await importEarlierReceipts(sb, CO, rows, null)).errors[0]?.error;
    expect(await why(row('TC-SO-2611-905', 'OR-1', '2026-11-02', 1))).toBe('Not a live sales order of this company.');
    expect(await why(row('HC-SO-2611-001', 'OR-1', '2026-11-02', 1))).toBe('Not a live sales order of this company.');
    expect(await why(TWO[0], TWO[0])).toBe('OR-009002 is in the list twice.');
    expect(await why(row(PLAIN, '', '2026-11-02', 450))).toBe('A receipt has no number.');
    expect(await why(row(PLAIN, 'OR-1', '2026-02-30', 450))).toContain('is not a date');
    expect(await why(row(PLAIN, 'OR-1', '2026-11-02', 0))).toContain('above zero');
    expect(await why(row('', 'OR-1', '2026-11-02', 450))).toBe('A row has no order.');
    expect(sb.tables.so_autocount_receipts).toEqual([]);
  });

  it('an order whose figure could not be read takes nothing', async () => {
    const sb = world({ sales_invoices: ['total_sen'] });
    expect((await importEarlierReceipts(sb, CO, TWO, null)).errors).toEqual([{ docNo: CONTRACT, error: expect.stringContaining('could not be read') }]);
    expect(sb.tables.so_autocount_receipts).toEqual([]);
  });

  it('shows none when the figure has changed since, when there is none, or when they cannot be read', async () => {
    const sb = world();
    await importEarlierReceipts(sb, CO, TWO, null);
    expect(await readEarlierReceipts(sb, CONTRACT, RM(3_500))).toBeNull();
    expect(await readEarlierReceipts(sb, CONTRACT, 0)).toBeNull();
    expect(await readEarlierReceipts(sb, PLAIN, RM(450))).toBeNull();
    expect(await readEarlierReceipts(world({ so_autocount_receipts: ['receipt_no'] }), CONTRACT, RM(3_000))).toBeNull();
  });
});
