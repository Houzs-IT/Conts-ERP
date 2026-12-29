// ----------------------------------------------------------------------------
// Receipts and payments: the money that came in, less the money that went out (owner, 28 Dec 2026), in the Profit and loss
// page's format, with the subtotals of the owner's own cash flow (money-statement.ts).
//
//   GET /accounting/reports/money-in-out?from=YYYY-MM-DD&to=YYYY-MM-DD
//   GET /accounting/reports/money-in-out?from=&to=&view=rental                             Rental's own statement
//   GET /accounting/reports/money-in-out/entries?from=&to=&view=overall&row=<a row's id>   what one figure is made of
//
// Rental's own statement (owner, 28 Dec 2026: the categories of its Profit and loss) has its own headings, and says of each
// figure which contract type its unit was on in the month of the money, as Property OS has it (pnl-rental-split.ts). When that
// cannot be had, the statement is there without the types, and `untyped` says why.
//
// Each of Renovation's figures says which brand it is (owner, 29 Dec 2026): brandOf, below.
//
// Money is what the bank and cash accounts hold: every account the chart marks as money, petty cash included. An entry
// moves it by the net of its lines on those accounts:
//   · nothing    — a move between the company's own accounts, which is neither a receipt nor a payment;
//   · money in   — a receipt;
//   · money out  — a payment.
// Its other lines say what for, each for its credit less its debit: money in is above zero, money out below. An entry
// balances, so they add up to exactly what moved: nothing is spread or rounded, and opening balance + receipts − payments is
// the closing balance the General ledger has.
//
// A receipt recorded twice and taken back once is one receipt, not two and a payment: neither side of a reversal is here,
// as nowhere in the books (acc/reversal-pairs.ts), nor of a correction posted as REV-<the document it took back>.
//
// A payment to a supplier has its line on the creditors, which says nothing about what was bought. A voucher is read through
// the bills it settled: the accounts, department and team of the bills' own lines, as the Profit and loss has them.
// AutoCount's payments (until November 2026) do not say which bill they paid: they are read through the supplier's bills by
// their amounts (autocount-payments.ts). One with no bill to go by is under its department's own costs. A payment of salaries
// owed is read through the month's salary journal in the same way, and so is money sent to Dream Crafter for its own
// (salary-payments.ts).
//
// A row opens to the names its money goes by (owner, 28 Dec 2026: more detail, and rows that open): on a customers' or a
// suppliers' account whose it is, and under each the units or projects it was for; on any other account the unit or project,
// and where the line has neither, whom it came from or went to. Money with none of these goes by the words on it, or by its
// document's number. A name opens to its entries, each with the bank or cash account it moved.
// ----------------------------------------------------------------------------
import { periodProblem } from '../acc/cleaning-charge';
import { addMonths, monthsBetween } from '../acc/dashboard';
import { resolveJournalRefs } from '../acc/journal-refs';
import type { Brand } from '../acc/reno-performance';
import { countsInTheBooks } from '../acc/reversal-pairs';
import { DEFAULT_DEPARTMENT, resolveRoles, usersTags } from '../acc/rules';
import { defaultSectionFor } from '../scm/lib/account-sections';
import { requireActiveCompanyId } from '../scm/lib/companyScope';
import { mapBounded } from '../scm/lib/concurrency';
import { canReadBooks } from '../scm/lib/houzs-perms';
import { chunkIn, paginateAll } from '../scm/lib/paginate-all';
import { tagLabels } from '../scm/routes/accounting-ledger';
import { readWindows } from '../scm/routes/accounting-reports';
import { FOR_OWNERS, RENT } from '../scm/shared/unit-money';
import { CLEANING_PROJECT, THE_CONTS_PROJECT, keptBills, paidFor, shareOver, type Cost } from './autocount-payments';
import { BEFORE_LOANS, LOANS, NET, PARTS, isSomeones, isSuppliers, rowId, statementOf, type Part, type Placed, type StatementRow } from './money-statement';
import { ownUseOf } from './own-use';
import { NO_EMAIL, askUnitPlaces, askerEmail, placeOf, type LinePlace } from './pnl-rental-split';
import { salariesPaid, salaryJournals } from './salary-payments';
import { CLEANING_DEBTOR, cleaningTeam, loadSubDepartments, maintenanceTeam, renoKindOf, type RenoKind } from './sub-departments';

