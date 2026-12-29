// Conts only (not part of Houzs's code): what salaries paid were for, as Receipts and payments (money-in-out.ts) prints them.
//
// The month's salary journal has the pay on the accounts that say what it was for, by team, and what is owed for it on the
// accruals: net pay, EPF, SOCSO, EIS, PCB, SKBBK, HRDF. A payment settles an accrual and says neither (owner, 28 Dec 2026:
// renovation's salaries by brand and Cleaning's, operation in cost of sales and management in expenses, here as on the Profit
// and loss). So it is shared over the pay of the last month that has a journal by then, by account and team: once all that a
// month owes is paid, each account has what the Profit and loss has for that month.
//   · An amount that names a team is that team's; any other is for what the ones that name a team leave.
//   · Dream Crafter is a company of its own that pays its own staff: only an amount that names it is for them.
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
/** Where pay is a cost: the operation of renovation and of Cleaning, part-timers, the staff's accounts and the management's. */
const PAY = /^(?:606-|670-0030$|900-S002$|9\d\d-(?:S001|M002)$)/;

type Tags = { department: string | null; sub_department_id: string | null };
type Line = Tags & {
  je_no: string; entry_date: string; source_type: string | null; account_code: string; debit_sen: number | string | null; credit_sen: number | string | null;
  posted: boolean | null; reversed: boolean | null; reversed_by_je: string | null;
};
/** Pay on one account for one team. */
export type Pay = { code: string; sen: number; tags: Tags };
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
    .in('account_code', [NET_PAY, ...[...codes].filter((c) => PAY.test(c))]).order('line_id').range(f, t));
  if (error || !data) throw new Error(`salary journals: ${error?.message ?? 'no answer'}`);
  const entries = new Map<string, { day: string; owedSen: number; pay: Pay[] }>();
  for (const l of data) {
    if (!countsInTheBooks(l) || l.source_type?.startsWith('OPENING')) continue;
    const e = entries.get(l.je_no) ?? { day: l.entry_date, owedSen: 0, pay: [] };
    entries.set(l.je_no, e);
    const sen = Number(l.debit_sen ?? 0) - Number(l.credit_sen ?? 0);
    if (l.account_code === NET_PAY) e.owedSen -= sen;
    else e.pay.push({ code: l.account_code, sen, tags: { department: l.department, sub_department_id: l.sub_department_id } });
  }
  /* One that owes net pay for the pay it has. A transfer the bank sent back owes it again and has none. */
  const journals = [...entries.values()].filter((e) => e.owedSen > 0 && e.pay.length > 0);
  const moved = [...entries.values()].filter((e) => e.owedSen === 0 && sumOf(e.pay) === 0);
  const payIn = (month: string): Pay[] => together([...journals, ...moved].flatMap((e) => (e.day.startsWith(month) ? e.pay : []))).filter((p) => p.sen > 0);
  return { days: journals.map((e) => e.day).sort(), pay: new Map(journals.map((e) => [e.day.slice(0, 7), payIn(e.day.slice(0, 7))])) };
}

/** An amount paid, `of` a payment's line or a line of the bill it settled. */
export type Paid<T> = { of: T; day: string; code: string | null; sen: number; team: string | null };

/** What the amounts that pay salaries were for. One that is not here is for no salary, or has no journal to go by. */
export function salariesPaid<T>({ days, pay }: SalaryJournals, teams: readonly SubDepartment[], paid: ReadonlyArray<Paid<T>>): Map<T, Pay[]> {
  const idOf = (key: SubDepartment['fixedKey']): string | undefined => teams.find((t) => t.fixedKey === key)?.id;
  const company = idOf('company'), paysItsOwn = idOf('dreamcrafter');
  const teamOf = ({ tags }: Pay): string | undefined => tags.sub_department_id ?? teams.find((t) => t.department === tags.department && isDepartmentDefault(t))?.id;
  /* The month of the journal a payment is for. */
  const forMonth = (day: string): string | undefined => (days.filter((d) => d <= day).at(-1) ?? days.at(0))?.slice(0, 7);
  const out = new Map<T, Pay[]>();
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
  for (const p of paid) {
    const month = OWED.has(p.code) && forMonth(p.day);
    if (month) { const key = `${month} ${p.day.slice(0, 7)}`; months.set(key, [...(months.get(key) ?? []), p]); }
  }
  for (const [key, own] of months) {
    const byTeam = new Map<string | undefined, Pay[]>();
    for (const p of pay.get(key.slice(0, 7)) ?? []) byTeam.set(teamOf(p), [...(byTeam.get(teamOf(p)) ?? []), p]);
    /* Company, or a team with no pay that month: the amount is everybody's. */
    const named = ({ team }: Paid<T>): string | null => (team && team !== company && (byTeam.has(team) || team === paysItsOwn) ? team : null);
    const left = [...byTeam].flatMap(([team, its]) => { const rest = share(own.filter((p) => named(p) === team), its); return team === paysItsOwn ? [] : rest; });
    share(own.filter((p) => named(p) === null), left);
  }
  return out;
}
