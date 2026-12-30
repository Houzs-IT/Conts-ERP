// Conts only (not part of Houzs's code): what salaries paid were for, as Receipts and payments (money-in-out.ts) prints them.
//
// The month's salary journal has the pay on the accounts that say what it was for, by team, and what is owed for it on the
// accruals: net pay, EPF, SOCSO, EIS, PCB, SKBBK, HRDF. A payment settles an accrual and says neither (owner, 28 Dec 2026:
// renovation's salaries by brand and Cleaning's, operation in cost of sales and management in expenses, here as on the Profit
// and loss). So it is shared over the pay of the last month that has a journal by then, by account and team: once all that a
// month owes is paid, each account has what the Profit and loss has for that month.
//   · An amount that names a team is that team's; any other is for what the ones that name a team leave.
//   · Dream Crafter is a company of its own that pays its own staff. What they cost is owed to it, on the account between the
//     two companies, and the money sent to it every month pays that back (owner, 28 Dec 2026: "是发薪水，就是dc reno 的薪水"). So
//     what it was sent in a month, less what it sent back, is its salaries as far as its pay goes; the rest stays on that
//     account, as in the ledger. Of the accruals, only an amount that names it is for them.
//   · A month's journals count together, with the entries that only move pay from one account or team to another.
//   · What was owed when the books start (the pay of August 2026, OPENING entries) is read through the first month's journal.
//   · What is paid in a month is shared by itself, so the month reads the same alone and in a longer period.
// An amount with no journal to go by stays on the accrual.
import { countsInTheBooks } from '../acc/reversal-pairs';
import { paginateAll } from '../scm/lib/paginate-all';
import { shareOver } from './autocount-payments';
import { isDepartmentDefault, type SubDepartment } from './sub-departments';

/* eslint-disable-next-line @typescript-eslint/no-explicit-any -- PostgREST client, untyped as in the modules it sits beside */
type Db = any;

const NET_PAY = '410-0010';
/** What a salary journal owes (engine/frontend/src/conts/payrollJournal.ts). */
const OWED: ReadonlySet<string | null> = new Set([NET_PAY, '410-0020', '410-0030', '410-0040', '410-0050', '410-0080', '410-0090']);
/** What is between the company and Dream Crafter, where a journal owes Dream Crafter its pay, and the accounts that is on. */
const DREAM_CRAFTER = '360-0020', ITS_PAY: ReadonlySet<string> = new Set(['606-0020', '914-S001']);
/** Where pay is a cost: the operation of renovation and of Cleaning, part-timers, the staff's accounts and the management's. */
const PAY = /^(?:606-|670-0030$|900-S002$|9\d\d-(?:S001|M002)$)/;

type Tags = { department: string | null; sub_department_id: string | null };
type Line = Tags & {
  je_no: string; entry_date: string; source_type: string | null; account_code: string; debit_sen: number | string | null; credit_sen: number | string | null;
  posted: boolean | null; reversed: boolean | null; reversed_by_je: string | null;
};
/** Pay on one account for one team. */
export type Pay = { code: string; sen: number; tags: Tags };
/** What part of an amount paid was for. With no tags: for no pay, so it stays on the account it was paid on. */
export type PaidFor = Omit<Pay, 'tags'> & { tags?: Tags };
/** The days there is a salary journal, oldest first, and each month's pay. */
export type SalaryJournals = { days: string[]; pay: Map<string, Pay[]> };

const sumOf = (list: ReadonlyArray<{ sen: number }>): number => list.reduce((s, x) => s + x.sen, 0);
/** Each account and team once, without those that come to nothing. */
function together(list: readonly Pay[]): Pay[] {
  const by = new Map<string, Pay>();
  for (const p of list) { const key = JSON.stringify([p.code, p.tags]); by.set(key, { ...p, sen: p.sen + (by.get(key)?.sen ?? 0) }); }
  return [...by.values()].filter((p) => p.sen !== 0);
}
const less = (all: readonly Pay[], some: readonly Pay[]): Pay[] => together([...all, ...some.map((p) => ({ ...p, sen: -p.sen }))]);

/** The salary journals there are. `codes`: the chart's accounts. */
export async function salaryJournals(sb: Db, companyId: number, codes: Iterable<string>): Promise<SalaryJournals> {
  const { data, error } = await paginateAll<Line>((f, t) => sb.from('v_gl_entries')
    .select('je_no, entry_date, source_type, account_code, debit_sen, credit_sen, department, sub_department_id, posted, reversed, reversed_by_je').eq('company_id', companyId)
    .in('account_code', [NET_PAY, DREAM_CRAFTER, ...[...codes].filter((c) => PAY.test(c))]).order('line_id').range(f, t));
  if (error || !data) throw new Error(`salary journals: ${error?.message ?? 'no answer'}`);
  const entries = new Map<string, { day: string; owedSen: number; toItSen: number; pay: Pay[] }>();
  for (const l of data) {
    if (!countsInTheBooks(l) || l.source_type?.startsWith('OPENING')) continue;
    const e = entries.get(l.je_no) ?? { day: l.entry_date, owedSen: 0, toItSen: 0, pay: [] };
    entries.set(l.je_no, e);
    const sen = Number(l.debit_sen ?? 0) - Number(l.credit_sen ?? 0);
    if (l.account_code === NET_PAY) e.owedSen -= sen;
    else if (l.account_code === DREAM_CRAFTER) e.toItSen -= sen;
    else e.pay.push({ code: l.account_code, sen, tags: { department: l.department, sub_department_id: l.sub_department_id } });
  }
  /* One that owes net pay for the pay it has, or owes Dream Crafter for Dream Crafter's. A transfer the bank sent back owes net
     pay again and has none, and what Dream Crafter paid for the company is no journal. */
  const journals = [...entries.values()].filter((e) => (e.owedSen > 0 && e.pay.length > 0) || (e.toItSen > 0 && e.pay.some((p) => ITS_PAY.has(p.code))));
  const moved = [...entries.values()].filter((e) => e.owedSen === 0 && e.toItSen === 0 && sumOf(e.pay) === 0);
  const payIn = (month: string): Pay[] => together([...journals, ...moved].flatMap((e) => (e.day.startsWith(month) ? e.pay : []))).filter((p) => p.sen > 0);
  return { days: journals.map((e) => e.day).sort(), pay: new Map(journals.map((e) => [e.day.slice(0, 7), payIn(e.day.slice(0, 7))])) };
}

