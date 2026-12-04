// ----------------------------------------------------------------------------
// Cleaning P&L (chew, 2 Dec 2026): what the month's cleans earned the company, and what the Cleaning team cost.
// Company totals only: "我主要看的是公司的，我不需要看每位cleaner的".
//
//   GET /accounting/reports/cleaning-pnl?month=YYYY-MM
//
// The cleans: every finished clean whose own day falls in the month (public.conts_cleaning_jobs, migration 0427): the
// day it is priced on, not the day it was marked done. chew: "这个工作是 10 月的就会是 10 月的，11 月就是 11 月的". Each
// clean is split as Profit by job splits it (functions/_lib/jobProfit.ts cleaningMoney):
//   · charged: what the owner was charged for it; else what an outside client's invoice bills it at; else its price;
//   · the cleaner's pay: the cleaner's or vendor's invoices against it; else its cleaner pay;
//   · the company's share: what is left.
// A clean counts only with both a charge and a cleaner's pay. One missing either is left out and shown under Checks, so
// a gap never shows as profit.
//
// The Cleaning team's costs: the month's posted expense lines tagged to the Cleaning sub-department, counted as Spending
// by department counts them (acc/sub-department-spend.ts), and the laundry left under Rental (general). chew, 3 Dec
// 2026: "要算cleaning part". AutoCount's monthly laundry journal (670-0020 LAUNDRY EXPENSE) carries no team, so it sits
// under Rental (general). Laundry tagged to another team, or on the renovation side, stays out. Income lines are not
// read: an outside client's invoice books its income to the ledger, and its clean already counts it here. Cleaners'
// pay comes from the cleans, so a voucher paying cleaners that is tagged to Cleaning would count that pay twice.
//
// Profit = the company's share − the team's costs.
//
// Checks, none of them counted: cleans with no price, cleans with no cleaner's pay, owners' cleans not charged to the
// owner yet (counted at their price), and the month's other expense lines on a cleaning account left under Rental
// (general) instead of Cleaning.
// ----------------------------------------------------------------------------

import { requireActiveCompanyId } from '../scm/lib/companyScope';
import { canReadBooks } from '../scm/lib/houzs-perms';
import { paginateAll } from '../scm/lib/paginate-all';
import { countedLines, pnlTypes } from './sub-department-spend';
import { defaultSubDepartment, loadSubDepartments, type SubDepartment } from '../conts/sub-departments';

/* eslint-disable @typescript-eslint/no-explicit-any -- Hono context and PostgREST client, untyped throughout the acc layer */
type Ctx = any;
type Row = Record<string, any>;

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
/** The cleans' names as the office knows them (functions/_lib/cleaningBilling.ts KIND_NAME). */
export const KIND_LABEL: Record<string, string> = { turnover: 'Basic clean', deep_clean: 'Deep clean', light_clean: 'Light clean' };
const KIND_ORDER = ['turnover', 'deep_clean', 'light_clean'];
/** An account whose name says cleaning or laundry: its lines left under Rental (general) are shown to finance. */
export const CLEANING_ACCOUNT = /clean|laundr|linen/i;
/** A laundry account: its lines left under Rental (general) count as the Cleaning team's (chew, 3 Dec 2026). */
export const LAUNDRY_ACCOUNT = /laundr|linen/i;

/** A finished clean as public.conts_cleaning_jobs gives it. Money in sen. */
export type CleanJob = {
  id: string; kind: string; unit_id: string | null; job_day: string;
  amount: number | null; cleaner_pay: number | null; billed_sen: number | null; owner_charged: number | null; invoiced: number | null;
};
export type CleanRow = { who: 'owner' | 'outside'; kind: string; label: string; cleans: number; chargedSen: number; cleanerPaySen: number; companySen: number };
/** underGeneral: laundry left under Rental (general), counted as the team's. */
export type CostLine = { jeNo: string; date: string; source: string; accountCode: string; accountName: string; amountSen: number; notes: string | null; underGeneral?: boolean };
export type CleaningPnl = {
  month: string; from: string; to: string;
  rows: CleanRow[];
  cleans: { cleans: number; chargedSen: number; cleanerPaySen: number; companySen: number };
  /** name: the Cleaning sub-department's, or null when the ledger has none. */
  team: { name: string | null; costSen: number; accounts: Array<{ accountCode: string; accountName: string; amountSen: number }>; lines: CostLine[] };
  profitSen: number;
  checks: {
    noPrice: number;
    noPay: { cleans: number; chargedSen: number };
    notCharged: { cleans: number; amountSen: number };
    elsewhere: { amountSen: number; lines: CostLine[] };
  };
};