/* eslint-disable @typescript-eslint/no-explicit-any -- Hono context and PostgREST client, untyped throughout the acc layer */
type Ctx = any;
type Db = any;

export type Side = 'in' | 'out';

/* ── Reading the ledger ────────────────────────────────────────────────── */

type GlLine = {
  je_no: string; entry_date: string; source_type: string | null; source_doc_no: string | null;
  account_code: string; debit_sen: number | string | null; credit_sen: number | string | null;
  department: string | null; sub_department_id: string | null; unit_id: string | null; project_id: number | string | null;
  party_code: string | null; party_name: string | null; notes: string | null;
  posted: boolean | null; reversed: boolean | null; reversed_by_je: string | null;
};
const GL_COLS = 'je_no, entry_date, source_type, source_doc_no, account_code, debit_sen, credit_sen, department, sub_department_id, unit_id, project_id, party_code, party_name, notes, posted, reversed, reversed_by_je';
const netSen = (l: Pick<GlLine, 'debit_sen' | 'credit_sen'>): number => Number(l.debit_sen ?? 0) - Number(l.credit_sen ?? 0);
const sumOf = (list: ReadonlyArray<{ sen: number }>): number => list.reduce((s, x) => s + x.sen, 0);

/** An account as the chart has it; `money`: a bank or cash account. */
type Account = { name: string; section: string; money: boolean };
/** What a line says of its amount beside the account: the department and the team, the unit or project, the words. `brand`: The
    Conts, where only AutoCount's own project says so. */
type Tags = Pick<GlLine, 'department' | 'sub_department_id' | 'unit_id' | 'project_id' | 'notes'> & { brand?: Brand };
/** What a bill was for. `tags`: what its line says itself; the rest is the payment's own. */
type Bought = { sen: number; code: string; tags: Partial<Tags> };
/** `code` null: a bill whose lines are not here, which stays on the creditor. */
type BillLine = Bought | { sen: number; code: null; tags?: undefined };

const need = <T>(what: string, r: { data: T | null; error: { message: string } | null }): T => {
  if (r.error || r.data === null) throw new Error(`${what}: ${r.error?.message ?? 'no answer'}`);
  return r.data;
};

/** One of AutoCount's costs as a bill's line: the Cleaning team's is the team's, any other the payment's own department's, and
    of The Conts' brand where its project is. */
type InTeam = (c: Cost) => Bought;

/** What each line of AutoCount's payments to suppliers was for, by the supplier's bills (autocount-payments.ts); a voucher's
    lines to one supplier are read together. None for a supplier that has no bill here. */
async function billsByAmount(sb: Db, companyId: number, payments: readonly GlLine[], inTeam: InTeam): Promise<Map<GlLine, Bought[]>> {
  const vouchers = new Map<string, GlLine[]>();
  for (const l of payments) { const own = `${l.je_no} ${l.party_code}`; vouchers.set(own, [...(vouchers.get(own) ?? []), l]); }
  const bills = need('AutoCount invoices', await keptBills(sb, companyId, 'supplier_code', [...new Set(payments.map((l) => l.party_code!))]));
  const out = new Map<GlLine, Bought[]>();
  for (const lines of vouchers.values()) {
    const costs = paidFor(lines[0]!.entry_date.slice(0, 10), lines.map(netSen), bills.filter((b) => b.supplier === lines[0]!.party_code));
    lines.forEach((l, i) => { if (costs[i]!.length > 0) out.set(l, costs[i]!.map(inTeam)); });
  }
  return out;
}

/** What each voucher's bills were for, by the voucher's number: a supplier bill's own lines, a purchase invoice's lines in
    the ledger. A payment made ahead is here once its bill came and was matched to it. */
