// ----------------------------------------------------------------------------
// Receipts and payments: the money that came in, less the money that went out (owner, 28 Dec 2026), in the Profit and loss
// page's format.
//
//   GET /accounting/reports/money-in-out?from=YYYY-MM-DD&to=YYYY-MM-DD
//   GET /accounting/reports/money-in-out/entries?from=&to=&view=overall&row=<a row's id>   what one figure is made of
//
// Money is what the bank and cash accounts hold: every account the chart marks as money, petty cash included. An entry
// moves it by the net of its lines on those accounts:
//   · nothing    — a move between the company's own accounts, which is neither a receipt nor a payment;
//   · money in   — a receipt: its other lines are on the receipts side, each for its credit less its debit;
//   · money out  — a payment: its other lines are on the payments side, each for its debit less its credit.
// An entry balances, so its other lines add up to exactly what moved: nothing is spread or rounded, and opening balance +
// receipts − payments is the closing balance the General ledger has.
//
// A receipt recorded twice and taken back once is one receipt, not two and a payment: neither side of a reversal is here,
// as nowhere in the books (acc/reversal-pairs.ts), nor of a correction posted as REV-<the document it took back>.
//
// A voucher that pays a supplier's bill has its line on the creditors, which says nothing about what was bought. It is
// read through the bills it settled: the accounts, department and team of the bills' own lines, as the Profit and loss
// has them. AutoCount's payments (until November 2026) do not say which bill they paid, so they stay on the creditors, as
// does a payment of a bill older than the ledger.
//
// Rows are grouped by what the other account is; income and costs keep the Profit and loss's own headings. Loans and
// related parties are a group of their own on both sides, so the page can also say the net without them. Two accounts hold
// a unit's rent by its contract (scm/shared/unit-money.ts), and neither is on the Profit and loss: what is kept for the
// owner of a unit we only manage is a group of its own, coming in and going out; rent that waits for the month's entry to
// make it income is rent received, and prints beside the rest of it.
//
// A row opens to the names its money goes by (owner, 28 Dec 2026: more detail, and rows that open): on a customers' or a
// suppliers' account whose it is, and under each the units or projects it was for (AutoCount pays every owner's share under
// one creditor, so only the unit tells them apart); on any other account the unit or project, and where the line has
// neither, whom it came from or went to. Money with none of these goes by the words on it, or by its document's number. A
// name opens to its entries, each with the bank or cash account it moved.
// ----------------------------------------------------------------------------
import { periodProblem } from '../acc/cleaning-charge';
import { addMonths, monthsBetween } from '../acc/dashboard';
import { resolveJournalRefs } from '../acc/journal-refs';
import { REPORT_BLOCKS, layOutBlock, type LaidLine, type LaidNode, type Layout, type LayoutItem } from '../acc/report-layout';
import { countsInTheBooks } from '../acc/reversal-pairs';
import { DEFAULT_DEPARTMENT, resolveRoles, usersTags } from '../acc/rules';
import { defaultSectionFor } from '../scm/lib/account-sections';
import { requireActiveCompanyId } from '../scm/lib/companyScope';
import { mapBounded } from '../scm/lib/concurrency';
import { canReadBooks } from '../scm/lib/houzs-perms';
import { chunkIn, paginateAll } from '../scm/lib/paginate-all';
import { tagLabels } from '../scm/routes/accounting-ledger';
import { allowedIds, resolveLayout } from '../scm/routes/accounting-report-layouts';
import { readWindows } from '../scm/routes/accounting-reports';
import { FOR_OWNERS, RENT, RENT_AHEAD } from '../scm/shared/unit-money';
import { ownUseOf } from './own-use';
import { cleaningTeam, loadSubDepartments, maintenanceTeam } from './sub-departments';

/* eslint-disable @typescript-eslint/no-explicit-any -- Hono context and PostgREST client, untyped throughout the acc layer */
type Ctx = any;
type Db = any;

export type Side = 'in' | 'out';
/** The parts of the company, as the Profit and loss pages have them. */
export const PARTS = ['rental', 'cleaning', 'maintenance', 'renovation', 'company'] as const;
export type Part = (typeof PARTS)[number];

/* ── What an account is ────────────────────────────────────────────────── */

type Kind = 'customers' | 'tradingIncome' | 'costOfSales' | 'otherIncome' | 'expenses' | 'taxation'
  | 'accruals' | 'utilities' | 'suppliers' | 'owners' | 'deposits' | 'assets' | 'loans' | 'other';

