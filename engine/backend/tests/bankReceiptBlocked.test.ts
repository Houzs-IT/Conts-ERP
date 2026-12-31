/* Why a receipt's money is not in the books, on its bank line (finance, 31 Dec 2026: TC-HOR-2611-055, RM 1,920.00,
   confirmed while its order was a draft with no customer account; the line stayed open and the reason was gone). */
import { describe, expect, test } from 'vitest';
import { fakeSb, type Row } from '../src/scm/lib/fake-postgrest';
import { explainReceipts, noAccountWords } from '../src/acc/bank-receipt-blocked';
import { receiptCandidatesFor, type WaitingReceipt } from '../src/acc/bank-receipt-match';

const CO = 1;
const SO = 'TC-SO-2612-017';
const acct = (code: string): Row => ({ company_id: CO, account_code: code, account_name: code, account_type: 'ASSET', parent_code: null, is_active: true, special_type: null });
const receipt = (over: Row = {}): Row => ({
  id: 55, company_id: CO, or_number: 'TC-HOR-2611-055', status: 'FORMAL', payment_source: 'SOPAY', payment_id: 'p1', doc_no: SO,
  customer_name: 'TEA SIEW LAN', method: 'transfer', amount_sen: 192_000, paid_at: '2026-11-18', channel_account_code: '310-0010', ...over,
});
const world = (over: Record<string, Row[]> = {}) => fakeSb({
  accounts: [acct('301-0000'), acct('310-0010')], acc_account_roles: [], acc_company_settings: [], acc_acquirers: [],
  mfg_sales_orders: [{ doc_no: SO, company_id: CO, debtor_code: null, debtor_name: 'TEA SIEW LAN', customer_id: null, status: 'DRAFT', so_kind: 'STANDARD', project_id: null }],
  mfg_sales_order_payments: [{ id: 'p1', so_doc_no: SO, paid_at: '2026-11-18', method: 'transfer', merchant_provider: null, amount_sen: 192_000, company_id: CO }],
  sales_invoices: [], sales_invoice_payments: [], debtors: [{ company_id: CO, code: '301-T001', control_account: '301-0000' }],
  acc_official_receipts: [receipt()], journal_entries: [], journal_entry_lines: [], ...over,
}, {}, [], []);
const LINE = { id: 599, bookedOn: '2026-11-18', amountSen: 192_000, text: '15pc of 12800 KL48 A-08-08 airbnb TEA SIEW LAN' };
const ask = (sb: ReturnType<typeof world>, offered = new Map()) =>
  explainReceipts(sb as never, { companyId: CO, accountCode: '310-0010', from: '2026-11-11', to: '2026-11-25', lines: [LINE], offered });

describe('a confirmed receipt that never reached the books', () => {
  test('its line names it, says why and which order to put right; nothing is written', async () => {
    const sb = world();
    const before = JSON.stringify(sb.tables);
    const got = (await ask(sb)).confirmedOf.get(599)!;
    expect(got).toHaveLength(1);
    expect(got[0]).toMatchObject({ orNumber: 'TC-HOR-2611-055', named: true, blocked: { orderNo: SO, selfCheck: false } });
    expect(got[0]!.blocked.why).toBe('Its order, TC-SO-2612-017, has no customer account because it is still a draft.');
    expect(got[0]!.blocked.fix).toBe('Link the order to its project and confirm it.');
    expect(JSON.stringify(sb.tables)).toBe(before);
  });
  test('once its entry is in the books it is not named; a reversed entry does not count', async () => {
    const je = { id: 'j1', company_id: CO, je_no: 'JE-1', source_type: 'SOPAY', source_doc_no: 'p1', posted: true, reversed: false };
    expect((await ask(world({ journal_entries: [je] }))).confirmedOf.size).toBe(0);
    expect((await ask(world({ journal_entries: [{ ...je, reversed: true }] }))).confirmedOf.size).toBe(1);
  });
  test('another bank, another amount or card money is not named', async () => {
    for (const over of [{ channel_account_code: '310-0020' }, { amount_sen: 192_001 }, { method: 'merchant' }]) {
      expect((await ask(world({ acc_official_receipts: [receipt(over)] }))).confirmedOf.size).toBe(0);
    }
  });
  test('dated before the books start: the opening balances carry it', async () => {
    expect((await ask(world({ acc_company_settings: [{ company_id: CO, ledger_start_date: '2026-12-01' }] }))).confirmedOf.size).toBe(0);
  });
  test('the account opened since: it points at Self-check', async () => {
    const sb = world();
    Object.assign((sb.tables.mfg_sales_orders as Row[])[0]!, { debtor_code: '301-T001', status: 'RENO_CONFIRMED', so_kind: 'RENOVATION' });
    expect((await ask(sb)).confirmedOf.get(599)![0]!.blocked).toMatchObject({ selfCheck: true, orderNo: null });
  });
  test('an invoice payment is checked on its own customer and never posted', async () => {
    const sb = world({
      acc_official_receipts: [receipt({ payment_source: 'SIPAY', payment_id: 's1', doc_no: 'TC-SI-1' })],
      sales_invoice_payments: [{ id: 's1', company_id: CO, sales_invoice_id: 'i1', amount_sen: 192_000 }],
      sales_invoices: [{ id: 'i1', company_id: CO, invoice_number: 'TC-SI-1', debtor_code: null, so_doc_no: null }],
    });
    expect((await ask(sb)).confirmedOf.get(599)![0]!.blocked.why).toContain('TC-SI-1');
    expect(sb.tables.journal_entries).toHaveLength(0);
  });
});

describe('a waiting receipt', () => {
  const offeredOn = (sb: ReturnType<typeof world>) => {
    const r = (sb.tables.acc_official_receipts as Row[])[0]!;
    const w: WaitingReceipt = { id: 55, orNumber: String(r.or_number), docNo: SO, customerName: 'TEA SIEW LAN', amountSen: 192_000, paidAt: '2026-11-18', method: 'transfer' };
    return new Map([[599, receiptCandidatesFor(LINE, [w])]]);
  };
  test('warns before it is confirmed when its order has no account', async () => {
    const sb = world({ acc_official_receipts: [receipt({ status: 'DRAFT', or_number: 'TC-DraftOR-2612-054', channel_account_code: null })] });
    const got = await ask(sb, offeredOn(sb));
    expect(got.waitingBlockOf.get(55)).toMatchObject({ orderNo: SO });
    expect(got.confirmedOf.size).toBe(0);
  });
  test('says nothing when it would post', async () => {
    const sb = world({ acc_official_receipts: [receipt({ status: 'DRAFT', channel_account_code: null })] });
    (sb.tables.mfg_sales_orders as Row[])[0]!.debtor_code = '301-T001';
    expect((await ask(sb, offeredOn(sb))).waitingBlockOf.size).toBe(0);
  });
});

describe('the words', () => {
  const o = { docNo: SO, status: 'DRAFT', soKind: 'STANDARD', projectId: 7 as unknown, debtorCode: null as string | null };
  test('each state of the order has its own next step', () => {
    expect(noAccountWords(o).fix).toBe('Confirm the order.');
    expect(noAccountWords({ ...o, status: 'CONFIRMED' }).fix).toBe('Turn the order into a contract.');
    expect(noAccountWords({ ...o, status: 'CANCELLED' }).why).toContain('cancelled');
    expect(noAccountWords({ ...o, debtorCode: '301-T009' })).toMatchObject({ selfCheck: true, why: 'Its customer, 301-T009, has no account to post to.' });
  });
});