async function billsPaidBy(sb: Db, companyId: number, vouchers: readonly string[], inTeam: InTeam): Promise<Map<string, BillLine[]>> {
  const out = new Map<string, BillLine[]>();
  const pvs = need('vouchers', await chunkIn<{ id: string; pv_number: string }>(vouchers, (batch, f, t) =>
    sb.from('payment_vouchers').select('id, pv_number').eq('company_id', companyId).in('pv_number', batch).order('id').range(f, t)));
  const numberOf = new Map(pvs.map((p) => [String(p.id), String(p.pv_number)]));
  type Paid = { id: string; pv_id: string; pi_id: string | null; ap_invoice_id: string | null; amount_sen: number; applied_sen: number | null };
  const paid = need('bills paid', await chunkIn<Paid>([...numberOf.keys()], (batch, f, t) =>
    sb.from('pv_allocations').select('id, pv_id, pi_id, ap_invoice_id, amount_sen, applied_sen').eq('company_id', companyId).in('pv_id', batch).order('id').range(f, t)));

  const lines = new Map<string, Bought[]>();
  const add = (bill: string, l: Bought) => { lines.set(bill, [...(lines.get(bill) ?? []), l]); };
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
    if (!countsInTheBooks(l) || isSuppliers(l.account_code)) continue;
    add(piOf.get(String(l.source_doc_no))!, { code: l.account_code, sen: netSen(l), tags: l });
  }
  /* One from before the ledger is not in it, but AutoCount's own lines are here. */
  const older = pis.flatMap((p) => (p.autocount_pi_no && !lines.has(String(p.id)) ? [p.autocount_pi_no] : []));
  for (const b of need('AutoCount invoices', await keptBills(sb, companyId, 'pi_no', older))) for (const c of b.costs) add(piOf.get(b.no)!, inTeam(c));
  for (const a of paid) {
    const pv = numberOf.get(String(a.pv_id))!;
    const sen = Number(a.applied_sen ?? 0) > 0 ? Number(a.applied_sen) : Number(a.amount_sen);
    const own = shareOver(sen, lines.get(String(a.ap_invoice_id ?? a.pi_id)) ?? []);
    out.set(pv, [...(out.get(pv) ?? []), ...(own.length > 0 ? own : [{ code: null, sen } as const])]);
  }
  return out;
}

/* ── Renovation's two brands ────────────────────────────────────────────── */

/** Each brand has its own account for what its customers owe, and its own for what they are not billed yet
    (acc/reno-advance-account.ts). */
const BRAND_OF_ACCOUNT: Partial<Record<string, Brand>> = { 301: 'dreamcrafter', 480: 'dreamcrafter', 302: 'theconts', 481: 'theconts' };

/** The projects that are The Conts', by their ids (sub-departments.ts renoKindOf). */
async function theContsProjects(sb: Db, companyId: number, lines: ReadonlyArray<Pick<GlLine, 'project_id'>>): Promise<Set<string>> {
  const ids = [...new Set(lines.flatMap((l) => (l.project_id ? [Number(l.project_id)] : [])))];
  const [projects, brands] = await Promise.all([
    chunkIn<{ id: number; finance_kind: string | null; brand: string | null }, number>(ids, (batch, f, t) =>
      sb.schema('public').from('projects').select('id, finance_kind, brand').eq('company_id', companyId).in('id', batch).order('id').range(f, t)),
    paginateAll<{ name: string; finance_kind: RenoKind | null }>((f, t) =>
      sb.schema('public').from('project_brands').select('name, finance_kind').eq('company_id', companyId).order('name').range(f, t)),
  ]);
  const kinds = new Map(need('project brands', brands).map((b) => [b.name, b.finance_kind]));
  return new Set(need('projects', projects).filter((p) => renoKindOf(p, kinds) === 'INHOUSE_RENOVATION').map((p) => String(p.id)));
}

/* ── What an entry did ─────────────────────────────────────────────────── */

/** One amount of a receipt or a payment: how much, on which row, whose. `sen` is above zero when money came in and below when
    it went out, `side` which of the two its entry is; `brand` is Renovation's, null in every other department; `who` is whom it
    came from or went to, `place` the unit or project it was for and `unitId` the unit's id, `bank` the bank or cash account it
    moved, `names` what it goes by under its row, one under the other. */