/** The balance sheet's accounts by their code in the accountant's chart; the longest start that fits decides. */
const KIND_BY_CODE: Record<string, Kind> = {
  '30': 'customers', '326-': 'customers', '327-': 'customers', '408-': 'customers', '48': 'customers',
  '33': 'deposits', '34': 'deposits', '35': 'deposits', '44': 'deposits', '47': 'deposits',
  '400-': 'suppliers', '405-': 'suppliers', '410-': 'accruals', '420-': 'utilities',
  '20': 'assets', '320-': 'assets', '43': 'taxation', '49': 'taxation',
  [FOR_OWNERS]: 'owners', [RENT_AHEAD]: 'tradingIncome',
  /* Money lent and borrowed: capital, related companies, directors, the people the company owes, banks, hire purchase. */
  '1': 'loans', '305-H001': 'loans', '36': 'loans', '405-0001': 'loans', '405-0002': 'loans', '420-1': 'loans', '45': 'loans', '46': 'loans', '495-': 'loans',
};
const CODE_STARTS = Object.keys(KIND_BY_CODE).sort((a, b) => b.length - a.length);

/** What an account is: income and costs by their section, as the Profit and loss files them; the rest by their code. */
export function kindOf(code: string, section: string): Kind {
  const block = REPORT_BLOCKS.pnl.find((b) => b.sections.includes(section));
  if (block) return block.key as Kind;
  const start = CODE_STARTS.find((s) => code.startsWith(s));
  return start ? KIND_BY_CODE[start]! : 'other';
}

/** The groups of rows, in the order they print. `pnl`: the Profit and loss block whose headings its rows keep. */
const GROUPS: ReadonlyArray<{ id: string; side: Side; label: string; pnl?: string }> = [
  { id: 'in:customers', side: 'in', label: 'Customers' },
  { id: 'in:tradingIncome', side: 'in', label: 'Trading income', pnl: 'tradingIncome' },
  { id: 'in:otherIncome', side: 'in', label: 'Other income', pnl: 'otherIncome' },
  { id: 'in:owners', side: 'in', label: 'Rent collected for owners' },
  { id: 'in:deposits', side: 'in', label: 'Deposits and advances' },
  { id: 'in:costs', side: 'in', label: 'Costs paid back' },
  { id: 'in:fees', side: 'in', label: 'Taken off before the money came in' },
  { id: 'in:assets', side: 'in', label: 'Assets sold' },
  { id: 'in:other', side: 'in', label: 'Other' },
  { id: 'in:loans', side: 'in', label: 'Loans and related parties' },
  { id: 'out:costOfSales', side: 'out', label: 'Cost of sales', pnl: 'costOfSales' },
  { id: 'out:expenses', side: 'out', label: 'Expenses', pnl: 'expenses' },
  { id: 'out:accruals', side: 'out', label: 'Salaries and other accruals' },
  { id: 'out:utilities', side: 'out', label: "Units' utilities" },
  { id: 'out:suppliers', side: 'out', label: 'Suppliers, not split by cost' },
  { id: 'out:income', side: 'out', label: 'Income paid back or passed on' },
  { id: 'out:owners', side: 'out', label: 'Rent passed on to owners' },
  { id: 'out:customers', side: 'out', label: 'Paid back to customers' },
  { id: 'out:deposits', side: 'out', label: 'Deposits and advances' },
  { id: 'out:assets', side: 'out', label: 'Assets bought' },
  { id: 'out:taxation', side: 'out', label: 'Taxation' },
  { id: 'out:other', side: 'out', label: 'Other' },
  { id: 'out:loans', side: 'out', label: 'Loans and related parties' },
];
export const LOAN_GROUPS: Record<Side, string> = { in: 'in:loans', out: 'out:loans' };

const COSTS: readonly Kind[] = ['costOfSales', 'expenses', 'taxation', 'accruals', 'utilities', 'suppliers'];
/** The group an amount is in. On a receipt, a cost is money paid back, or what was taken off before the rest came in. */
export function groupOf(side: Side, kind: Kind, sen: number): string {
  if (side === 'in' && COSTS.includes(kind)) return sen < 0 ? 'in:fees' : 'in:costs';
  if (side === 'out' && (kind === 'tradingIncome' || kind === 'otherIncome')) return 'out:income';
  return `${side}:${kind}`;
}

/* ── Reading the ledger ────────────────────────────────────────────────── */

