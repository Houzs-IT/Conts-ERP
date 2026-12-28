/* The account a unit's money is kept on, by its contract, and the months a line's words name (chew, 22 Dec 2026). The
   contract a month is under is compared with the Unit report's own rule in src/lib/unitMoney.test.mjs. */
import { describe, expect, test } from 'vitest';
import { contractIn, incomeDay, moneyIn, moneyOut, monthsNamed, overMonths, type ContractKind, type UnitContract } from './unit-money';

const under = (kind: ContractKind | null, startsOn = '2026-01-01', endsOn: string | null = null, current = true): UnitContract => ({ kind, startsOn, endsOn, current });

describe("the months a line's words name", () => {
  test.each([
    ['ROOM 6 RENTAL NOV26', ['2026-11']], ['PARKING NOV 26', ['2026-11']], ['NOV 2026 RENTAL', ['2026-11']], ["RENTAL DEC'26", ['2026-12']], ['Rental December 2026', ['2026-12']],
    ['RENTAL SEPT 26', ['2026-09']], ['RENTAL JAN27', ['2027-01']], ['ROOM 6 NOV26', ['2026-11']], ['ROOM 106 DEC26', ['2026-12']], ['R6DEC26', ['2026-12']],
    ['OCT - DEC 26', ['2026-10', '2026-11', '2026-12']], ['OCT26-DEC26', ['2026-10', '2026-11', '2026-12']], ['NOV TO JAN 27', ['2026-11', '2026-12', '2027-01']], ['NOV & DEC 26', ['2026-11', '2026-12']],
    ['DEC 26 - JAN', ['2026-12', '2027-01']], ['NOV26, DEC26', ['2026-11', '2026-12']], ['NOV26 DEC26', ['2026-11', '2026-12']], ['NOV/DEC 26', ['2026-11', '2026-12']],
    /* A date is no month of rent beside one that is; alone, it is all there is to go by. */
    ['RENTAL DEC26 (PAID 28 NOV 26)', ['2026-12']], ['28 NOV 26 RENTAL', ['2026-11']], ['15TH NOV 26 - 14TH DEC 26', ['2026-11', '2026-12']],
  ])('%s: %j', (words, months) => expect(monthsNamed(words, '2026-11')).toEqual(months));

  test.each([
    '', null, 'ROOM 6 RENTAL', '2 MONTHS RENTAL', 'RENTAL NOV', 'MAY LING ROOM 3', 'JUN & CO', 'MARCHING BAND 26', 'DECOR 26',
    'RENTAL AUG26', 'RENTAL DEC 15', 'RENTAL JAN28', 'RENTAL NOV 100', 'JUL 26 - DEC 26',
  ])('%s: none', (words) => expect(monthsNamed(words, '2026-11')).toEqual([]));

  test('a year ahead, and no more', () => {
    expect(monthsNamed('JAN27 - DEC27', '2026-12')).toHaveLength(12);
    expect(monthsNamed('JAN27 - DEC27', '2026-11')).toEqual([]);
  });
});

describe('the contract a month is under', () => {
  const old = under('managed', '2026-01-01', '2026-12-31', false), now = under(null, '2027-01-01');
  test('the current one, and before it began the earlier one that covers the month', () => {
    expect(contractIn([now, old], '2027-01')).toBe(now);
    expect(contractIn([now, old], '2026-12')).toBe(old);
    expect(contractIn([old], '2026-12')).toBeNull();
    expect(contractIn([], '2026-12')).toBeNull();
  });
  test('still the current one after it ended, before it began with no other, and with no start', () => {
    expect(contractIn([under('let', '2025-01-01', '2026-06-30')], '2026-12')?.kind).toBe('let');
    expect(contractIn([now], '2026-12')).toBe(now);
    expect(contractIn([under('let', null as unknown as string), old], '2026-02')?.kind).toBe('let');
  });
  test('of several earlier ones, the latest to start', () => {
    const older = under('let', '2025-01-01', null, false);
    expect(contractIn([older, now, old], '2026-05')).toBe(old);
    expect(contractIn([older, now, old], '2025-05')).toBe(older);
  });
});

