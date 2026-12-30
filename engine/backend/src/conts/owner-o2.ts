// ----------------------------------------------------------------------------
// Where an owner's credit or charge (O2) goes in the ledger. chew, 22 Dec 2026: "o2 拿回的应该和我的付款抵消， 然后我补给owner的
// 就是owner帮我付我要记账吧": a charge comes off the payment it takes back, a credit is a cost the owner paid for us.
//
// An owner is paid their share, or their rent, less the charges and plus the credits. Which account each belongs to:
//   · one made from a utility bill: the bill's expense;
//   · a charge tied to the payment it takes back, in one of three places, each keeping the charge's id (adjustment_id):
//       scm.ledger_owner_charges        one ledger line finance charged an owner for (0440). More than the line may be
//                                       charged, a markup (0444): what is over is the company's, so all of it comes off;
//       scm.payment_request_recoveries  a payment request the owner pays back (0352);
//       scm.staff_receipt_recoveries    a staff claim the owner pays back (0363).
//     The last two are kept by unit, not by line, so they come off the unit's lines in order, each as far as its amount (a
//     maintenance job's line is never paid back this way: conts/owner-recovery.ts);
//   · any other by its words, for the kinds chew has placed (WORDS).
// What a unit is short is paid to nobody ("不应该有负数的"): the owner owes it to us, on 305-0001, until a later month or
// another of their units takes it off (`carried`).
// The rest names nothing (a renovation balance, a one-off), or puts an earlier month's share right: it stays in the share,
// and finance moves it with a journal where it belongs elsewhere (chew: no kind to choose on a typed one, "不要先").
//
// On a unit we only manage (`tenantPays`) there is no share: its rent is money we hold for its owner, on 405-0004. What
// names nothing there goes with our fee, and a typed credit for a bill the tenant pays is the tenant's money passed on: it
// stays where the tenant's payment is, no cost of ours.
//
// Read by the month's entries (owner-invoices.ts, month-entries.ts), by the bills owners paid (owner-bills.ts) and by the
// Profit and loss · Rental page (o2-paid-back.ts), so the page and the ledger put a charge on the same account.
// ----------------------------------------------------------------------------
import { isDepartment, type Department } from '../acc/rules';
import { chunkIn, paginateAll } from '../scm/lib/paginate-all';
import { FOR_OWNERS, OWNER_CLEANING } from '../scm/shared/unit-money';
import { cleaningTeam, loadSubDepartments, maintenanceTeam, type SubDepartment } from './sub-departments';
import { ACCRUAL_EXPENSE } from './utility-accrual';

/* eslint-disable @typescript-eslint/no-explicit-any -- PostgREST client, untyped as everywhere in conts/ */

/** What owners are paid: a share of the income, or a rent. */
export const SHARE_ACCOUNT = '652-0000';
export const RENT_ACCOUNT = '651-0000';
/** What a unit was short, until it is deducted. */
export const OWED_BY_OWNERS = '305-0001';
/** Our fee on a unit we only manage. */
export const FEE_ACCOUNT = '550-0100';

/** An owner credit or charge of the Unit report, a charge below zero, in sen. */
export type O2Item = {
  /** pos.owner_adjustments.id; null on a line whose adjustment is gone. */
  id: string | null;
  unitId: string;
  amount: number;
  /** Its words. */
  text?: string | null;
  /** Made from a utility bill: the bill's kind (pos.expenses.category). Or, on a unit we only manage, one of its bills. */
  bill?: string | null;
  /** On a unit we only manage alone: the kinds of bill its tenant pays, or none of them. */
  tenantPays?: readonly string[];
  /** A late change to a locked month, or a final month put right. */
  late?: boolean;
  /** What a unit was short: above zero where it is moved on, below where it is taken off (functions/_lib/carryOver.ts). */
  carried?: boolean;
};
/** A part of one, signed as it is: the account, department, team and project it belongs to. */
export type O2Part = { code: string; department: Department; subId: string | null; projectId: number | null; amount: number };
export type ChartAccount = { name: string; type: string; open: boolean };
export type SortedO2 = {
  /** Each item's parts, in the items' order; what they do not come to stays in the share. */
  parts: O2Part[][];
  chart: ReadonlyMap<string, ChartAccount>;
  otherTeams: ReadonlySet<string>;
};
/** Rental's Cleaning and Maintenance teams, each with a page of its own. */
export const otherTeamsOf = (list: readonly SubDepartment[]): Set<string> =>
  new Set([cleaningTeam(list)?.id, maintenanceTeam(list)?.id].filter((id): id is string => id != null));

type Place = { code: string; team?: 'cleaning' };
/** A bill's expense, by its kind. Cleaning and the rest are bills of a unit we only manage: an owner pays for the one as
 *  after a stay of their own, and gives back the other, a payment made for them. */
const BILLS: Partial<Record<string, Place>> = {
  electricity: { code: '650-0020' }, water: { code: '650-0010' }, internet: { code: '650-0030' }, sewerage: { code: '650-0130' },
  cleaning: { code: OWNER_CLEANING, team: 'cleaning' }, additional: { code: '650-0120' },
};