type GlLine = {
  je_no: string; entry_date: string; source_type: string | null; source_doc_no: string | null;
  account_code: string; debit_sen: number | string | null; credit_sen: number | string | null;
  department: string | null; sub_department_id: string | null; unit_id: string | null; project_id: number | string | null;
  party_name: string | null; notes: string | null;
  posted: boolean | null; reversed: boolean | null; reversed_by_je: string | null;
};
const GL_COLS = 'je_no, entry_date, source_type, source_doc_no, account_code, debit_sen, credit_sen, department, sub_department_id, unit_id, project_id, party_name, notes, posted, reversed, reversed_by_je';
const netSen = (l: Pick<GlLine, 'debit_sen' | 'credit_sen'>): number => Number(l.debit_sen ?? 0) - Number(l.credit_sen ?? 0);
const sumOf = (list: ReadonlyArray<{ sen: number }>): number => list.reduce((s, x) => s + x.sen, 0);

/** An account as the chart has it; `money`: a bank or cash account. */
type Account = { name: string; section: string; money: boolean };
/** What a line says of its amount beside the account: the department and the team, the unit or project, the words. */
type Tags = Pick<GlLine, 'department' | 'sub_department_id' | 'unit_id' | 'project_id' | 'notes'>;
/** What a bill was for; `code` null: a bill whose lines are not here, which stays on the creditor. */
type BillLine = { sen: number } & ({ code: string; tags: Tags } | { code: null });

const need = <T>(what: string, r: { data: T | null; error: { message: string } | null }): T => {
  if (r.error || r.data === null) throw new Error(`${what}: ${r.error?.message ?? 'no answer'}`);
  return r.data;
};

/** What was paid of a bill, over its lines in proportion, in whole sen: the largest takes what rounding leaves, so the
    parts add up to what was paid. A bill paid in full is its own lines. */
export function shareOver<T extends { sen: number }>(paidSen: number, lines: readonly T[]): T[] {
  const total = sumOf(lines);
  if (total <= 0) return [];
  if (paidSen === total) return [...lines];
  const parts = lines.map((l) => ({ ...l, sen: Math.floor((paidSen * l.sen) / total) }));
  const largest = lines.reduce((best, l, i) => (l.sen > lines[best]!.sen ? i : best), 0);
  parts[largest]!.sen += paidSen - sumOf(parts);
  return parts.filter((p) => p.sen !== 0);
}

/** What each voucher's bills were for, by the voucher's number: a supplier bill's own lines, a purchase invoice's lines in
    the ledger. A payment made ahead is here once its bill came and was matched to it. */