type Amount = Placed & {
  side: Side; sen: number; part: Part; brand: Brand | null;
  line: GlLine; who: string | null; place: string | null; unitId: string | null; note: string | null; bank: string; names: string[];
};
type Moved = { outsideSen: number; betweenSen: number };
type Books = {
  accounts: Map<string, Account>; parts: Part[];
  /** The asked department's, on its own statement; every one's on the company's. */
  amounts: Amount[];
  /** The building each unit and project is in, by its name. */
  buildings: Record<string, string>;
  /** Each money account's balance the day before the period, and what each entry in it did to the account. */
  opening: Map<string, number>; moves: Array<{ code: string; month: string } & Moved>;
  cardSen: number;
  /** The months with payments of AutoCount's read through the supplier's bills. */
  autocount: Set<string>;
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

async function readBooks(sb: Db, companyId: number, from: string, to: string, asked: Part | null): Promise<Books> {
  const [chart, teams, roles] = await Promise.all([
    paginateAll<{ account_code: string; account_name: string | null; account_type: string; section: string | null; acc_money: boolean | null }>((f, t) =>
      sb.from('accounts').select('account_code, account_name, account_type, section, acc_money').eq('company_id', companyId).order('account_code').range(f, t)),
    loadSubDepartments(sb, companyId), resolveRoles(sb, companyId),
  ]);
  if (!teams.ok) throw new Error(`departments: ${teams.error}`);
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

  const cleaning = cleaningTeam(teams.list)?.id;
  const maintenance = maintenanceTeam(teams.list)?.id;
  const onCreditors = (l: GlLine): boolean => !isMoney(l) && isSuppliers(l.account_code);
  const settles = (lines: GlLine[]): boolean => lines[0]!.source_type === 'PV' && lines.some(isMoney) && lines.some(onCreditors);
  const inTeam: InTeam = (c) => ({ code: c.code, sen: c.sen, tags: {
    ...(c.words ? { notes: c.words } : {}), ...(cleaning && c.project === CLEANING_PROJECT ? { department: 'rental', sub_department_id: cleaning } : {}),
    ...(c.project === THE_CONTS_PROJECT ? { brand: 'theconts' } : {}),
  } });
  const [journals, bills, byAmount] = await Promise.all([
    salaryJournals(sb, companyId, accounts.keys()),
    billsPaidBy(sb, companyId, [...entries.values()].filter(settles).map((lines) => String(lines[0]!.source_doc_no)), inTeam),
    billsByAmount(sb, companyId, [...entries.values()].filter((lines) => lines[0]!.source_type === 'ACJ' && lines.some(isMoney)).flat().filter((l) => l.party_code && onCreditors(l)), inTeam),
  ]);
  /* What salaries owe, paid by a line of its own or through a bill. */
  const salaries = salariesPaid<GlLine | BillLine>(journals, teams.list, [...entries.values()].filter((lines) => lines.some(isMoney)).flatMap((lines) => [
    ...lines.map((l) => ({ of: l, day: l.entry_date, code: l.account_code, sen: netSen(l), team: l.sub_department_id })),
    ...(settles(lines) ? bills.get(String(lines[0]!.source_doc_no)) ?? [] : []).map((b) => ({ of: b, day: lines[0]!.entry_date, code: b.code, sen: b.sen, team: b.tags?.sub_department_id ?? null })),
  ]));
  const partOf = (t: Tags): Part => {
    if (t.department === 'shared') return 'company';
    if (t.department !== 'rental') return 'renovation';
    return t.sub_department_id && t.sub_department_id === cleaning ? 'cleaning' : t.sub_department_id && t.sub_department_id === maintenance ? 'maintenance' : 'rental';
  };
  const tagged = [...bills.values()].flat().map((b) => ({ unit_id: b.tags?.unit_id ?? null, project_id: b.tags?.project_id ?? null }));
  const everyLine = [...[...entries.values()].flat(), ...tagged];
  const [labels, theConts] = await Promise.all([tagLabels(sb, companyId, everyLine), theContsProjects(sb, companyId, everyLine)]);
  if (!labels.ok) throw new Error(labels.reason);
  /* Whose a renovation amount is: the brand of its team. A customer's and a supplier's line often names none: its project
     says, else what AutoCount calls it, the customer's account, or its unit, which is one of the company's own. Any other
     is Dream Crafter's, as a line of no team is on the Profit and loss. */
  const teamKey = new Map(teams.list.map((s) => [s.id, s.fixedKey]));
  const brandOf = (line: GlLine, t: Tags, code: string | null): Brand => {
    const team = teamKey.get(String(t.sub_department_id));
    if (team === 'theconts' || team === 'dreamcrafter') return team;
    if (!isSomeones(line.account_code)) return 'dreamcrafter';
    if (t.project_id) return theConts.has(String(t.project_id)) ? 'theconts' : 'dreamcrafter';
    return t.brand ?? BRAND_OF_ACCOUNT[String(code).slice(0, 3)] ?? (t.unit_id ? 'theconts' : 'dreamcrafter');
  };
  /* AutoCount's lines often say no more than which bank account was on the other side. */
  const banks = new Set([...accounts.values()].flatMap((a) => (a.money ? [a.name] : [])));
  const wordsOf = (t: Tags): string | null => (t.notes && banks.has(t.notes) ? null : t.notes);
  const unitOrProject = (t: Tags): string | null => labels.value.unit.get(String(t.unit_id)) ?? labels.value.project.get(String(t.project_id)) ?? null;

  const amounts: Amount[] = [];
  const autocount: Books['autocount'] = new Set();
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
    const payee = payeeOf(lines, isMoney);
    /* `debitSen`: what the account was debited, less what it was credited; `of`: what a bill's line says itself, over the
       payment's own. No code: paid to a supplier before its bill. */
    const add = (line: GlLine, code: string | null, debitSen: number, of: Partial<Tags> = {}): void => {
      if (debitSen === 0) return;
      const sen = -debitSen;
      const tags: Tags = { ...line, ...of };
      /* The Cleaning team's customers pay in Rental (cleaning-billing.ts). */
      const part = cleaning && line.party_code === CLEANING_DEBTOR ? 'cleaning' : partOf(tags);
      if (asked !== null && part !== asked) return;
      const { name, section } = accounts.get(code ?? '') ?? { name: code, section: '' };
      /* The rent of a unit we only manage, paid to its owner: AutoCount (until November 2026) had it on the rent's own account. */
      const passedOn = side === 'out' && (code === FOR_OWNERS || (code === RENT && line.source_type === 'ACJ'));
      const account = code === null ? AHEAD.name : `${code} · ${name}`;
      const who = nameOnly(line.party_name || payee);
      const place = unitOrProject(tags);
      /* A unit let under two listings is one name (owner, 28 Dec 2026); `place` still says which of the two. */
      const unit = place && (labels.value.mainOf.get(place) ?? place);
      const note = wordsOf(tags);
      const names = who && (code === null || isSomeones(code)) ? [oneName(who), unit ?? NO_PLACE] : [unit ?? (who ? oneName(who) : note || line.source_doc_no || line.je_no)];
      amounts.push({
        ...statementOf(asked).headingOf({ code, section, part, sen, passedOn }), key: code ?? AHEAD.key, label: asked === 'rental' && passedOn ? `${account}, passed on to owners` : account,
        side, sen, part, brand: part === 'renovation' ? brandOf(line, tags, code) : null, line, who, place, unitId: tags.unit_id, note, bank, names,
      });
    };
    const bySupplier = settles(lines);
    for (const l of lines) {
      const bought = byAmount.get(l) ?? salaries.get(l);
      if (byAmount.has(l)) autocount.add(month);
      if (bought) for (const b of bought) add(l, b.code, b.sen, b.tags);
      else if (!isMoney(l) && !(bySupplier && onCreditors(l))) add(l, l.account_code, netSen(l));
    }
    if (!bySupplier) continue;
    /* The voucher's line for what no bill's lines say is in the default department (rules.ts settlementDepartments). */
    const creditors = lines.filter(onCreditors);
    const plain = creditors.find((l) => l.department === DEFAULT_DEPARTMENT) ?? creditors[0]!;
    const read = bills.get(String(plain.source_doc_no)) ?? [];
    for (const b of read) for (const x of salaries.get(b) ?? [b]) add(plain, x.code ?? plain.account_code, x.sen, { ...b.tags, ...x.tags });
    add(plain, null, creditors.reduce((s, l) => s + netSen(l), 0) - sumOf(read));
  }
  const parts = PARTS.filter((p) => (p !== 'cleaning' || cleaning) && (p !== 'maintenance' || maintenance));
  return { accounts, parts, amounts, buildings: Object.fromEntries(labels.value.building), opening, moves, cardSen, autocount };
}

