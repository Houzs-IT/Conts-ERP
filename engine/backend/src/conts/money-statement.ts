// Conts only (not part of Houzs's code): the headings of Receipts and payments (money-in-out.ts) in the order they print, and
// the running totals between them, after the cash flow the owner already reads (28 Dec 2026): what customers paid, less what
// the sales cost, is the gross profit; then the staff, the other expenses, the directors and the tax, with what is left after
// each; then money that is neither earned nor spent: rent held for owners, assets and deposits, and last the loans.
//
// The Profit and loss's own headings are a tree finance arranges (acc/report-layout.ts). These are fixed: they also place the
// balance sheet's accounts, which that tree does not have. An account is placed by its code, a new one beside those it is
// numbered with; one no code here fits, by its section in the chart.
import { REPORT_BLOCKS } from '../acc/report-layout';
import { FOR_OWNERS, RENT, RENT_AHEAD } from '../scm/shared/unit-money';

/** The parts of the company, as the Profit and loss pages have them. */
export const PARTS = ['rental', 'cleaning', 'maintenance', 'renovation', 'company'] as const;
export type Part = (typeof PARTS)[number];

/** A heading, and what prints under it in this order: headings, and accounts by how their code starts ("640-") or, with the
    dash first, ends ("-S001"). The longest that fits an account decides. */
type Heading = { id: string; label: string; under: ReadonlyArray<Heading | string> };
/** Two headings of the same accounts: what came in, and what went out. */
type Pair = { id: string; in: string; out: string; under: readonly string[] };
/** A running total: every group above it together. */
type Total = { total: string; label: string };