async function billsPaidBy(sb: Db, companyId: number, vouchers: readonly string[]): Promise<Map<string, BillLine[]>> {
  const out = new Map<string, BillLine[]>();
  const pvs = need('vouchers', await chunkIn<{ id: string; pv_number: string }>(vouchers, (batch, f, t) =>
    sb.from('payment_vouchers').select('id, pv_number').eq('company_id', companyId).in('pv_number', batch).order('id').range(f, t)));
  const numberOf = new Map(pvs.map((p) => [String(p.id), String(p.pv_number)]));
  type Paid = { id: string; pv_id: string; pi_id: string | null; ap_invoice_id: string | null; amount_sen: number; applied_sen: number | null };
  const paid = need('bills paid', await chunkIn<Paid>([...numberOf.keys()], (batch, f, t) =>
    sb.from('pv_allocations').select('id, pv_id, pi_id, ap_invoice_id, amount_sen, applied_sen').eq('company_id', companyId).in('pv_id', batch).order('id').range(f, t)));

  const lines = new Map<string, BillLine[]>();
  const add = (bill: string, l: BillLine) => { lines.set(bill, [...(lines.get(bill) ?? []), l]); };
  const billIds = [...new Set(paid.flatMap((a) => (a.ap_invoice_id ? [String(a.ap_invoice_id)] : [])))];
  const piIds = [...new Set(paid.flatMap((a) => (a.pi_id ? [String(a.pi_id)] : [])))];
  type Line = Omit<Tags, 'notes'> & { id: string; invoice_id: string; debit_account_code: string; amount_sen: number; description: string | null };
  const billLines = need('bill lines', await chunkIn<Line>(billIds, (batch, f, t) =>
    sb.from('ap_invoice_lines').select('id, invoice_id, debit_account_code, amount_sen, department, sub_department_id, unit_id, project_id, description').eq('company_id', companyId).in('invoice_id', batch).order('id').range(f, t)));
  /* What a unit a renovation team uses costs is that team's, as the bill's own entry has it. */
  const own = await ownUseOf(sb, companyId, billLines.map((l) => l.unit_id));
  for (const l of billLines) {
    const team = usersTags({ department: l.department, unitId: l.unit_id, subDepartmentId: l.sub_department_id }, own);
    add(String(l.invoice_id), { code: String(l.debit_account_code), sen: Number(l.amount_sen), tags: { ...l, ...(team ? { department: team.department, sub_department_id: team.subDepartmentId } : {}), notes: l.description } });
  }
  const pis = need('purchase invoices', await chunkIn<{ id: string; invoice_number: string; autocount_pi_no: string | null }>(piIds, (batch, f, t) =>
    sb.from('purchase_invoices').select('id, invoice_number, autocount_pi_no').eq('company_id', companyId).in('id', batch).order('id').range(f, t)));
  /* One brought in from AutoCount is in the ledger under its number there. */
  const piOf = new Map(pis.map((p) => [String(p.autocount_pi_no ?? p.invoice_number), String(p.id)]));
  const piLines = need('purchase invoice lines', await chunkIn<GlLine>([...piOf.keys()], (batch, f, t) =>
    sb.from('v_gl_entries').select(GL_COLS).eq('company_id', companyId).in('source_type', ['PI', 'ACJ']).in('source_doc_no', batch).order('line_id').range(f, t)));
  for (const l of piLines) {
    if (!countsInTheBooks(l) || kindOf(l.account_code, '') === 'suppliers') continue;
    add(piOf.get(String(l.source_doc_no))!, { code: l.account_code, sen: netSen(l), tags: l });
  }
  for (const a of paid) {
    const pv = numberOf.get(String(a.pv_id))!;
    const sen = Number(a.applied_sen ?? 0) > 0 ? Number(a.applied_sen) : Number(a.amount_sen);
    const own = shareOver(sen, lines.get(String(a.ap_invoice_id ?? a.pi_id)) ?? []);
    out.set(pv, [...(out.get(pv) ?? []), ...(own.length > 0 ? own : [{ code: null, sen } as const])]);
  }
  return out;
}

/* ── What an entry did ─────────────────────────────────────────────────── */

/** One amount of a receipt or a payment: how much, on which row, whose. `sen` is positive on its own side; `who` is whom it
    came from or went to, `place` the unit or project it was for, `bank` the bank or cash account it moved, `names` what it
    goes by under its row, one under the other. */
type Amount = {
  side: Side; group: string; key: string; code: string | null; account: string; sen: number; part: Part;
  line: GlLine; who: string | null; place: string | null; note: string | null; bank: string; names: string[];
};
type Moved = { outsideSen: number; betweenSen: number };
type Books = {
  accounts: Map<string, Account>; layout: Layout; parts: Part[];
  amounts: Amount[];
  /** The building each unit and project is in, by its name. */
  buildings: Record<string, string>;
  /** Each money account's balance the day before the period, and what each entry in it did to the account. */
  opening: Map<string, number>; moves: Array<{ code: string; month: string } & Moved>;
  cardSen: number;
};

/** What an entry did to each money account: what came into the company or left it there, and what only moved between its
    own accounts. The outside money is on the accounts that moved the entry's way, the largest first. Pure. */
export function movesOf(nets: ReadonlyMap<string, number>): Map<string, Moved> {
  const net = [...nets.values()].reduce((s, n) => s + n, 0);
  let left = Math.abs(net);
  const out = new Map<string, Moved>();
  for (const [code, sen] of [...nets].sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]) || a[0].localeCompare(b[0]))) {
    const take = Math.sign(sen) === Math.sign(net) ? Math.min(left, Math.abs(sen)) : 0;
    left -= take;
    const outsideSen = take === 0 ? 0 : Math.sign(net) * take;
    out.set(code, { outsideSen, betweenSen: sen - outsideSen });
  }
  return out;
}

/** The entries without the corrections posted as REV-<a document> and never linked to it as a reversal: on the document's
    own day, undoing it account by account, so leaving both out changes no balance on any day. Pure. */
