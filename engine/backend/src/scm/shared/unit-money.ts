// ----------------------------------------------------------------------------
// Conts only: the account a unit's money is kept on, by the contract the unit is under (chew agreed on each, 22 Dec 2026).
//   only managed (MANAGE)     the tenant's rent, the owner's fee and the bills they pay back are not our income. They are
//                             kept on 405-0004, and paying the owner takes it off there;
//   rented to let on (RTR)    the tenant's rent waits on 471-0000: the month's rent, as the contract gives it, is income
//                             when the month is recorded (conts/month-entries.ts);
//   let by the month (LT)     rent is income in the month it is for, whichever day it came in: 550-0060 when that is the
//                             month it is received in, else 471-0000 until its month (conts/receipt-rents.ts);
//   any unit                  cleaning an owner pays for is on 570-0010, apart from the cleaning sold to customers.
// Finance types what it always typed. The server moves the line, and the forms say where to before it is saved, both by
// this file: the same one in engine/backend/src/scm/shared and engine/frontend/src/vendor/shared (compared by
// unit-money.canonical.test.ts).
// ----------------------------------------------------------------------------

/** What this can tell a contract by; null for any other, a share of the income. */
export type ContractKind = 'managed' | 'lease' | 'let';
/** A contract of a unit (public.conts_unit_contracts), its days YYYY-MM-DD. */
export type UnitContract = { kind: ContractKind | null; startsOn: string | null; endsOn: string | null; current: boolean };
/** A line of money for a unit as it is typed: its account, its words, the document's day, the unit's contracts. */
export type UnitLine = { account: string; words?: string | null; day: string; contracts: readonly UnitContract[] };
/** Where money received is kept. `months`: the months a rent on 471-0000 is income in; none when it is not one of LT's. */
export type Kept = { account: string; months: string[] };

export const RENT = '550-0060';
export const RENT_AHEAD = '471-0000';
export const FOR_OWNERS = '405-0004';
export const CLEANING_SALES = '570-0000';
export const OWNER_CLEANING = '570-0010';

/** Documents of this month on, for months from it on: what is before is in AutoCount, or keeps what was typed. */
export const BY_CONTRACT_FROM = '2026-11';
/** The first month in the books: rent for one before it counts in the month it is received in. */
const BOOKS_FROM = '2026-09';
/** The furthest a rent's month may be from the one it is received in: a year paid ahead. */
const MAX_MONTHS = 12;

/** What comes in for a unit we only manage: rent, our fee, and utility bills paid back (the accrual or the expense). */
const FOR_THE_OWNER = /^(?:550-0060|550-0100|471-0000|420-00\d0|650-00\d\d)$/;
/** What an owner of such a unit is paid from, as it was typed until now. */
const PAID_TO_OWNER: readonly string[] = [RENT, '651-0000', '652-0000'];
/** Whether a line on this account may move at all, so the contracts are read only then. */
export const movesIn = (account: string): boolean => account === CLEANING_SALES || FOR_THE_OWNER.test(account);
export const movesOut = (account: string): boolean => PAID_TO_OWNER.includes(account);

/** The contract a month is under, as the Unit report has it (functions/_lib/ownerStatement.ts unitForMonth): the unit's
 *  current one, unless that one starts later and an earlier one covers the month. */
export function contractIn(contracts: readonly UnitContract[], month: string): UnitContract | null {
  const current = contracts.find((c) => c.current) ?? null;
  if (!current?.startsOn || current.startsOn.slice(0, 7) <= month) return current;
  const earlier = contracts.filter((c) => !c.current && c.startsOn && c.startsOn.slice(0, 7) <= month && (!c.endsOn || c.endsOn >= `${month}-01`));
  return earlier.sort((a, b) => b.startsOn!.localeCompare(a.startsOn!)).at(0) ?? current;
}

const NAMES = ['JANUARY', 'FEBRUARY', 'MARCH', 'APRIL', 'MAY', 'JUNE', 'JULY', 'AUGUST', 'SEPTEMBER', 'OCTOBER', 'NOVEMBER', 'DECEMBER'];
const monthNo = (word: string): number => (word.length < 3 ? 0 : word === 'SEPT' ? 9 : NAMES.findIndex((n) => n === word || n.slice(0, 3) === word) + 1);
const count = (month: string): number => Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7)) - 1;
const monthAt = (n: number): string => `${Math.floor(n / 12)}-${String((n % 12) + 1).padStart(2, '0')}`;

/** The months a line's words name, in order: "RENTAL NOV26", "NOV 2026", "OCT - DEC 26", "NOV & DEC 26". A month counts
 *  with its year, or beside one that has it: a name alone may be somebody's (MAY, JUN). One with a day in front ("5 NOV
 *  26") is a date, and counts only when no other month is named. None when the words name none, or one more than a year
 *  from `received`. */
