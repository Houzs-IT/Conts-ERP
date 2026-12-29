/* What an owner's charge takes back (chew, 22 Dec 2026: "o2 拿回的应该和我的付款抵消"). Pinned:
     · a charge tied to a payment comes off that payment's own account, wherever it was tied: a ledger line, a payment
       request, a staff claim;
     · a charge above its line, a markup, comes off in full; one on a request comes off the unit's lines in order, a
       maintenance job's line never;
     · a charge with no payment behind it, a credit, and a charge for another department's or team's payment, are left; so is
       one on a unit a renovation team uses, whose costs are that team's;
     · a payment on a balance sheet account was no cost: taking it back is neither;
     · a credit for a cost the owner paid for us goes onto its account, by its words;
     · what the ledger's own entries did on those accounts is told apart, by the entry's day. */
import { describe, expect, test } from 'vitest';
import { fakeSb, type Row } from '../scm/lib/fake-postgrest';
import { o2Booked, o2PaidBack } from './o2-paid-back';
import { placeCharge } from './owner-o2';

const CO = 1;
const CLEANING = 'sub-cleaning', MAINTENANCE = 'sub-maintenance', GENERAL = 'sub-general';
const sub = (id: string, name: string, over: Row = {}): Row => ({ id, company_id: CO, department: 'rental', name, fixed_key: null, staff_department_id: null, active: true, sort: 1, reno_review: false, ...over });
const account = (account_code: string, account_type: string, account_name: string): Row => ({ company_id: CO, account_code, account_name, account_type, section: null });
const entry = (line_id: string, account_code: string, debit_sen: number, over: Row = {}): Row =>
  ({ line_id, company_id: CO, account_code, debit_sen, credit_sen: 0, department: 'rental', sub_department_id: GENERAL, ...over });
const line = (key: 'request_id' | 'receipt_id', of: string, unit_id: string | null, account_code: string | null, amount_sen: number, sort: number, over: Row = {}): Row =>
  ({ id: `${of}-${sort}`, [key]: of, unit_id, department: 'rental', sub_department_id: null, account_code, amount_sen, maintenance_issue_id: null, sort, ...over });

const world = (over: Record<string, Row[]> = {}, missing: Record<string, string[]> = {}) => fakeSb({
  acc_sub_departments: [sub(GENERAL, 'Rental (general)', { fixed_key: 'rental_general', sort: 0 }), sub(CLEANING, 'Cleaning'), sub(MAINTENANCE, 'Maintenance', { sort: 2 })],
  accounts: [
    account('601-0001', 'EXPENSE', 'UPKEEP'), account('602-0001', 'EXPENSE', 'LINEN'), account('901-0001', 'EXPENSE', 'LICENCES'),
    account('301-0001', 'ASSET', 'DEPOSITS PAID'), account('501-0001', 'INCOME', 'RENT'),
  ],
  v_gl_entries: [
    entry('l-1', '601-0001', 16_000), entry('l-2', '601-0001', 30_000), entry('l-3', '901-0001', 5_000, { department: 'shared' }),
    entry('l-4', '601-0001', 9_000, { sub_department_id: MAINTENANCE }),
  ],
  ledger_owner_charges: [], payment_request_recoveries: [], payment_request_lines: [], staff_receipt_recoveries: [], staff_receipt_lines: [],
  ...over,
}, missing);
const onLine = (line_id: string, unit_id: string, adjustment_id: string): Row => ({ line_id, unit_id, adjustment_id, placement: 'o2' });

describe('a charge laid over its payment', () => {
  const l = (amountSen: number) => ({ code: 'x', department: 'rental', subId: null, amountSen });
  test('each line as far as its amount, what is over on the last', () => {
    expect(placeCharge(25_000, [l(20_000), l(10_000)]).map((x) => x.takenSen)).toEqual([20_000, 5_000]);
    expect(placeCharge(15_000, [l(20_000), l(10_000)]).map((x) => x.takenSen)).toEqual([15_000]);
    expect(placeCharge(34_000, [l(20_000), l(10_000)]).map((x) => x.takenSen)).toEqual([20_000, 14_000]);
    expect(placeCharge(100, [])).toEqual([]);
  });
});