const PLAN: ReadonlyArray<Heading | Pair | Total> = [
  { id: 'revenue', label: 'Revenue', under: [
    { id: 'airbnb', label: 'Airbnb income', under: ['550-', '520-0010', '470-', '472-'] },
    /* Rent that waits for the month it is for is rent received. */
    { id: 'rent', label: 'Long-term rental income', under: [RENT, RENT_AHEAD, '303-'] },
    /* What customers of a contract paid is on the customers' accounts, whatever it was for. */
    { id: 'renovation', label: 'Renovation income', under: ['30', '408-', '48', '50', '520-0020'] },
    { id: 'cleaning', label: 'Cleaning income', under: ['570-'] },
    { id: 'other', label: 'Other', under: ['550-0090', '305-'] },
  ] },
  { id: 'cost', label: 'Less: Cost of sales', under: [
    { id: 'airbnb', label: 'Airbnb cost', under: [
      { id: 'purchases', label: 'Purchases', under: ['640-', '650-0080'] },
      { id: 'utilities', label: 'Utilities', under: ['420-', '650-0010', '650-0020', '650-0030', '650-0130'] },
      { id: 'upkeep', label: 'Cleaning and maintenance', under: ['650-0040', '650-0050', '650-0060', '650-0110'] },
      '652-', '651-',
      { id: 'others', label: 'Others', under: ['650-', '653-', '660-', '605-', '630-'] },
    ] },
    { id: 'renovation', label: 'Renovation cost', under: [
      { id: 'fixture', label: 'Fixture', under: ['601-'] },
      { id: 'carpentry', label: 'Carpentry', under: ['602-'] },
      '603-', '620-', '629-',
      { id: 'salaries', label: 'Salaries', under: ['606-'] },
    ] },
    { id: 'cleaning', label: 'Cleaning cost', under: ['670-'] },
    { id: 'other', label: 'Other', under: ['604-', '601-0070', '640-0050', '650-0120', '690-', '410-0070', '320-'] },
  ] },
  { total: 'gross', label: 'Gross profit' },
  { id: 'income', label: 'Add: Other income', under: ['800-', '810-', '550-0080'] },
  { id: 'salary', label: 'Less: Fixed salary', under: ['410-', '-S001'] },
  { id: 'wages', label: 'Less: Variable salary', under: ['902-S001', '903-S001', '910-S001', '900-S002'] },
  { total: 'after-staff', label: 'Profit after staff cost' },
  { id: 'selling', label: 'Less: Other expense', under: [
    { id: 'marketing', label: 'Advertising and marketing', under: ['-A002', '908-S001'] },
    { id: 'rental', label: 'Rental', under: ['-R001'] },
    '900-B001', '900-I001', '900-H001', '900-T006',
  ] },
  { id: 'running', label: 'Less: Non-operating expense', under: [
    { id: 'office', label: 'Office and admin', under: ['-E002', '900-W002', '900-P005', '900-P004', '900-S006', '900-L001', '900-C002'] },
    { id: 'transport', label: 'Transport and travel', under: ['900-T002', '900-T003', '900-P003', '900-P008', '900-L002', '900-V001'] },
    { id: 'upkeep', label: 'Upkeep and maintenance', under: ['900-U002', '900-U003'] },
    { id: 'staff', label: 'Staff welfare', under: ['900-S003', '900-E001', '900-M001', '909-S001', '900-A003', '900-T004', '900-U001'] },
    { id: 'utilities', label: 'Utilities', under: ['-O001'] },
    '410-0060',
  ] },
  { total: 'before-directors', label: 'Net profit before directors' },
  { id: 'directors', label: 'Less: Directors and management', under: ['-D002', '-M002'] },
  { id: 'exceptional', label: 'Less: One-off and exceptional items', under: ['906-P001'] },
  { id: 'tax', label: 'Less: Tax paid', under: ['43', '491-', '950-'] },
  { total: 'operating', label: 'Net cash from operating' },
  /* A unit we only manage: its rent is kept for the owner and passed on (scm/shared/unit-money.ts), and what an owner owes us
     or paid for us is settled with it. */
  { id: 'owners', label: 'Rent held for owners', under: [FOR_OWNERS, '405-0005', '305-0001'] },
  /* Any other account of the balance sheet. */
  { id: 'assets', in: 'Add: Assets sold and deposits returned', out: 'Less: Assets bought and deposits paid', under: ['2', '3', '4'] },
  { total: 'before-loans', label: 'Net cash change before loans' },
  /* Money lent and borrowed: capital, related companies, directors, the people the company owes, banks, hire purchase. */
  { id: 'loans', in: 'Add: Loans and related parties', out: 'Less: Loans and related parties', under: ['1', '305-H001', '36', '405-0001', '405-0002', '420-1', '45', '46', '495-'] },
  { total: 'net', label: 'Receipts less payments' },
];
/** The rows the page has something of its own to say about, by their ids. */
export const REVENUE = 'revenue', LOANS = ['loans-in', 'loans-out'], BEFORE_LOANS = 'sum:before-loans', NET = 'sum:net';

/** An account no code above fits, by the Profit and loss block its section is in. */
const BY_BLOCK: Record<string, string> = { tradingIncome: 'revenue/other', costOfSales: 'cost/other', otherIncome: 'income', expenses: 'running', taxation: 'tax' };
/** Money that says whose it is and not what it was for, by its department: customers with no contract, cards and online payments
    on their way to the bank, and suppliers paid with no bill to go by. */
const PAID_IN = ['300-', '326-', '327-'], SUPPLIERS = ['400-', '405-'];
const PAID_IN_OF: Record<Part, string> = { rental: 'revenue/airbnb', cleaning: 'revenue/cleaning', maintenance: 'revenue/other', renovation: 'revenue/renovation', company: 'revenue/other' };
const SUPPLIERS_OF: Record<Part, string> = { rental: 'cost/airbnb/others', cleaning: 'cost/cleaning', maintenance: 'cost/airbnb/upkeep', renovation: 'cost/renovation', company: 'running' };
/** Customers' accounts by how their code starts. */
const CUSTOMERS = ['30', '326-', '327-', '408-', '48'];

/** Where a code puts an account: under a heading, `at` its place among what is under it. */
type Slot = { fits: string; heading: string; at: number; paired: boolean };
const slotsUnder = (under: Heading['under'], heading: string, paired: boolean): Slot[] =>
  under.flatMap((u, at) => (typeof u === 'string' ? [{ fits: u, heading, at, paired }] : slotsUnder(u.under, `${heading}/${u.id}`, paired)));