describe('money received for a unit', () => {
  const received = (kind: ContractKind | null, account: string, words: string | null = null, day = '2026-11-28') => moneyIn({ account, words, day, contracts: [under(kind)] });

  test.each(['550-0060', '550-0100', '471-0000', '420-0010', '420-0020', '650-0020'])('one we only manage: %s is kept for the owner', (account) => {
    expect(received('managed', account, 'NOV26')).toEqual({ account: '405-0004', months: [] });
  });
  test('its deposit, and anything else, as typed', () => {
    expect(received('managed', '440-0000')).toEqual({ account: '440-0000', months: [] });
    expect(received('managed', '405-0004')).toEqual({ account: '405-0004', months: [] });
  });
  test('one we rent to let on: the rent waits, whatever month it names', () => {
    for (const words of ['NOV26', 'DEC26', null]) expect(received('lease', '550-0060', words)).toEqual({ account: '471-0000', months: [] });
    expect(received('lease', '420-0010')).toEqual({ account: '420-0010', months: [] });
  });
  test("a long-term one: this month's rent is income, another month's waits for it", () => {
    expect(received('let', '550-0060', 'ROOM 6 NOV26')).toEqual({ account: '550-0060', months: [] });
    expect(received('let', '550-0060', 'ROOM 6')).toEqual({ account: '550-0060', months: [] });
    expect(received('let', '550-0060', 'ROOM 6 DEC26')).toEqual({ account: '471-0000', months: ['2026-12'] });
    expect(received('let', '550-0060', 'NOV - DEC 26')).toEqual({ account: '471-0000', months: ['2026-11', '2026-12'] });
    expect(received('let', '550-0060', 'OCT26')).toEqual({ account: '471-0000', months: ['2026-10'] });
  });
  test('saved again it is the same line; its month put right, it is income', () => {
    expect(received('let', '471-0000', 'ROOM 6 DEC26')).toEqual({ account: '471-0000', months: ['2026-12'] });
    expect(received('let', '471-0000', 'ROOM 6 NOV26')).toEqual({ account: '550-0060', months: [] });
    expect(received('let', '471-0000', 'ROOM 6')).toEqual({ account: '471-0000', months: [] });
  });
  test('cleaning an owner pays for is told from cleaning sold', () => {
    for (const kind of ['managed', 'lease', 'let', null] as const) expect(received(kind, '570-0000')).toEqual({ account: '570-0010', months: [] });
    expect(moneyIn({ account: '570-0000', day: '2026-11-05', contracts: [] })).toEqual({ account: '570-0010', months: [] });
  });
  test('any other unit, one with no contract, and a month before November 2026: as typed', () => {
    expect(received(null, '550-0060', 'DEC26')).toEqual({ account: '550-0060', months: [] });
    expect(moneyIn({ account: '550-0060', words: 'DEC26', day: '2026-11-28', contracts: [] })).toEqual({ account: '550-0060', months: [] });
    expect(received('managed', '550-0060', 'NOV26', '2026-10-28')).toEqual({ account: '550-0060', months: [] });
  });
  test('a bill or a rent of October or before, paid now: as typed, for its cost is not in these books', () => {
    for (const words of ['TNB OCT26', 'WIFI JUL26', 'WATER SEP - OCT 26', 'TNB PAID 5 OCT 26']) expect(received('managed', '420-0010', words).account).toBe('420-0010');
    for (const words of ['TNB OCT - NOV 26', 'TNB NOV26 (BILL 20 OCT 26)', 'TNB']) expect(received('managed', '420-0010', words).account).toBe('405-0004');
    expect(received('managed', '550-0060', 'OCT26').account).toBe('550-0060');
    expect(received('lease', '550-0060', 'OCT26').account).toBe('550-0060');
  });
  test('the contract is the one of the month the rent is for', () => {
    const contracts = [under(null, '2027-01-01'), under('managed', '2026-01-01', '2026-12-31', false)];
    expect(moneyIn({ account: '550-0060', words: 'DEC26', day: '2027-01-04', contracts }).account).toBe('405-0004');
    expect(moneyIn({ account: '550-0060', words: 'JAN27', day: '2026-12-29', contracts }).account).toBe('550-0060');
    expect(moneyIn({ account: '550-0060', day: '2026-12-29', contracts }).account).toBe('405-0004');
  });
});

describe('money paid out for a unit', () => {
  const paid = (kind: ContractKind | null, account: string, day = '2026-12-04') => moneyOut({ account, words: 'DEC 2026 RENTAL', day, contracts: [under(kind)] });
  test('the owner of one we only manage is paid from what is kept for them; a bill of it is a cost', () => {
    for (const account of ['550-0060', '651-0000', '652-0000']) expect(paid('managed', account)).toBe('405-0004');
    for (const account of ['420-0010', '650-0030', '650-0120', '440-0000']) expect(paid('managed', account)).toBe(account);
  });
  test('a tenant of one we rent to let on is paid back from their rent; the rest as typed', () => {
    expect(paid('lease', '550-0060')).toBe('471-0000');
    expect(paid('lease', '651-0000')).toBe('651-0000');
    expect(paid('let', '550-0060')).toBe('550-0060');
    expect(paid(null, '652-0000')).toBe('652-0000');
    expect(paid('managed', '550-0060', '2026-10-31')).toBe('550-0060');
  });
  test('a month before November 2026, paid now: as typed', () => {
    const late = (kind: ContractKind) => moneyOut({ account: '550-0060', words: 'OCT 2026 RENTAL', day: '2026-11-04', contracts: [under(kind)] });
    expect([late('managed'), late('lease')]).toEqual(['550-0060', '550-0060']);
  });
});

test('an amount over its months comes to the amount, and each month has its day', () => {
  expect(overMonths(1_000, ['2026-10', '2026-11', '2026-12'])).toEqual([{ month: '2026-10', sen: 333 }, { month: '2026-11', sen: 333 }, { month: '2026-12', sen: 334 }]);
  expect(['2026-10', '2026-11', '2026-12', '2027-02'].map((m) => incomeDay(m, '2026-11-28'))).toEqual(['2026-10-31', '2026-11-28', '2026-12-01', '2027-02-01']);
  expect(incomeDay('2027-02', '2027-03-04')).toBe('2027-02-28');
});
