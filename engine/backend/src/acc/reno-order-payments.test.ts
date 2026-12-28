/* The payments of an order that became a renovation contract, booked on the contract's own customer. Pinned:
     • a payment booked on another customer is reversed on its own day and booked again on the right one: same bank, day
       and amount, so the bank reads as before and the other customer nets to nothing;
     • the bank statement line matched to the old entry follows it to the new one;
     • a confirmed payment the books never took is booked; an unconfirmed one still waits;
     • running it again changes nothing, and finishes a run that stopped halfway;
     • nothing is reversed when the new booking would be refused or land elsewhere, the bank month is closed, or finance
       has merged the customer it was booked on since;
     • the contract itself then posts: whole on the go-live day with a baseline of 0, the difference with AutoCount's. */
import { describe, expect, test } from 'vitest';
import { fakeSb, type Row } from '../scm/lib/fake-postgrest';
import { reverseJournal } from './engine';
import { postSoPayment, type SoPaymentRow } from './payments';
import { contractPostingState, postContractChange } from './reno-ledger';
import { bookPaymentsOnCustomer } from './reno-order-payments';

const CO = 1;
const SO = 'TC-SO-2611-900';
const acct = (code: string, type: string, over: Row = {}): Row => ({
  company_id: CO, account_code: code, account_name: code, account_type: type, parent_code: null, is_active: true, special_type: null, acc_money: false, ...over,
});
const PAY: Row = { id: 'pay-1', so_doc_no: SO, paid_at: '2026-11-19', method: 'transfer', merchant_provider: null, amount_sen: 300_000, company_id: CO, created_at: '2026-11-19T03:00:00Z' };
const receipt = (paymentId: string, status = 'FORMAL'): Row => ({ id: `or-${paymentId}`, company_id: CO, payment_source: 'SOPAY', payment_id: paymentId, status, channel_account_code: status === 'FORMAL' ? '310-0010' : null });

function world(over: { debtor?: string | null; payments?: Row[]; receipts?: Row[]; order?: Row; contract?: Row } = {}) {
  return fakeSb({
    accounts: [
      acct('302-0000', 'ASSET', { special_type: 'SDC' }), acct('310-0010', 'ASSET', { acc_money: true }), acct('310-0020', 'ASSET', { acc_money: true }),
      acct('481-0000', 'LIABILITY'), acct('481-V900', 'LIABILITY', { parent_code: '481-0000' }),
    ],
    companies: [{ id: CO, code: 'TC', name: 'The Conts' }],
    acc_account_roles: [],
    acc_acquirers: [],
    acc_company_settings: [{ company_id: CO, ledger_start_date: '2026-09-01', documents_cutover_date: '2026-11-16', fiscal_year_end_month: 8 }],
    debtors: [
      { id: 'd-old', company_id: CO, code: '302-L900', name: 'MR LIM (VISTA B-1-1)', control_account: '302-0000', is_active: true },
      { id: 'd-own', company_id: CO, code: '302-T900', name: 'MS TANGO (VISTA A-10-5)', control_account: '302-0000', is_active: true },
      { id: 'd-none', company_id: CO, code: '302-N900', name: 'No control', control_account: null, is_active: true },
    ],
    mfg_sales_orders: [{ doc_no: SO, company_id: CO, so_kind: 'RENOVATION', status: 'RENO_CONFIRMED', so_date: '2026-11-27', debtor_name: 'MS TANGO', phone: null, customer_id: null, debtor_code: over.debtor ?? null, ...over.order }],
    mfg_sales_order_items: [{ id: 'i1', doc_no: SO, company_id: CO, item_group: 'RENOVATION', item_code: 'RN-WORKS', total_sen: 2_100_000, cancelled: false }],
    mfg_sales_order_payments: over.payments ?? [PAY],
    acc_official_receipts: over.receipts ?? [receipt('pay-1')],
    reno_so_contracts: [{ so_doc_no: SO, company_id: CO, advance_account_code: '481-V900', golive_contract_sen: null, billed_before_golive_sen: 0, ...over.contract }],
    reno_revenue_allocations: [],
    acc_bank_statement_matches: [], acc_bank_statement_lines: [], acc_bank_month_locks: [],
    journal_entries: [], journal_entry_lines: [],
  }, {}, [], ['journal_entry_lines', 'acc_bank_statement_matches', 'acc_bank_statement_lines']);
}
type World = ReturnType<typeof world>;