const SLOTS = [
  ...PLAN.flatMap((g) => ('total' in g ? [] : slotsUnder(g.under, g.id, 'in' in g))),
  ...[...PAID_IN, ...SUPPLIERS].map((fits): Slot => ({ fits, heading: '', at: 0, paired: false })),
].sort((a, b) => b.fits.length - a.fits.length);
const slotOf = (code: string): Slot | undefined => SLOTS.find(({ fits }) => (fits.startsWith('-') ? code.endsWith(fits) : code.startsWith(fits)));

/** A supplier's account: what was bought is on the bills, not here. */
export const isSuppliers = (code: string): boolean => SUPPLIERS.includes(slotOf(code)?.fits ?? '');
/** An account whose money goes by whose it is: a customers' or a suppliers', not a loan's or an owner's. */
export const isSomeones = (code: string): boolean => isSuppliers(code) || (CUSTOMERS.some((start) => code.startsWith(start)) && !slotOf(code)?.paired);

/** Where an amount prints: its heading, and its account's place there. `code` null: paid to a supplier before the bill. `sen`:
    money in, or below zero money out. */
export function headingOf(a: { code: string | null; section: string; part: Part; sen: number }): { heading: string; at: number } {
  if (a.code === null || isSuppliers(a.code)) return { heading: SUPPLIERS_OF[a.part], at: Infinity };
  const slot = slotOf(a.code);
  if (slot && PAID_IN.includes(slot.fits)) return { heading: PAID_IN_OF[a.part], at: Infinity };
  if (slot) return { heading: slot.paired ? `${slot.heading}-${a.sen < 0 ? 'out' : 'in'}` : slot.heading, at: slot.at };
  const block = REPORT_BLOCKS.pnl.find((b) => b.sections.includes(a.section));
  return { heading: BY_BLOCK[block?.key ?? ''] ?? `assets-${a.sen < 0 ? 'out' : 'in'}`, at: Infinity };
}

/** A row as the page prints it: `depth` 0 is a running total, 1 a group, and `parent` the heading a row is under. A heading's
    figure is its rows', a running total's that of every group above it. */
export type StatementRow = { id: string; parent: string | null; depth: number; kind: 'category' | 'row' | 'total'; label: string };
/** An account that has something under a heading. `key`: what it is known by there. */
export type Placed = { heading: string; at: number; key: string; label: string };
export const rowId = (p: Pick<Placed, 'heading' | 'key'>): string => `${p.heading}/${p.key}`;

/** The rows of the accounts there are, under their headings, with every running total. A heading with nothing is left out. */
export function statementRows(accounts: readonly Placed[]): StatementRow[] {
  const groups = PLAN.flatMap((g): Array<Heading | Total> => ('in' in g ? [{ id: `${g.id}-in`, label: g.in, under: g.under }, { id: `${g.id}-out`, label: g.out, under: g.under }] : [g]));
  const print = (h: Heading, id: string, parent: string | null, depth: number): StatementRow[] => {
    const own = accounts.filter((a) => a.heading === id).sort((a, b) => a.key.localeCompare(b.key));
    const placed = (at: number): StatementRow[] => own.filter((a) => a.at === at).map((a) => ({ id: rowId(a), parent: id, depth: depth + 1, kind: 'row', label: a.label }));
    const under = [...h.under.flatMap((u, at) => (typeof u === 'string' ? placed(at) : print(u, `${id}/${u.id}`, id, depth + 1))), ...placed(Infinity)];
    return under.length === 0 ? [] : [{ id, parent, depth, kind: 'category', label: h.label }, ...under];
  };
  return groups.flatMap((g): StatementRow[] => ('total' in g ? [{ id: `sum:${g.total}`, parent: null, depth: 0, kind: 'total', label: g.label }] : print(g, g.id, null, 1)));
}