describe('the payments owners paid back', () => {
  test('a ledger line: its account, a markup and all; one line split between units adds up', async () => {
    const sb = world({ ledger_owner_charges: [onLine('l-1', 'u-1', 'a-1'), onLine('l-2', 'u-1', 'a-2'), onLine('l-2', 'u-2', 'a-3')] });
    expect(await o2PaidBack(sb, CO, [
      { id: 'a-1', unitId: 'u-1', amount: -24_000 }, { id: 'a-2', unitId: 'u-1', amount: -10_000 }, { id: 'a-3', unitId: 'u-2', amount: -20_000 },
    ])).toEqual({ paidBack: [{ code: '601-0001', name: 'UPKEEP', amountSen: 54_000 }], left: { chargesSen: 0, creditsSen: 0 } });
  });

  test("a payment request and a claim: the unit's own lines in order, never a maintenance job's", async () => {
    const sb = world({
      payment_request_recoveries: [{ request_id: 'r-1', unit_id: 'u-1', adjustment_id: 'a-1' }],
      payment_request_lines: [
        line('request_id', 'r-1', 'u-1', '602-0001', 35_000, 3), line('request_id', 'r-1', 'u-1', '901-0001', 15_000, 1),
        line('request_id', 'r-1', 'u-1', '601-0001', 99_000, 0, { maintenance_issue_id: 'job-1' }), line('request_id', 'r-1', 'u-2', '601-0001', 8_000, 2),
      ],
      staff_receipt_recoveries: [{ receipt_id: 'c-1', unit_id: 'u-2', adjustment_id: 'a-2' }],
      staff_receipt_lines: [line('receipt_id', 'c-1', 'u-2', '601-0001', 12_000, 0)],
    });
    expect(await o2PaidBack(sb, CO, [{ id: 'a-1', unitId: 'u-1', amount: -40_000 }, { id: 'a-2', unitId: 'u-2', amount: -12_000 }])).toEqual({
      paidBack: [{ code: '601-0001', name: 'UPKEEP', amountSen: 12_000 }, { code: '602-0001', name: 'LINEN', amountSen: 25_000 }, { code: '901-0001', name: 'LICENCES', amountSen: 15_000 }],
      left: { chargesSen: 0, creditsSen: 0 },
    });
  });

  test("typed by hand, a credit, another department's or team's payment, a line with no account: left; a deposit: neither", async () => {
    const sb = world({
      ledger_owner_charges: [onLine('l-3', 'u-1', 'shared'), onLine('l-4', 'u-1', 'team'), onLine('l-gone', 'u-1', 'gone')],
      payment_request_recoveries: [
        { request_id: 'r-1', unit_id: 'u-1', adjustment_id: 'deposit' }, { request_id: 'r-2', unit_id: 'u-1', adjustment_id: 'no-account' }, { request_id: 'r-3', unit_id: 'u-1', adjustment_id: 'income' },
      ],
      payment_request_lines: [
        line('request_id', 'r-1', 'u-1', '301-0001', 50_000, 0), line('request_id', 'r-2', 'u-1', null, 700, 0), line('request_id', 'r-3', 'u-1', '501-0001', 60, 0),
      ],
    });
    expect(await o2PaidBack(sb, CO, [
      { id: 'by-hand', unitId: 'u-1', amount: -1_000 }, { id: 'credit', unitId: 'u-1', amount: 2_500 }, { id: 'shared', unitId: 'u-1', amount: -5_000 },
      { id: 'team', unitId: 'u-1', amount: -9_000 }, { id: 'gone', unitId: 'u-1', amount: -30 }, { id: 'deposit', unitId: 'u-1', amount: -50_000 },
      { id: 'no-account', unitId: 'u-1', amount: -700 }, { id: 'income', unitId: 'u-1', amount: -60 },
    ])).toEqual({ paidBack: [], left: { chargesSen: 1_000 + 5_000 + 9_000 + 30 + 700 + 60, creditsSen: 2_500 } });
  });

  test("a unit a renovation team uses: what its owner paid back, and a bill they paid, are that team's, and left here", async () => {
    const sb = world({
      ledger_owner_charges: [onLine('l-2', 'u-1', 'a-1'), onLine('l-2', 'u-2', 'a-2')], conts_own_use_units: [{ id: 'u-2', used_by: 'inhouse_reno' }],
      accounts: [...world().tables.accounts, account('650-0010', 'EXPENSE', 'WATER')], acc_sub_departments: [...world().tables.acc_sub_departments, sub('sub-inhouse', 'In-house Reno', { department: 'supply', fixed_key: 'theconts' })],
    });
    expect(await o2PaidBack(sb, CO, [{ id: 'a-1', unitId: 'u-1', amount: -10_000 }, { id: 'a-2', unitId: 'u-2', amount: -20_000 }, { id: 'c', unitId: 'u-2', amount: 700, text: 'WATER SEPT' }]))
      .toEqual({ paidBack: [{ code: '601-0001', name: 'UPKEEP', amountSen: 10_000 }], left: { chargesSen: 20_000, creditsSen: 700 } });
  });

  test('a cost the owner paid for us goes onto its account, against what others paid back of it', async () => {
    const accounts = [...world().tables.accounts, account('650-0010', 'EXPENSE', 'WATER'), account('900-P006', 'EXPENSE', 'PENALTY')];
    const said = await o2PaidBack(world({ accounts }), CO, [
      { id: 'c-1', unitId: 'u-1', amount: 4_000, text: 'WATER BILL SEPT' }, { id: 'c-2', unitId: 'u-2', amount: -1_500, text: 'WATER SEPT' }, { id: 'c-3', unitId: 'u-2', amount: 700, text: 'COUNCIL COMPOUND' },
    ]);
    expect(said).toEqual({ paidBack: [{ code: '650-0010', name: 'WATER', amountSen: -2_500 }, { code: '900-P006', name: 'PENALTY', amountSen: -700 }], left: { chargesSen: 0, creditsSen: 0 } });
  });

  test("what the ledger has of them already: the owners' entries on Rental's costs, in the days asked for", async () => {
    const own = (line_id: string, source_type: string, entry_date: string, account_code: string, account_type: string, sides: [number, number], over: Row = {}) =>
      entry(line_id, account_code, sides[0], { source_type, entry_date, account_name: account_code, account_type, credit_sen: sides[1], posted: true, reversed: false, reversed_by_je: null, ...over });
    const sb = world({ v_gl_entries: [
      own('1', 'OWO', '2026-11-30', '601-0001', 'EXPENSE', [0, 9_000]), own('2', 'OWO', '2026-11-30', '601-0001', 'EXPENSE', [0, 1_000]), own('3', 'OWB', '2026-11-08', '900-P006', 'EXPENSE', [700, 0]), own('9', 'OWM', '2026-11-30', '601-0001', 'EXPENSE', [0, 400]),
      // Not a cost, another team's, taken back, another month's, another kind of entry's.
      own('4', 'OWB', '2026-11-08', '405-0005', 'LIABILITY', [0, 700]), own('5', 'OWO', '2026-11-30', '601-0001', 'EXPENSE', [0, 50], { sub_department_id: MAINTENANCE }),
      own('6', 'OWO', '2026-11-30', '601-0001', 'EXPENSE', [0, 60], { reversed: true, reversed_by_je: 'x' }), own('7', 'OWO', '2026-12-01', '601-0001', 'EXPENSE', [0, 70]), own('8', 'PV', '2026-11-30', '601-0001', 'EXPENSE', [80, 0]),
    ] });
    expect(await o2Booked(sb, CO, '2026-11-01', '2026-11-30')).toEqual([{ code: '601-0001', name: '601-0001', amountSen: 10_400 }, { code: '900-P006', name: '900-P006', amountSen: -700 }]);
  });

  test('nothing to place reads nothing; a read that fails is an error, never a figure without it', async () => {
    const none = { from: () => { throw new Error('no read expected'); } };
    expect(await o2PaidBack(none, CO, [{ id: 'credit', unitId: 'u-1', amount: 300 }])).toEqual({ paidBack: [], left: { chargesSen: 0, creditsSen: 300 } });
    await expect(o2PaidBack(world({}, { payment_request_recoveries: ['adjustment_id'] }), CO, [{ id: 'a', unitId: 'u-1', amount: -1 }])).rejects.toThrow(/payment_request_recoveries/);
  });
});