const sen = (v: unknown): number | null => (v == null || v === '' ? null : Number(v));

/** The month's first and last day. */
export function monthRange(month: string): { from: string; to: string } {
  const [y, m] = month.split('-').map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { from: `${month}-01`, to: `${month}-${String(last).padStart(2, '0')}` };
}

/** The cleans' part, by who pays and the type of clean: each clean split into charged, the cleaner's pay and the
 *  company's share. Pure. */
export function splitCleans(jobs: readonly CleanJob[]): Pick<CleaningPnl, 'rows' | 'cleans'> & { checks: Pick<CleaningPnl['checks'], 'noPrice' | 'noPay' | 'notCharged'> } {
  const rows = new Map<string, CleanRow>();
  let noPrice = 0;
  const noPay = { cleans: 0, chargedSen: 0 };
  const notCharged = { cleans: 0, amountSen: 0 };
  for (const j of jobs) {
    const who = j.unit_id ? 'owner' : 'outside';
    const ownerCharged = sen(j.owner_charged);
    const charged = ownerCharged ?? sen(j.billed_sen) ?? sen(j.amount);
    const pay = sen(j.invoiced) ?? sen(j.cleaner_pay);
    if (charged == null) { noPrice += 1; continue; }
    if (pay == null) { noPay.cleans += 1; noPay.chargedSen += charged; continue; }
    if (who === 'owner' && ownerCharged == null) { notCharged.cleans += 1; notCharged.amountSen += charged; }
    const key = `${who}|${j.kind}`;
    const r = rows.get(key) ?? { who, kind: j.kind, label: KIND_LABEL[j.kind] ?? j.kind, cleans: 0, chargedSen: 0, cleanerPaySen: 0, companySen: 0 };
    r.cleans += 1; r.chargedSen += charged; r.cleanerPaySen += pay; r.companySen += charged - pay;
    rows.set(key, r);
  }
  const rank = (k: string) => (KIND_ORDER.includes(k) ? KIND_ORDER.indexOf(k) : KIND_ORDER.length);
  const list = [...rows.values()].sort((a, b) => (a.who === b.who ? rank(a.kind) - rank(b.kind) : a.who === 'owner' ? -1 : 1));
  const sum = (k: 'cleans' | 'chargedSen' | 'cleanerPaySen' | 'companySen') => list.reduce((n, r) => n + r[k], 0);
  return {
    rows: list,
    cleans: { cleans: sum('cleans'), chargedSen: sum('chargedSen'), cleanerPaySen: sum('cleanerPaySen'), companySen: sum('companySen') },
    checks: { noPrice, noPay, notCharged },
  };
}

/** The ledger's Cleaning sub-department: a rental team named for cleaning. */
export const cleaningTeam = (list: readonly SubDepartment[]): SubDepartment | null =>
  list.filter((s) => s.department === 'rental' && !s.fixedKey && /\bclean/i.test(s.name)).sort((a, b) => Number(b.active) - Number(a.active) || a.sort - b.sort)[0] ?? null;

/** The Cleaning team's expense lines in [from, to] with the laundry left under Rental (general), and the other
 *  cleaning lines left there. With no Cleaning team, the laundry is only listed too. */