/** The order as it was: copied from another customer's, its payment booked there and matched on the bank statement. */
async function bookedOnAnother() {
  const sb = world({ debtor: '302-L900' });
  const r = await postSoPayment(sb, PAY as unknown as SoPaymentRow);
  if (!r.ok || r.status !== 'posted') throw new Error(`the payment did not book: ${r.status}`);
  sb.tables.acc_bank_statement_lines.push({ id: 81, company_id: CO, statement_id: 1, state: 'POSTED', posted_je_no: r.jeNo, amount_sen: 300_000 });
  sb.tables.acc_bank_statement_matches.push({ id: 91, company_id: CO, bank_line_id: 81, je_no: r.jeNo, amount_sen: 300_000, match_reason: 'manual' });
  sb.tables.mfg_sales_orders[0]!.debtor_code = '302-T900';
  return { sb, oldJe: r.jeNo };
}
const book = (sb: World) => bookPaymentsOnCustomer(sb, { companyId: CO, soDocNo: SO });
const only = async (sb: World) => {
  const r = await book(sb);
  if (!r.ok) throw new Error(r.reason);
  return r.payments;
};
const balance = (sb: World, of: (l: Row) => boolean) => sb.tables.journal_entry_lines.filter(of).reduce((s, l) => s + Number(l.debit_sen ?? 0) - Number(l.credit_sen ?? 0), 0);

describe('a payment booked on the customer of the order this one was copied from', () => {
  test('moves to the contract’s own: the bank is unchanged and the other customer nets to nothing', async () => {
    const { sb, oldJe } = await bookedOnAnother();
    const [p] = await only(sb);
    expect(p).toMatchObject({ paymentId: 'pay-1', status: 'moved', reversedJeNo: oldJe, bankLines: 1 });
    expect(p!.jeNo).not.toBe(oldJe);
    expect(balance(sb, (l) => l.account_code === '310-0010')).toBe(300_000);
    expect(balance(sb, (l) => l.party_code === '302-L900')).toBe(0);
    expect(balance(sb, (l) => l.party_code === '302-T900')).toBe(-300_000);
    expect(sb.tables.journal_entries.map((e) => [e.source_type, e.entry_date, e.reversed === true])).toEqual([
      ['SOPAY', '2026-11-19', true], ['SOPAY_REVERSAL', '2026-11-19', false], ['SOPAY', '2026-11-19', false],
    ]);
  });

  test('the bank statement line follows it to the new entry', async () => {
    const { sb } = await bookedOnAnother();
    const [p] = await only(sb);
    expect(sb.tables.acc_bank_statement_matches).toEqual([expect.objectContaining({ id: 91, bank_line_id: 81, je_no: p!.jeNo, amount_sen: 300_000 })]);
    expect(sb.tables.acc_bank_statement_lines[0]).toMatchObject({ state: 'POSTED', posted_je_no: p!.jeNo });
  });

  test('a line that names several entries keeps the others', async () => {
    const { sb, oldJe } = await bookedOnAnother();
    sb.tables.acc_bank_statement_lines[0]!.posted_je_no = `JE-2611-0001, ${oldJe}`;
    const [p] = await only(sb);
    expect(sb.tables.acc_bank_statement_lines[0]!.posted_je_no).toBe(`JE-2611-0001, ${p!.jeNo}`);
  });

  test('running it again changes nothing', async () => {
    const { sb } = await bookedOnAnother();
    const [first] = await only(sb);
    const entries = sb.tables.journal_entries.length;
    expect(await only(sb)).toEqual([expect.objectContaining({ status: 'kept', jeNo: first!.jeNo, reversedJeNo: null, bankLines: 0 })]);
    expect(sb.tables.journal_entries).toHaveLength(entries);
  });

  test('a run that stopped after the reversal is finished by the next one, its bank line included', async () => {
    const { sb } = await bookedOnAnother();
    await reverseJournal(sb, { sourceType: 'SOPAY', sourceDocNo: 'pay-1', companyId: CO, entryDate: '2026-11-19', narration: () => 'stopped here' });
    /* Finance has taken its confirmation back since: it was booked once, so it is booked again. */
    sb.tables.acc_official_receipts[0]!.status = 'DRAFT';
    const [p] = await only(sb);
    expect(p).toMatchObject({ status: 'booked', bankLines: 1 });
    expect(sb.tables.acc_bank_statement_matches[0]!.je_no).toBe(p!.jeNo);
    expect(balance(sb, (l) => l.party_code === '302-T900')).toBe(-300_000);
  });
});

describe('left alone, with nothing reversed', () => {
  const stays = async (sb: World, reason: RegExp) => {
    const before = sb.tables.journal_entries.length;
    const [p] = await only(sb);
    expect(p).toMatchObject({ status: 'failed', reversedJeNo: null });
    expect(p!.reason).toMatch(reason);
    expect(sb.tables.journal_entries).toHaveLength(before);
    expect(sb.tables.journal_entries.some((e) => e.reversed === true)).toBe(false);
  };

  test('its month is closed on that bank', async () => {
    const { sb } = await bookedOnAnother();
    sb.tables.acc_bank_month_locks.push({ company_id: CO, account_code: '310-0010', period_month: '2026-11-01', released_at: null });
    await stays(sb, /2026-11 bank reconciliation for 310-0010 is closed/);
  });

  test('the contract’s customer has no control account', async () => {
    const { sb } = await bookedOnAnother();
    sb.tables.mfg_sales_orders[0]!.debtor_code = '302-N900';
    await stays(sb, /account/);
  });

  test('its receipt now names another bank, or the payment was changed since', async () => {
    const moved = (await bookedOnAnother()).sb;
    moved.tables.acc_official_receipts[0]!.channel_account_code = '310-0020';
    await stays(moved, /no longer reads as the payment does/);
    const changed = (await bookedOnAnother()).sb;
    changed.tables.mfg_sales_order_payments = [{ ...PAY, amount_sen: 310_000 }];
    await stays(changed, /no longer reads as the payment does/);
  });
});