/* ── The report ────────────────────────────────────────────────────────── */

/** What came to a row in a month (YYYY-MM) under one name, or under one name and what is under that: in sen, money out below
    zero. `side`: whether it was on a receipt or a payment; a receipt may have a cost taken off it. `type`: on Rental's own
    statement, the contract type its unit was on that month, or why it is in no type's column. `brand`: Renovation's. */
export type MoneyFigure = { part: Part; month: string; side: Side; row: string; names: string[]; sen: number; type?: LinePlace; brand?: Brand };
/** What a bank or cash account held, and what came in, went out and moved between the company's own, in each month. */
export type MoneyAccount = { code: string; name: string; months: Record<string, { openingSen: number; inSen: number; outSen: number; betweenSen: number; closingSen: number }> };
export type MoneyInOut = {
  from: string; to: string;
  /** Every month of the period (YYYY-MM), oldest first. */
  months: string[];
  /** The departments there are: a team only when the ledger has it. */
  parts: Part[];
  rows: StatementRow[];
  figures: MoneyFigure[];
  /** The building each unit and project there may be among the names is in, by its name. */
  buildings: Record<string, string>;
  /** Some of the rows, by their ids: the group the others are a share of, the loans' two, the total before them and the last. */
  revenue: string; loans: string[]; beforeLoans: string; net: string;
  /** Every bank and cash account that held or moved anything in the period. */
  accounts: MoneyAccount[];
  /** Card and online payments customers made that the bank had not received at the end of the period. */
  cardSen: number;
  /** The months with payments AutoCount made, which are read by their amounts. */
  autocount: string[];
  /** On Rental's own statement, why its figures have no contract type; else null. */
  untyped: string | null;
};
/** Each unit's contract type in each month, or why it cannot be had. */
type UnitTypes = Awaited<ReturnType<typeof askUnitPlaces>>;