/** A repair or a purchase, not a bill: "WATER HEATER", "REPLACE WIFI ROUTER". */
const A_JOB = /\b(?:repair|replac|install|fix|heater|pump|leak|tank|filter|dispenser|proof|router|wiring|motor|tap\b|pipe)/i;
/** The kinds a typed credit or charge names by its words, first match first (each account agreed with chew, 22 Dec 2026):
 *    long term rent      the rent paid to one owner, taken back from another;
 *    penalty             a council's penalty;
 *    cleaning fee        cleaning after an owner's own stay, which is Cleaning's income, on an account of its own ("可以开多
 *                        一个account专门记录这种收入吗？");
 *    utilities           the bill's expense;
 *    management's fees   a building's, paid for owners and claimed back ("两边留 Rental"). */
const WORDS: ReadonlyArray<Place & { words: RegExp; bill?: true }> = [
  { words: /^\s*(?:o2:)?\s*long[ -]?term rent/i, code: RENT_ACCOUNT },
  { words: /\b(?:penalty|compound)\b/i, code: '900-P006' },
  { words: /^\s*(?:o2:)?\s*(?:owner(?:'?s)? stay\s+)?cleaning (?:fee|charge)/i, code: OWNER_CLEANING, team: 'cleaning' },
  { words: /\b(?:indah water|iwk)\b/i, code: '650-0130', bill: true },
  { words: /\b(?:tnb|electricity|electric bill)\b/i, code: '650-0020', bill: true },
  { words: /\b(?:wi-?fi|unifi|internet)\b/i, code: '650-0030', bill: true },
  { words: /\bwater (?:bill|\d|jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)/i, code: '650-0010', bill: true },
  { words: /\b(?:maintenance fee|service charge|sinking fund)/i, code: '650-0120' },
];
export const kindByWords = (text: string | null | undefined): (typeof WORDS)[number] | null =>
  (text ? WORDS.find((k) => k.words.test(text) && !(k.bill && A_JOB.test(text))) ?? null : null);

/** A line of a payment: where it was booked, and its amount. */
export type PaidLine = { code: string | null; department: string | null; subId: string | null; projectId: number | null; amountSen: number };

/** A charge laid over its payment's lines: each as far as its own amount, and anything over them all on the last. */
export function placeCharge<L extends { amountSen: number }>(chargeSen: number, lines: readonly L[]): Array<L & { takenSen: number }> {
  let rest = chargeSen;
  return lines.flatMap((l, i) => {
    const takenSen = i === lines.length - 1 ? rest : Math.min(rest, Math.max(0, l.amountSen));
    rest -= takenSen;
    return takenSen ? [{ ...l, takenSen }] : [];
  });
}

async function byAdjustment(sb: any, table: string, key: string, ids: string[]): Promise<Array<{ of: string; unitId: string; adjustmentId: string }>> {
  const r = await chunkIn(ids, (part, f, t) => sb.from(table).select(`${key}, unit_id, adjustment_id`).in('adjustment_id', part).order('adjustment_id').range(f, t));
  if (r.error) throw new Error(`${table}: ${r.error.message}`);
  return (r.data as Array<Record<string, unknown>>).map((x) => ({ of: String(x[key]), unitId: String(x.unit_id), adjustmentId: String(x.adjustment_id) }));
}

const paidLine = (l: Record<string, any>, amountSen: number): PaidLine => ({
  code: l.account_code ?? null, department: l.department ?? null, subId: l.sub_department_id ?? null, projectId: l.project_id != null ? Number(l.project_id) : null, amountSen,
});

/** The lines of the requests (or claims) named that can be paid back, by request and unit, in order. */
async function unitLines(sb: any, table: string, key: string, ids: string[]): Promise<Map<string, PaidLine[]>> {
  const r = await chunkIn([...new Set(ids)], (part, f, t) => sb.from(table)
    .select(`id, ${key}, unit_id, department, sub_department_id, project_id, account_code, amount_sen, maintenance_issue_id, sort`).in(key, part).order('sort').order('id').range(f, t));
  if (r.error) throw new Error(`${table}: ${r.error.message}`);
  const out = new Map<string, PaidLine[]>();
  for (const l of r.data as Array<Record<string, any>>) {
    if (!l.unit_id || l.maintenance_issue_id) continue;
    const k = `${l[key]}|${l.unit_id}`;
    out.set(k, [...(out.get(k) ?? []), paidLine(l, Number(l.amount_sen))]);
  }
  return out;
}

/** The payment each charge is tied to, by the charge's id. */
async function paymentsOf(sb: any, companyId: number, ids: string[]): Promise<Map<string, PaidLine[]>> {
  if (ids.length === 0) return new Map();
  const [onLines, onRequests, onClaims] = await Promise.all([
    byAdjustment(sb, 'ledger_owner_charges', 'line_id', ids),
    byAdjustment(sb, 'payment_request_recoveries', 'request_id', ids),
    byAdjustment(sb, 'staff_receipt_recoveries', 'receipt_id', ids),
  ]);
  const [entries, requestLines, claimLines] = await Promise.all([
    chunkIn([...new Set(onLines.map((x) => x.of))], (part, f, t) => sb.from('v_gl_entries')
      .select('line_id, account_code, debit_sen, credit_sen, department, sub_department_id, project_id').eq('company_id', companyId).in('line_id', part).order('line_id').range(f, t)),
    unitLines(sb, 'payment_request_lines', 'request_id', onRequests.map((x) => x.of)),
    unitLines(sb, 'staff_receipt_lines', 'receipt_id', onClaims.map((x) => x.of)),
  ]);
  if (entries.error) throw new Error(`ledger lines: ${entries.error.message}`);
  const lineOf = new Map((entries.data as Array<Record<string, any>>).map((l): [string, PaidLine] => [String(l.line_id), paidLine(l, Number(l.debit_sen ?? 0) - Number(l.credit_sen ?? 0))]));
  const out = new Map<string, PaidLine[]>();
  for (const x of onLines) { const l = lineOf.get(x.of); if (l) out.set(x.adjustmentId, [l]); }
  for (const x of onRequests) out.set(x.adjustmentId, requestLines.get(`${x.of}|${x.unitId}`) ?? []);
  for (const x of onClaims) out.set(x.adjustmentId, claimLines.get(`${x.of}|${x.unitId}`) ?? []);
  return out;
}

/** The chart: each account's name and type, and whether an entry may name it (in use, and no heading). */
async function readChart(sb: any, companyId: number): Promise<Map<string, ChartAccount>> {
  const { data, error } = await paginateAll((from, to) => sb.from('accounts').select('account_code, account_name, account_type, parent_code, is_active').eq('company_id', companyId).order('account_code').range(from, to));
  if (error) throw new Error(`chart of accounts: ${error.message}`);
  const rows = (data ?? []) as Array<{ account_code: string; account_name: string; account_type: string; parent_code?: string | null; is_active?: boolean | null }>;
  const headings = new Set(rows.map((a) => a.parent_code).filter(Boolean));
  return new Map(rows.map((a) => [a.account_code, { name: a.account_name, type: a.account_type, open: a.is_active !== false && !headings.has(a.account_code) }]));
}

/** Where each of an owner's credits and charges goes. Reads nothing when none of them can be placed. Throws on a failed
 *  read: a charge is never left in the share because its payment could not be read. */
export async function sortO2(sb: any, companyId: number, items: readonly O2Item[]): Promise<SortedO2> {
  const tied = items.filter((x) => x.amount < 0 && !x.late && !x.carried && !x.bill && x.id != null).map((x) => x.id!);
  if (tied.length === 0 && !items.some((x) => x.carried || x.tenantPays || (!x.late && (x.bill || kindByWords(x.text))))) {
    return { parts: items.map(() => []), chart: new Map(), otherTeams: new Set() };
  }
  const [payments, teams, chart] = await Promise.all([paymentsOf(sb, companyId, tied), loadSubDepartments(sb, companyId), readChart(sb, companyId)]);
  if (!teams.ok) throw new Error(`departments: ${teams.error}`);
  const cleaning = cleaningTeam(teams.list)?.id ?? null;

  const partsOf = (x: O2Item): O2Part[] => {
    if (x.amount === 0) return [];
    const whole = ({ code, team }: Place): O2Part[] => [{ code, department: 'rental', subId: team ? cleaning : null, projectId: null, amount: x.amount }];
    const unnamed = x.tenantPays ? whole({ code: FEE_ACCOUNT }) : [];
    if (x.carried) return whole({ code: OWED_BY_OWNERS });
    if (x.late) return unnamed;
    const bill = x.bill ? BILLS[x.bill] : undefined;
    if (bill) return whole(bill);
    const payment = x.id != null ? payments.get(x.id) : undefined;
    /* A payment waiting on a utility's accrual is that bill's expense. */
    if (payment?.length) return placeCharge(-x.amount, payment).flatMap((l) => (l.code ? [{ code: ACCRUAL_EXPENSE[l.code] ?? l.code, department: isDepartment(l.department) ? l.department : 'supply', subId: l.subId, projectId: l.projectId, amount: -l.takenSen }] : []));
    const kind = kindByWords(x.text);
    if (!kind) return unnamed;
    return whole(x.amount > 0 && x.tenantPays?.some((b) => BILLS[b]?.code === kind.code) ? { code: FOR_OWNERS } : kind);
  };
  return { parts: items.map(partsOf), chart, otherTeams: otherTeamsOf(teams.list) };
}

/** Is this credit booked the day it is entered, as a cost the owner paid for us (owner-bills.ts)? One that gives back a
 *  rent or a fee of ours is not a cost, and waits for the month's invoice. */
export const bookedAtEntry = (part: O2Part, chart: SortedO2['chart']): boolean =>
  part.amount > 0 && part.code !== RENT_ACCOUNT && part.code !== SHARE_ACCOUNT && chart.get(part.code)?.type === 'EXPENSE' && chart.get(part.code)?.open === true;