export function withoutUndone<T extends Pick<GlLine, 'account_code' | 'entry_date' | 'source_doc_no' | 'debit_sen' | 'credit_sen'>>(entries: ReadonlyMap<string, T[]>): Map<string, T[]> {
  const left = new Map(entries);
  const byDocument = new Map([...entries].map(([je, lines]) => [`${lines[0]!.source_doc_no} ${lines[0]!.entry_date}`, je]));
  for (const [document, je] of byDocument) {
    const undone = document.startsWith('REV-') ? byDocument.get(document.slice(4)) : undefined;
    if (!undone) continue;
    const nets = new Map<string, number>();
    for (const l of [...entries.get(je)!, ...entries.get(undone)!]) nets.set(l.account_code, (nets.get(l.account_code) ?? 0) + netSen(l));
    if ([...nets.values()].every((n) => n === 0)) { left.delete(je); left.delete(undone); }
  }
  return left;
}

const AHEAD = { key: 'ahead', name: 'Paid ahead, no bill yet' };

/** Whom an entry's money came from or went to, as its bank line has it: the party, or on AutoCount's the words. */
const payeeOf = (lines: readonly GlLine[], isMoney: (l: GlLine) => boolean): string | null =>
  lines.filter(isMoney).map((l) => l.party_name || (l.source_type === 'ACJ' ? l.notes : null)).find((name) => !!name) ?? null;
/** A person without the identity card or passport number a voucher may have after the name. */
const nameOnly = (name: string | null): string | null => name?.replace(/\s*\((?:\d{6}-\d{2}-\d{4}|[A-Z]{1,2}\d{7,8})\)/gi, '').trim() || null;
/** One name for a company or a person typed with other capitals, dots or spaces. */
const oneName = (name: string): string => name.toUpperCase().replace(/[.\s]+/g, ' ').trim();
const NO_PLACE = 'No unit or project';