function namedIn(words: string | null | undefined, received: string): number[] {
  const t = String(words ?? '').toUpperCase().match(/[A-Z]+|\d+|[^A-Z\d\s]/g) ?? [];
  const near = count(received);
  type Named = { month: number; at: number | null; dated: boolean; from: number; to: number };
  const found: Named[] = [];
  for (let i = 0; i < t.length; i += 1) {
    const month = monthNo(t[i]!);
    if (!month) continue;
    const y = /^['’.\-/]$/.test(t[i + 1] ?? '') ? i + 2 : i + 1;
    const year = /^(?:20)?\d\d$/.test(t[y] ?? '') ? 2000 + Number(t[y]!.slice(-2)) : null;
    const at = year === null ? null : year * 12 + month - 1;
    const written = at !== null && Math.abs(at - near) <= MAX_MONTHS;
    const before = /^(?:ST|ND|RD|TH|[-./])$/.test(t[i - 1] ?? '') ? i - 2 : i - 1;
    const dated = /^\d{1,2}$/.test(t[before] ?? '') && Number(t[before]) >= 1 && Number(t[before]) <= 31 && before > (found.at(-1)?.to ?? -1);
    found.push({ month, at: written ? at : null, dated, from: dated ? before : i, to: written ? y : i });
  }
  /* How each is joined to the one after it: "-" and TO are every month between, "&" and "," both. */
  const joined = found.slice(1).map((b, i): 'range' | 'list' | null => {
    const between = t.slice(found[i]!.to + 1, b.from);
    if (between.length === 0) return 'list';
    if (between.length > 1) return null;
    return /^(?:[-–—~]|TO|UNTIL|TILL)$/.test(between[0]!) ? 'range' : /^(?:[&,+/]|AND)$/.test(between[0]!) ? 'list' : null;
  });
  for (let i = found.length - 2; i >= 0; i -= 1) {
    const [a, b] = [found[i]!, found[i + 1]!];
    if (a.at === null && b.at !== null && joined[i]) a.at = b.at - ((b.month - a.month + 12) % 12);
  }
  for (let i = 1; i < found.length; i += 1) {
    const [a, b] = [found[i - 1]!, found[i]!];
    if (b.at === null && a.at !== null && joined[i - 1]) b.at = a.at + ((b.month - a.month + 12) % 12);
  }
  const groups: Array<{ dated: boolean; months: number[] }> = [];
  found.forEach((f, i) => {
    if (f.at === null) return;
    const how = i > 0 && found[i - 1]!.at !== null ? joined[i - 1] : null;
    if (!how) { groups.push({ dated: f.dated, months: [f.at] }); return; }
    const g = groups.at(-1)!, last = found[i - 1]!.at!;
    g.dated &&= f.dated;
    if (how === 'range') for (let n = last + 1; n < f.at; n += 1) g.months.push(n);
    g.months.push(f.at);
  });
  const own = groups.some((g) => !g.dated) ? groups.filter((g) => !g.dated) : groups;
  const months = [...new Set(own.flatMap((g) => g.months))].sort((a, b) => a - b);
  return months.every((n) => Math.abs(n - near) <= MAX_MONTHS) ? months : [];
}
/** The same, as months a rent can be for; none when one is before the books start. */
export function monthsNamed(words: string | null | undefined, received: string): string[] {
  const months = namedIn(words, received);
  return months.every((n) => n >= count(BOOKS_FROM)) ? months.map(monthAt) : [];
}
/** Whether a line is only for months before BY_CONTRACT_FROM: a bill of October paid back in November, whose cost is in
 *  AutoCount. */
const forBefore = (l: UnitLine): boolean => {
  const months = namedIn(l.words, l.day.slice(0, 7));
  return months.length > 0 && months.at(-1)! < count(BY_CONTRACT_FROM);
};

/** The contract a line goes by: the one of the month its words name, else of its document's. */
export const contractKind = (l: UnitLine): ContractKind | null => {
  const month = l.day.slice(0, 7);
  return contractIn(l.contracts, monthsNamed(l.words, month)[0] ?? month)?.kind ?? null;
};

/** Where money received for a unit is kept. */
export function moneyIn(l: UnitLine): Kept {
  const received = l.day.slice(0, 7), on = (account: string, months: string[] = []): Kept => ({ account, months });
  if (received < BY_CONTRACT_FROM) return on(l.account);
  if (l.account === CLEANING_SALES) return on(OWNER_CLEANING);
  const named = monthsNamed(l.words, received), kind = contractKind(l);
  if (kind !== 'let' && forBefore(l)) return on(l.account);
  if (kind === 'managed' && FOR_THE_OWNER.test(l.account)) return on(FOR_OWNERS);
  if (kind === 'lease' && l.account === RENT) return on(RENT_AHEAD);
  if (kind === 'let' && (l.account === RENT || l.account === RENT_AHEAD) && named.length > 0) {
    return named.length === 1 && named[0] === received ? on(RENT) : on(RENT_AHEAD, named);
  }
  return on(l.account);
}

/** Where money paid out for a unit is taken from. A bill we pay is typed on its own account, whatever the contract. */
export function moneyOut(l: UnitLine): string {
  if (l.day.slice(0, 7) < BY_CONTRACT_FROM || forBefore(l)) return l.account;
  const kind = contractKind(l);
  if (kind === 'managed' && PAID_TO_OWNER.includes(l.account)) return FOR_OWNERS;
  return kind === 'lease' && l.account === RENT ? RENT_AHEAD : l.account;
}

/** An amount over its months, evenly, the last taking the odd sen. */
export function overMonths(sen: number, months: readonly string[]): Array<{ month: string; sen: number }> {
  const each = Math.floor(sen / months.length);
  return months.map((month, i) => ({ month, sen: i === months.length - 1 ? sen - each * i : each }));
}

/** The day a month's rent is income on: the day it came in when that is the month, else the month's nearest day to it. */
export function incomeDay(month: string, received: string): string {
  if (month === received.slice(0, 7)) return received;
  return month > received.slice(0, 7) ? `${month}-01` : new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).toISOString().slice(0, 10);
}