describe('the customer it was booked on was merged since', () => {
  const merge = (sb: World, into: string, over: Row = {}) => sb.tables.journal_entries.push({ id: 'm1', company_id: CO, je_no: 'JE-2612-0900', source_type: 'DMERGE', source_doc_no: `302-L900>${into}`, reversed: false, ...over });

  test('into the contract’s own: its money came with the balance, so it stays', async () => {
    const { sb, oldJe } = await bookedOnAnother();
    merge(sb, '302-T900');
    expect(await only(sb)).toEqual([expect.objectContaining({ status: 'kept', jeNo: oldJe, reversedJeNo: null })]);
  });

  test('into another: left alone, and the reason given', async () => {
    const { sb, oldJe } = await bookedOnAnother();
    merge(sb, '302-X900');
    const [p] = await only(sb);
    expect(p).toMatchObject({ status: 'failed', jeNo: oldJe, reversedJeNo: null });
    expect(p!.reason).toMatch(/302-L900 was merged into 302-X900/);
  });

  test('a merge taken back counts for nothing: it moves', async () => {
    const { sb } = await bookedOnAnother();
    merge(sb, '302-T900', { reversed: true });
    expect(await only(sb)).toEqual([expect.objectContaining({ status: 'moved' })]);
  });
});

describe('a payment the books never took', () => {
  test('finance confirmed it: booked now on the contract’s customer; not confirmed: it waits', async () => {
    const sb = world({ debtor: '302-T900', payments: [PAY, { ...PAY, id: 'pay-2', paid_at: '2026-11-20', amount_sen: 50_000 }], receipts: [receipt('pay-1'), receipt('pay-2', 'DRAFT')] });
    expect((await only(sb)).map((p) => [p.paymentId, p.status, p.jeNo !== null])).toEqual([['pay-1', 'booked', true], ['pay-2', 'waiting', false]]);
    expect(balance(sb, (l) => l.party_code === '302-T900')).toBe(-300_000);
  });

  test('an order with no payments, or no customer account', async () => {
    expect(await book(world({ debtor: '302-T900', payments: [] }))).toEqual({ ok: true, payments: [] });
    expect(await book(world({ debtor: null }))).toEqual({ ok: false, reason: `${SO} has no customer account.` });
  });
});

describe('the contract posts after it', () => {
  const posted = (sb: World) => sb.tables.journal_entries.map((e) => [e.source_type, e.source_doc_no, e.entry_date]);

  test('older than go-live and never booked by AutoCount (baseline 0): whole, on the go-live day, once', async () => {
    const sb = world({ debtor: '302-T900', order: { so_date: '2026-11-09' }, contract: { golive_contract_sen: 0 } });
    expect(await postContractChange(sb, { companyId: CO, soDocNo: SO, date: '2026-11-09', actor: 'x' })).toMatchObject({ ok: true, status: 'posted', deltaSen: 2_100_000 });
    expect(posted(sb)).toEqual([['RVO', `${SO}-1`, '2026-11-17']]);
    expect(balance(sb, (l) => l.party_code === '302-T900')).toBe(2_100_000);
    expect(balance(sb, (l) => l.account_code === '481-V900')).toBe(-2_100_000);
    expect(await contractPostingState(sb, { companyId: CO, soDocNo: SO })).toMatchObject({ ok: true, status: 'in_step' });
    expect(await postContractChange(sb, { companyId: CO, soDocNo: SO, date: '2026-11-09', actor: 'x' })).toMatchObject({ ok: true, status: 'nothing' });
  });

  test('booked by AutoCount for less: only the difference, on the order’s own day', async () => {
    const sb = world({ debtor: '302-T900', contract: { golive_contract_sen: 2_000_000, billed_before_golive_sen: 200_000 } });
    expect(await postContractChange(sb, { companyId: CO, soDocNo: SO, date: '2026-11-27', actor: 'x' })).toMatchObject({ ok: true, status: 'posted', deltaSen: 100_000 });
    expect(posted(sb)).toEqual([['RVO', `${SO}-1`, '2026-11-27']]);
  });

  test('never in AutoCount: signed whole on its own day', async () => {
    const sb = world({ debtor: '302-T900' });
    expect(await postContractChange(sb, { companyId: CO, soDocNo: SO, date: '2026-11-27', actor: 'x' })).toMatchObject({ ok: true, status: 'posted' });
    expect(posted(sb)).toEqual([['RCON', SO, '2026-11-27']]);
  });
});