async function readBooks(sb: Db, companyId: number, layoutIds: number[], from: string, to: string): Promise<Books> {
  const [chart, teams, layout, roles] = await Promise.all([
    paginateAll<{ account_code: string; account_name: string | null; account_type: string; section: string | null; acc_money: boolean | null }>((f, t) =>
      sb.from('accounts').select('account_code, account_name, account_type, section, acc_money').eq('company_id', companyId).order('account_code').range(f, t)),
    loadSubDepartments(sb, companyId), resolveLayout(sb, layoutIds, 'pnl'), resolveRoles(sb, companyId),
  ]);
  if (!teams.ok) throw new Error(`departments: ${teams.error}`);
  if (!layout.ok) throw new Error(layout.reason);
  const accounts = new Map(need('accounts', chart).map((a): [string, Account] => [a.account_code, {
    name: a.account_name ?? a.account_code, section: a.section ?? defaultSectionFor(a.account_type, a.account_code), money: a.acc_money === true,
  }]));
  const isMoney = (l: GlLine): boolean => accounts.get(l.account_code)?.money === true;
  const card = new Set([roles.TRANSIT_EDC, roles.TRANSIT_ONLINE]);
  const watched = [...[...accounts].filter(([, a]) => a.money).map(([code]) => code), ...card];

  const [before, reads] = await Promise.all([
    paginateAll<GlLine>((f, t) => sb.from('v_gl_entries').select(GL_COLS).eq('company_id', companyId).in('account_code', watched).lt('entry_date', from).order('line_id').range(f, t)),
    mapBounded(readWindows(from, to), 4, (w) => paginateAll<GlLine>((f, t) =>
      sb.from('v_gl_entries').select(GL_COLS).eq('company_id', companyId).gte('entry_date', w.from).lte('entry_date', w.to).order('line_id').range(f, t))),
  ]);
  const opening = new Map<string, number>();
  let cardSen = 0;
  for (const l of need('balances before the period', before).filter(countsInTheBooks)) {
    if (isMoney(l)) opening.set(l.account_code, (opening.get(l.account_code) ?? 0) + netSen(l));
    else cardSen += netSen(l);
  }
  const posted = new Map<string, GlLine[]>();
  for (const l of reads.flatMap((r) => need('ledger', r)).filter(countsInTheBooks)) {
    if (card.has(l.account_code) && !isMoney(l)) cardSen += netSen(l);
    const own = posted.get(l.je_no);
    if (own) own.push(l); else posted.set(l.je_no, [l]);
  }
  const entries = withoutUndone(posted);

  const kind = (code: string): Kind => kindOf(code, accounts.get(code)?.section ?? '');
  const onCreditors = (l: GlLine): boolean => !isMoney(l) && kind(l.account_code) === 'suppliers';
  const settles = (lines: GlLine[]): boolean => lines[0]!.source_type === 'PV' && lines.some(isMoney) && lines.some(onCreditors);
  const bills = await billsPaidBy(sb, companyId, [...entries.values()].filter(settles).map((lines) => String(lines[0]!.source_doc_no)));

  const cleaning = cleaningTeam(teams.list)?.id;
  const maintenance = maintenanceTeam(teams.list)?.id;
  const partOf = (t: Tags): Part => {
    if (t.department === 'shared') return 'company';
    if (t.department !== 'rental') return 'renovation';
    return t.sub_department_id && t.sub_department_id === cleaning ? 'cleaning' : t.sub_department_id && t.sub_department_id === maintenance ? 'maintenance' : 'rental';
  };
  const labels = await tagLabels(sb, companyId, [...[...entries.values()].flat(), ...[...bills.values()].flat().flatMap((b) => (b.code === null ? [] : [b.tags]))]);
  if (!labels.ok) throw new Error(labels.reason);
  /* AutoCount's lines often say no more than which bank account was on the other side. */
  const banks = new Set([...accounts.values()].flatMap((a) => (a.money ? [a.name] : [])));
  const wordsOf = (t: Tags): string | null => (t.notes && banks.has(t.notes) ? null : t.notes);
  const placeOf = (t: Tags): string | null => labels.value.unit.get(String(t.unit_id)) ?? labels.value.project.get(String(t.project_id)) ?? null;

  const amounts: Amount[] = [];
  const moves: Books['moves'] = [];
  for (const lines of entries.values()) {
    const nets = new Map<string, number>();
    for (const l of lines.filter(isMoney)) nets.set(l.account_code, (nets.get(l.account_code) ?? 0) + netSen(l));
    if (nets.size === 0) continue;
    const month = lines[0]!.entry_date.slice(0, 7);
    const moved = movesOf(nets);
    for (const [code, m] of moved) moves.push({ code, month, ...m });
    const net = [...nets.values()].reduce((s, n) => s + n, 0);
    if (net === 0) continue;
    const bank = accounts.get([...moved].find(([, m]) => m.outsideSen !== 0)![0])!.name;
    const side: Side = net > 0 ? 'in' : 'out';
    const way = side === 'in' ? -1 : 1;
    const payee = payeeOf(lines, isMoney);
    /* `debitSen`: what the account was debited, less what it was credited. No code: paid to a supplier before its bill. */
    const add = (line: GlLine, code: string | null, debitSen: number, tags: Tags): void => {
      if (debitSen === 0) return;
      const sen = way * debitSen;
      const is = code === null ? 'suppliers' : kind(code);
      const who = nameOnly(line.party_name || payee);
      const place = placeOf(tags);
      /* A unit let under two listings is one name (owner, 28 Dec 2026); `place` still says which of the two. */
      const unit = place && (labels.value.mainOf.get(place) ?? place);
      const note = wordsOf(tags);
      const names = who && (is === 'customers' || is === 'suppliers') ? [oneName(who), unit ?? NO_PLACE] : [unit ?? (who ? oneName(who) : note || line.source_doc_no || line.je_no)];
      amounts.push({
        side, group: groupOf(side, is, sen), key: code ?? AHEAD.key, code, account: code === null ? AHEAD.name : accounts.get(code)?.name ?? code, sen, part: partOf(tags),
        line, who, place, note, bank, names,
      });
    };
    const bySupplier = settles(lines);
    for (const l of lines) if (!isMoney(l) && !(bySupplier && onCreditors(l))) add(l, l.account_code, netSen(l), l);
    if (!bySupplier) continue;
    /* The voucher's line for what no bill's lines say is in the default department (rules.ts settlementDepartments). */
    const creditors = lines.filter(onCreditors);
    const plain = creditors.find((l) => l.department === DEFAULT_DEPARTMENT) ?? creditors[0]!;
    const read = bills.get(String(plain.source_doc_no)) ?? [];
    for (const b of read) add(plain, b.code ?? plain.account_code, b.sen, b.code === null ? plain : b.tags);
    add(plain, null, creditors.reduce((s, l) => s + netSen(l), 0) - sumOf(read), plain);
  }
  const parts = PARTS.filter((p) => (p !== 'cleaning' || cleaning) && (p !== 'maintenance' || maintenance));
  return { accounts, layout: layout.layout, parts, amounts, buildings: Object.fromEntries(labels.value.building), opening, moves, cardSen };
}

/* ── The report ────────────────────────────────────────────────────────── */