/** An amount paid, `of` a payment's line or a line of the bill it settled. */
export type Paid<T> = { of: T; day: string; code: string | null; sen: number; team: string | null };

/** What Dream Crafter was sent in a month, less what it sent back, past what its pay still needs after the accruals' part: how much
    of each amount, the last of them first. Below zero, what it sent back past what it was sent. */
function beyondItsPay<T>(paid: ReadonlyArray<Paid<T>>, paySen: number): Map<T, number> {
  const sent = paid.filter((p) => p.code === DREAM_CRAFTER), sentSen = sumOf(sent);
  const needsSen = Math.max(paySen - (sumOf(paid) - sentSen), 0);
  let left = sentSen - Math.max(Math.min(sentSen, needsSen), 0);
  const out = new Map<T, number>();
  for (const { of, sen } of sent.reverse()) {
    if (Math.sign(sen) !== Math.sign(left)) continue;
    const part = Math.sign(sen) * Math.min(Math.abs(sen), Math.abs(left));
    out.set(of, part);
    left -= part;
  }
  return out;
}

/** What the amounts that pay salaries were for. One that is not here is for no salary, or has no journal to go by. */
export function salariesPaid<T>({ days, pay }: SalaryJournals, teams: readonly SubDepartment[], paid: ReadonlyArray<Paid<T>>): Map<T, PaidFor[]> {
  const idOf = (key: SubDepartment['fixedKey']): string | undefined => teams.find((t) => t.fixedKey === key)?.id;
  const company = idOf('company'), paysItsOwn = idOf('dreamcrafter');
  const teamOf = ({ tags }: Pay): string | undefined => tags.sub_department_id ?? teams.find((t) => t.department === tags.department && isDepartmentDefault(t))?.id;
  /* The month of the journal a payment is for. */
  const forMonth = (day: string): string | undefined => (days.filter((d) => d <= day).at(-1) ?? days.at(0))?.slice(0, 7);
  const out = new Map<T, PaidFor[]>();
  /* Amounts over some pay in proportion, and what they leave of it. Each has what it adds to those before it, so together they
     come out to the sen. */
  const share = (amounts: ReadonlyArray<Paid<T>>, over: readonly Pay[]): Pay[] => {
    let sen = 0, before: Pay[] = [];
    for (const a of amounts) {
      const after = shareOver(sen += a.sen, over), its = less(after, before);
      if (its.length > 0) out.set(a.of, its);
      before = after;
    }
    return less(over, before).filter((p) => p.sen > 0);
  };
  const months = new Map<string, Array<Paid<T>>>();
  for (const p of [...paid].sort((a, b) => a.day.localeCompare(b.day))) {
    const month = (OWED.has(p.code) || (paysItsOwn && p.code === DREAM_CRAFTER)) && forMonth(p.day);
    if (month) { const key = `${month} ${p.day.slice(0, 7)}`; months.set(key, [...(months.get(key) ?? []), p]); }
  }
  for (const [key, own] of months) {
    const byTeam = new Map<string | undefined, Pay[]>();
    for (const p of pay.get(key.slice(0, 7)) ?? []) byTeam.set(teamOf(p), [...(byTeam.get(teamOf(p)) ?? []), p]);
    /* Company, or a team with no pay that month: the amount is everybody's. One on Dream Crafter's account is for its own. */
    const named = ({ code, team }: Paid<T>): string | null | undefined =>
      (code === DREAM_CRAFTER ? paysItsOwn : team && team !== company && (byTeam.has(team) || team === paysItsOwn) ? team : null);
    const itsOwn = own.filter((p) => named(p) === paysItsOwn);
    const beyond = beyondItsPay(itsOwn, sumOf(byTeam.get(paysItsOwn) ?? []));
    const salaries = own.map((p) => ({ ...p, sen: p.sen - (beyond.get(p.of) ?? 0) }));
    const left = [...byTeam].flatMap(([team, its]) => { const rest = share(salaries.filter((p) => named(p) === team), its); return team === paysItsOwn ? [] : rest; });
    share(salaries.filter((p) => named(p) === null), left);
    for (const [of, sen] of beyond) { const salary = out.get(of); if (salary) out.set(of, [...salary, { code: DREAM_CRAFTER, sen }]); }
  }
  return out;
}