async function teamCosts(sb: any, companyId: number, from: string, to: string): Promise<{ team: CleaningPnl['team']; elsewhere: CleaningPnl['checks']['elsewhere'] }> {
  const loaded = await loadSubDepartments(sb, companyId);
  if (!loaded.ok) throw new Error(`cleaning P&L: ${loaded.error}`);
  const team = cleaningTeam(loaded.list);
  let general: SubDepartment | null = null;
  try { general = defaultSubDepartment(loaded.list, 'rental'); } catch { general = null; }
  const [types, lines] = await Promise.all([pnlTypes(sb, companyId), countedLines(sb, companyId, from, to)]);
  const mine: CostLine[] = [];
  const elsewhere: CostLine[] = [];
  for (const l of lines as Array<Row & { je: Row }>) {
    const t = types.get(String(l.account_code));
    if (t?.type !== 'EXPENSE') continue;
    const amountSen = Number(l.debit_sen ?? 0) - Number(l.credit_sen ?? 0);
    if (amountSen === 0) continue;
    const line: CostLine = {
      jeNo: String(l.je.je_no ?? ''), date: String(l.je.entry_date ?? '').slice(0, 10), source: `${l.je.source_type ?? ''} ${l.je.source_doc_no ?? ''}`.trim(),
      accountCode: String(l.account_code), accountName: t.name, amountSen, notes: l.notes ?? null,
    };
    const sub = l.sub_department_id ? String(l.sub_department_id) : null;
    const underGeneral = l.department === 'rental' && (!sub || sub === general?.id);
    if (team && sub === team.id) mine.push(line);
    else if (team && underGeneral && LAUNDRY_ACCOUNT.test(t.name)) mine.push({ ...line, underGeneral: true });
    else if (underGeneral && CLEANING_ACCOUNT.test(t.name)) elsewhere.push(line);
  }
  const byDate = (a: CostLine, b: CostLine) => a.date.localeCompare(b.date) || a.jeNo.localeCompare(b.jeNo);
  const accounts = new Map<string, { accountCode: string; accountName: string; amountSen: number }>();
  for (const l of mine) {
    const a = accounts.get(l.accountCode) ?? { accountCode: l.accountCode, accountName: l.accountName, amountSen: 0 };
    a.amountSen += l.amountSen;
    accounts.set(l.accountCode, a);
  }
  const total = (xs: CostLine[]) => xs.reduce((n, l) => n + l.amountSen, 0);
  return {
    team: { name: team?.name ?? null, costSen: total(mine), accounts: [...accounts.values()].sort((a, b) => a.accountCode.localeCompare(b.accountCode)), lines: mine.sort(byDate) },
    elsewhere: { amountSen: total(elsewhere), lines: elsewhere.sort(byDate) },
  };
}

/** The finished cleans whose own day is in [from, to]. */
async function cleansIn(sb: any, from: string, to: string): Promise<CleanJob[]> {
  const r = await paginateAll((f: number, t: number) => sb.schema('public').from('conts_cleaning_jobs')
    .select('id, kind, unit_id, job_day, amount, cleaner_pay, billed_sen, owner_charged, invoiced')
    .gte('job_day', from).lte('job_day', to).order('id').range(f, t));
  if (r.error) throw new Error(`cleaning P&L: cleans: ${(r.error as { message?: string }).message ?? 'failed'}`);
  return (r.data ?? []) as CleanJob[];
}

export async function cleaningPnl(sb: any, companyId: number, month: string): Promise<CleaningPnl> {
  const { from, to } = monthRange(month);
  const [jobs, costs] = await Promise.all([cleansIn(sb, from, to), teamCosts(sb, companyId, from, to)]);
  const split = splitCleans(jobs);
  return {
    month, from, to, rows: split.rows, cleans: split.cleans, team: costs.team,
    profitSen: split.cleans.companySen - costs.team.costSen,
    checks: { ...split.checks, elsewhere: costs.elsewhere },
  };
}

export const cleaningPnlHandler = async (c: Ctx): Promise<Response> => {
  /* A P&L is statement data: the statements' own key, as Spending by department. */
  if (!canReadBooks(c)) return c.json({ error: "You don't have permission to read the financial statements." }, 403);
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  const month = String(c.req.query('month') ?? '');
  if (!MONTH.test(month)) return c.json({ error: 'bad_month', message: 'month must be YYYY-MM.' }, 400);
  try { return c.json(await cleaningPnl(c.get('supabase'), co.companyId, month)); }
  catch (e) { return c.json({ error: 'load_failed', reason: (e as Error).message }, 500); }
};