/** A row as the page prints it: `depth` 1 is a group, its parent the heading it is under. A category's figure is its rows'. */
export type MoneyRow = { id: string; parent: string | null; depth: number; kind: 'category' | 'row' | 'unassigned'; label: string };
/** What came to a row in a month (YYYY-MM) under one name, or under one name and what is under that; in sen, positive on the
    row's own side. */
export type MoneyFigure = { part: Part; month: string; row: string; names: string[]; sen: number };
/** What a bank or cash account held, and what came in, went out and moved between the company's own, in each month. */
export type MoneyAccount = { code: string; name: string; months: Record<string, { openingSen: number; inSen: number; outSen: number; betweenSen: number; closingSen: number }> };
export type MoneyInOut = {
  from: string; to: string;
  /** Every month of the period (YYYY-MM), oldest first. */
  months: string[];
  /** The departments there are: a team only when the ledger has it. */
  parts: Part[];
  receipts: MoneyRow[]; payments: MoneyRow[];
  figures: MoneyFigure[];
  /** The building each unit and project there may be among the names is in, by its name. */
  buildings: Record<string, string>;
  loans: Record<Side, string>;
  /** Every bank and cash account that held or moved anything in the period. */
  accounts: MoneyAccount[];
  /** Card and online payments customers made that the bank had not received at the end of the period. */
  cardSen: number;
};

const rowId = (group: string, key: string): string => `${group}/${key}`;

/** Rent that waits for its month has no place on the Profit and loss: here it is beside the rent. */
const besideRent = (items: LayoutItem[]): LayoutItem[] => items.flatMap((it): LayoutItem[] => (
  it.kind === 'category' ? [{ ...it, children: besideRent(it.children) }] : it.kind === 'account' && it.code === RENT ? [it, { kind: 'account', code: RENT_AHEAD }] : [it]));
/** A Profit and loss block's headings without the layer that only names the chart's section. */
const headings = (items: LayoutItem[]): LayoutItem[] => besideRent(items.flatMap((it) => (it.kind === 'category' && it.id.startsWith('sec:') ? it.children : [it])));

/** The rows that have a figure, under their groups and headings, in print order. */
function rowsOf(books: Books, companyId: number, side: Side): MoneyRow[] {
  const out: MoneyRow[] = [];
  for (const g of GROUPS.filter((x) => x.side === side)) {
    const at = new Map<string, LaidLine>();
    for (const a of books.amounts) {
      if (a.group !== g.id || at.has(a.key)) continue;
      at.set(a.key, { code: a.key, name: a.account, amountSen: 0, ...(a.code ? {} : { label: a.account }) });
    }
    if (at.size === 0) continue;
    const lines = [...at.values()].sort((a, b) => Number(a.label !== undefined) - Number(b.label !== undefined) || a.code.localeCompare(b.code));
    const flat = lines.map((l): LayoutItem => ({ kind: 'account', code: l.code }));
    out.push({ id: g.id, parent: null, depth: 1, kind: 'category', label: g.label });
    const walk = (nodes: LaidNode[], parent: string, depth: number): void => {
      for (const n of nodes) {
        const id = rowId(g.id, n.kind === 'account' ? n.key! : n.id);
        out.push({ id, parent, depth, kind: n.kind === 'account' ? 'row' : n.kind === 'unassigned' ? 'unassigned' : 'category', label: n.label });
        walk(n.children, id, depth + 1);
      }
    };
    walk(layOutBlock(g.pnl ? headings(books.layout.blocks[g.pnl] ?? []) : flat, lines, companyId, null), g.id, 2);
  }
  return out;
}

export async function moneyInOut(sb: Db, companyId: number, layoutIds: number[], from: string, to: string): Promise<MoneyInOut> {
  const books = await readBooks(sb, companyId, layoutIds, from, to);
  const figures = new Map<string, MoneyFigure>();
  for (const a of books.amounts) {
    const at = { part: a.part, month: a.line.entry_date.slice(0, 7), row: rowId(a.group, a.key), names: a.names };
    const id = JSON.stringify(at);
    figures.set(id, { ...at, sen: (figures.get(id)?.sen ?? 0) + a.sen });
  }
  const months = Array.from({ length: monthsBetween(from.slice(0, 7), to.slice(0, 7)) }, (_, i) => addMonths(from.slice(0, 7), i));
  const accounts = [...books.accounts].filter(([, a]) => a.money).map(([code, { name }]): MoneyAccount => {
    let held = books.opening.get(code) ?? 0;
    return { code, name, months: Object.fromEntries(months.map((month) => {
      const own = books.moves.filter((m) => m.code === code && m.month === month);
      const openingSen = held;
      const inSen = own.reduce((s, m) => s + Math.max(m.outsideSen, 0), 0);
      const outSen = own.reduce((s, m) => s + Math.max(-m.outsideSen, 0), 0);
      const betweenSen = own.reduce((s, m) => s + m.betweenSen, 0);
      held += inSen - outSen + betweenSen;
      return [month, { openingSen, inSen, outSen, betweenSen, closingSen: held }];
    })) };
  }).filter((a) => Object.values(a.months).some((m) => Object.values(m).some((sen) => sen !== 0)));
  return {
    from, to, months, parts: books.parts, receipts: rowsOf(books, companyId, 'in'), payments: rowsOf(books, companyId, 'out'),
    figures: [...figures.values()], buildings: books.buildings, loans: LOAN_GROUPS, accounts, cardSen: books.cardSen,
  };
}