/** Every month a period has days in (YYYY-MM), oldest first. */
const monthsOf = (from: string, to: string): string[] => Array.from({ length: monthsBetween(from.slice(0, 7), to.slice(0, 7)) }, (_, i) => addMonths(from.slice(0, 7), i));

/** The company's statement, with every department's figures; with `rental`, Rental's own, with Rental's alone. */
export async function moneyInOut(sb: Db, companyId: number, from: string, to: string, rental?: UnitTypes | Promise<UnitTypes>): Promise<MoneyInOut> {
  const own = rental ? 'rental' : null;
  const statement = statementOf(own);
  const [books, types] = await Promise.all([readBooks(sb, companyId, from, to, own), rental]);
  const figures = new Map<string, MoneyFigure>();
  for (const a of books.amounts) {
    const at = {
      part: a.part, month: a.line.entry_date.slice(0, 7), side: a.side, row: rowId(a), names: a.names,
      ...(types?.ok ? { type: placeOf(types.places, a.line.entry_date, a.unitId) } : {}), ...(a.brand ? { brand: a.brand } : {}),
    };
    const id = JSON.stringify(at);
    figures.set(id, { ...at, sen: (figures.get(id)?.sen ?? 0) + a.sen });
  }
  const months = monthsOf(from, to);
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
    from, to, months, parts: books.parts, rows: statement.rows([...new Map(books.amounts.map((a) => [rowId(a), a])).values()]),
    figures: [...figures.values()], buildings: books.buildings, revenue: statement.revenue, loans: LOANS, beforeLoans: BEFORE_LOANS, net: NET,
    accounts, cardSen: books.cardSen, autocount: [...books.autocount].sort(), untyped: types && !types.ok ? types.reason : null,
  };
}