/** One line of an account's figure. `reference`: its document as people know it (acc/journal-refs.ts), as the bank page has
    it; `names`: what it goes by under its row; `who`: whom it came from or went to, unless its names say so; `place`: the unit
    or project it was for; `bank`: the bank or cash account it moved. */
export type MoneyEntry = {
  jeNo: string; entryDate: string; sourceType: string | null; sourceDocNo: string | null; reference: string | null;
  names: string[]; who: string | null; place: string | null; note: string | null; bank: string; amountSen: number;
};

/** What an account's figure is made of, oldest first. */
export async function moneyEntries(sb: Db, companyId: number, layoutIds: number[], from: string, to: string, part: Part | null, row: string): Promise<MoneyEntry[]> {
  const books = await readBooks(sb, companyId, layoutIds, from, to);
  const own = books.amounts.filter((a) => rowId(a.group, a.key) === row && (part === null || a.part === part));
  const named = await resolveJournalRefs(sb, companyId, own.map(({ line }) => ({ jeNo: line.je_no, sourceType: line.source_type, sourceDocNo: line.source_doc_no })));
  if (!named.ok) throw new Error(named.reason);
  return own
    .map(({ line, names, who, place, note, bank, sen }): MoneyEntry => {
      const ref = named.refs.get(line.je_no);
      const whom = who ?? ref?.who ?? null;
      return {
        jeNo: line.je_no, entryDate: line.entry_date.slice(0, 10), sourceType: line.source_type, sourceDocNo: line.source_doc_no,
        reference: ref?.reference ?? null, names, who: whom && names.includes(oneName(whom)) ? null : whom, place, note, bank, amountSen: sen,
      };
    })
    .sort((a, b) => a.entryDate.localeCompare(b.entryDate) || a.jeNo.localeCompare(b.jeNo));
}

type Asked = { sb: Db; companyId: number; layoutIds: number[]; from: string; to: string };
/** The statements' key, a company and a period of whole days, or the refusal. */
function asked(c: Ctx): Asked | Response {
  if (!canReadBooks(c)) return c.json({ error: "You don't have permission to read the financial statements." }, 403);
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  const from = String(c.req.query('from') ?? '');
  const to = String(c.req.query('to') ?? '');
  const problem = periodProblem(from, to);
  if (problem) return c.json({ error: 'bad_period', message: problem }, 400);
  return { sb: c.get('supabase'), companyId: co.companyId, layoutIds: allowedIds(c), from, to };
}
const failed = (c: Ctx, e: unknown): Response => c.json({ error: 'load_failed', message: `Receipts and payments could not be read: ${(e as Error).message}` }, 500);

export const moneyInOutHandler = async (c: Ctx): Promise<Response> => {
  const q = asked(c);
  if (q instanceof Response) return q;
  try { return c.json(await moneyInOut(q.sb, q.companyId, q.layoutIds, q.from, q.to)); } catch (e) { return failed(c, e); }
};

export const moneyEntriesHandler = async (c: Ctx): Promise<Response> => {
  const q = asked(c);
  if (q instanceof Response) return q;
  const view = String(c.req.query('view') ?? 'overall');
  const part = PARTS.find((p) => p === view) ?? null;
  const row = String(c.req.query('row') ?? '');
  if ((part === null && view !== 'overall') || !row) return c.json({ error: 'bad_row', message: 'Name a department and a row of the report.' }, 400);
  try { return c.json({ entries: await moneyEntries(q.sb, q.companyId, q.layoutIds, q.from, q.to, part, row) }); } catch (e) { return failed(c, e); }
};