/** One line of an account's figure. `reference`: its document as people know it (acc/journal-refs.ts), as the bank page has
    it; `names`: what it goes by under its row; `who`: whom it came from or went to, unless its names say so; `place`: the unit
    or project it was for; `bank`: the bank or cash account it moved; `amountSen`: money out below zero; `brand`: Renovation's. */
export type MoneyEntry = {
  jeNo: string; entryDate: string; sourceType: string | null; sourceDocNo: string | null; reference: string | null;
  names: string[]; who: string | null; place: string | null; note: string | null; bank: string; amountSen: number; brand?: Brand;
};

/** What an account's figure is made of, on a department's own statement or the company's, oldest first. */
export async function moneyEntries(sb: Db, companyId: number, from: string, to: string, part: Part | null, row: string): Promise<MoneyEntry[]> {
  const books = await readBooks(sb, companyId, from, to, part);
  const own = books.amounts.filter((a) => rowId(a) === row);
  const named = await resolveJournalRefs(sb, companyId, own.map(({ line }) => ({ jeNo: line.je_no, sourceType: line.source_type, sourceDocNo: line.source_doc_no })));
  if (!named.ok) throw new Error(named.reason);
  return own
    .map(({ line, names, who, place, note, bank, sen, brand }): MoneyEntry => {
      const ref = named.refs.get(line.je_no);
      const whom = who ?? ref?.who ?? null;
      return {
        jeNo: line.je_no, entryDate: line.entry_date.slice(0, 10), sourceType: line.source_type, sourceDocNo: line.source_doc_no,
        reference: ref?.reference ?? null, names, who: whom && names.includes(oneName(whom)) ? null : whom, place, note, bank, amountSen: sen, ...(brand ? { brand } : {}),
      };
    })
    .sort((a, b) => a.entryDate.localeCompare(b.entryDate) || a.jeNo.localeCompare(b.jeNo));
}

type Asked = { sb: Db; companyId: number; from: string; to: string };
/** The statements' key, a company and a period of whole days, or the refusal. */
function asked(c: Ctx): Asked | Response {
  if (!canReadBooks(c)) return c.json({ error: "You don't have permission to read the financial statements." }, 403);
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  const from = String(c.req.query('from') ?? '');
  const to = String(c.req.query('to') ?? '');
  const problem = periodProblem(from, to);
  if (problem) return c.json({ error: 'bad_period', message: problem }, 400);
  return { sb: c.get('supabase'), companyId: co.companyId, from, to };
}
const failed = (c: Ctx, e: unknown): Response => c.json({ error: 'load_failed', message: `Receipts and payments could not be read: ${(e as Error).message}` }, 500);

/** The units' contract types over the period, for the person asking. */
async function unitTypes(c: Ctx, from: string, to: string): Promise<UnitTypes> {
  const email = askerEmail(c);
  return email ? askUnitPlaces(c.env, email, monthsOf(from, to)) : { ok: false, status: 403, reason: NO_EMAIL.message };
}

export const moneyInOutHandler = async (c: Ctx): Promise<Response> => {
  const q = asked(c);
  if (q instanceof Response) return q;
  const rental = c.req.query('view') === 'rental' ? unitTypes(c, q.from, q.to) : undefined;
  try { return c.json(await moneyInOut(q.sb, q.companyId, q.from, q.to, rental)); } catch (e) { return failed(c, e); }
};

export const moneyEntriesHandler = async (c: Ctx): Promise<Response> => {
  const q = asked(c);
  if (q instanceof Response) return q;
  const view = String(c.req.query('view') ?? 'overall');
  const part = PARTS.find((p) => p === view) ?? null;
  const row = String(c.req.query('row') ?? '');
  if ((part === null && view !== 'overall') || !row) return c.json({ error: 'bad_row', message: 'Name a department and a row of the report.' }, 400);
  try { return c.json({ entries: await moneyEntries(q.sb, q.companyId, q.from, q.to, part, row) }); } catch (e) { return failed(c, e); }
};
