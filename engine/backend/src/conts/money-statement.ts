// Conts only (not part of Houzs's code): the headings of Receipts and payments (money-in-out.ts) in the order they print, and
// the running totals between them. There are two statements, each after one the owner already reads (28 Dec 2026):
//   · COMPANY, the whole company's and every department's but Rental's, after the owner's own cash flow: what customers paid,
//     less what the sales cost, is the gross profit; then the staff, the other expenses, the directors and the tax, with what is
//     left after each; then money that is neither earned nor spent: rent held for owners, assets and deposits, and last the
//     loans;
//   · RENTAL, in the categories of Rental's Profit and loss (the engine's frontend, conts/pnlRental.ts recordsLines): what the
//     units brought in, less their cleaning and utilities, is the net income, and less the owners' part the operator's; then the
//     department's own income and expenses, and the same last lines.
//
// The Profit and loss's own headings are a tree finance arranges (acc/report-layout.ts). These are fixed: they also place the
// balance sheet's accounts, which that tree does not have. An account is placed by its code, a new one beside those it is
// numbered with; one no code here fits, by its section in the chart.
import { FOR_OWNERS, RENT, RENT_AHEAD } from '../scm/shared/unit-money';

/** The parts of the company, as the Profit and loss pages have them. */
export const PARTS = ['rental', 'cleaning', 'maintenance', 'renovation', 'company'] as const;
export type Part = (typeof PARTS)[number];

/** A heading, and what prints under it in this order: headings, and accounts by how their code starts ("640-") or, with the
    dash first, ends ("-S001"). The longest that fits an account decides. Words are for an amount no code places: keysOf. */
type Heading = { id: string; label: string; under: ReadonlyArray<Heading | string> };
/** Two headings of the same accounts: what came in, and what went out. */
type Pair = { id: string; in: string; out: string; under: readonly string[] };
/** A running total: every group above it together. */
type Total = { total: string; label: string };
type Plan = ReadonlyArray<Heading | Pair | Total>;

/* ── What both statements have, each in its own place ──────────────────── */

const UTILITIES: Heading = { id: 'utilities', label: 'Utilities', under: ['420-', '650-0010', '650-0020', '650-0030', '650-0130'] };
const RENOVATION: Heading = { id: 'renovation', label: 'Renovation cost', under: [
  { id: 'fixture', label: 'Fixture', under: ['601-'] },
  { id: 'carpentry', label: 'Carpentry', under: ['602-'] },
  '603-', '620-', '629-', 'suppliers of renovation',
  { id: 'salaries', label: 'Salaries', under: ['606-'] },
] };
const SALARY: Heading = { id: 'salary', label: 'Fixed salary', under: ['410-', '-S001'] };
const WAGES: Heading = { id: 'wages', label: 'Variable salary', under: ['902-S001', '903-S001', '910-S001', '900-S002'] };
const SELLING: Heading = { id: 'selling', label: 'Other expense', under: [
  { id: 'marketing', label: 'Advertising and marketing', under: ['-A002', '908-S001'] },
  { id: 'rental', label: 'Rental', under: ['-R001'] },
  '900-B001', '900-I001', '900-H001', '900-T006',
] };
const RUNNING: Heading = { id: 'running', label: 'Non-operating expense', under: [
  { id: 'office', label: 'Office and admin', under: ['-E002', '900-W002', '900-P005', '900-P004', '900-S006', '900-L001', '900-C002'] },
  { id: 'transport', label: 'Transport and travel', under: ['900-T002', '900-T003', '900-P003', '900-P008', '900-L002', '900-V001'] },
  { id: 'upkeep', label: 'Upkeep and maintenance', under: ['900-U002', '900-U003'] },
  { id: 'staff', label: 'Staff welfare', under: ['900-S003', '900-E001', '900-M001', '909-S001', '900-A003', '900-T004', '900-U001'] },
  { id: 'utilities', label: 'Utilities', under: ['-O001'] },
  '410-0060', 'suppliers of company', 'EXPENSES',
] };
const DIRECTORS: Heading = { id: 'directors', label: 'Directors and management', under: ['-D002', '-M002'] };
const EXCEPTIONAL: Heading = { id: 'exceptional', label: 'One-off and exceptional items', under: ['906-P001'] };
const TAX: Heading = { id: 'tax', label: 'Tax paid', under: ['43', '491-', '950-', 'TAXATION'] };
const less = (h: Heading): Heading => ({ ...h, label: `Less: ${h.label}` });

const OPERATING: Total = { total: 'operating', label: 'Net cash from operating' };
const REST: Plan = [
  /* Any other account of the balance sheet. */
  { id: 'assets', in: 'Add: Assets sold and deposits returned', out: 'Less: Assets bought and deposits paid', under: ['2', '3', '4', 'any other'] },
  { total: 'before-loans', label: 'Net cash change before loans' },
  /* Money lent and borrowed: capital, related companies, directors, the people the company owes, banks, hire purchase. What
     Dream Crafter was sent for its salaries is with the salaries (salary-payments.ts). */
  { id: 'loans', in: 'Add: Loans and related parties', out: 'Less: Loans and related parties', under: ['1', '305-H001', '36', '405-0001', '405-0002', '420-1', '45', '46', '495-'] },
  { total: 'net', label: 'Receipts less payments' },
];
/** The rows both have that the page has something of its own to say about, by their ids. */
export const LOANS = ['loans-in', 'loans-out'], BEFORE_LOANS = 'sum:before-loans', NET = 'sum:net';

/* ── The two ───────────────────────────────────────────────────────────── */

const COMPANY_PLAN: Plan = [
  { id: 'revenue', label: 'Revenue', under: [
    { id: 'airbnb', label: 'Airbnb income', under: ['550-', '520-0010', '470-', '472-', 'customers of rental'] },
    /* Rent that waits for the month it is for is rent received. */
    { id: 'rent', label: 'Long-term rental income', under: [RENT, RENT_AHEAD, '303-'] },
    /* What customers of a contract paid is on the customers' accounts, whatever it was for. */
    { id: 'renovation', label: 'Renovation income', under: ['30', '408-', '48', '50', '520-0020', 'customers of renovation'] },
    { id: 'cleaning', label: 'Cleaning income', under: ['570-', 'customers of cleaning'] },
    { id: 'other', label: 'Other', under: ['550-0090', '305-', 'customers of maintenance', 'customers of company', 'SALES'] },
  ] },
  { id: 'cost', label: 'Less: Cost of sales', under: [
    { id: 'airbnb', label: 'Airbnb cost', under: [
      { id: 'purchases', label: 'Purchases', under: ['640-', '650-0080'] },
      UTILITIES,
      { id: 'upkeep', label: 'Cleaning and maintenance', under: ['650-0040', '650-0050', '650-0060', '650-0110', 'suppliers of maintenance'] },
      '652-', '651-',
      { id: 'others', label: 'Others', under: ['650-', '653-', '660-', '605-', '630-', 'suppliers of rental'] },
    ] },
    RENOVATION,
    { id: 'cleaning', label: 'Cleaning cost', under: ['670-', 'suppliers of cleaning'] },
    { id: 'other', label: 'Other', under: ['604-', '601-0070', '640-0050', '650-0120', '690-', '410-0070', '320-', 'COST OF GOODS SOLD'] },
  ] },
  { total: 'gross', label: 'Gross profit' },
  { id: 'income', label: 'Add: Other income', under: ['800-', '810-', '550-0080', 'OTHER INCOMES', 'EXTRA-ORDINARY INCOME'] },
  less(SALARY), less(WAGES),
  { total: 'after-staff', label: 'Profit after staff cost' },
  less(SELLING), less(RUNNING),
  { total: 'before-directors', label: 'Net profit before directors' },
  less(DIRECTORS), less(EXCEPTIONAL), less(TAX),
  OPERATING,
  /* A unit we only manage: its rent is kept for the owner and passed on (scm/shared/unit-money.ts), and what an owner owes us
     or paid for us is settled with it. */
  { id: 'owners', label: 'Rent held for owners', under: [FOR_OWNERS, '405-0005', '305-0001'] },
  ...REST,
];

const RENTAL_PLAN: Plan = [
  /* With the rent of a unit we only manage, whole, as on the Unit report. */
  { id: 'income', label: 'Income', under: ['550-', '520-0010', '470-', '472-', RENT_AHEAD, '303-', FOR_OWNERS, 'customers of rental'] },
  /* The page's other deductions are charges, which nobody pays: what was paid for them is among the expenses. */
  { id: 'deductions', label: 'Less: Deductions', under: [{ id: 'cleaning', label: 'Cleaning', under: ['650-0040', '670-'] }, UTILITIES] },
  { total: 'net-income', label: 'Net income' },
  { id: 'owners', label: "Less: Owners' part", under: ['652-', '651-', 'rent passed on', '405-0005', '305-0001'] },
  { total: 'operator', label: 'Operator income' },
  { id: 'other-income', label: 'Add: Other income', under: ['800-', '810-', '550-0080', '550-0090', '570-', '30', '408-', '48', '50', '520-0020', 'SALES', 'OTHER INCOMES', 'EXTRA-ORDINARY INCOME'] },
  { id: 'expenses', label: 'Less: Expenses', under: [
    { id: 'airbnb', label: 'Airbnb cost', under: ['630-', '640-', '650-', '653-', '660-', '604-', '605-', '690-', '410-0070', '320-', 'suppliers of rental', 'COST OF GOODS SOLD'] },
    RENOVATION, SALARY, WAGES, SELLING, RUNNING, DIRECTORS, EXCEPTIONAL, TAX,
  ] },
  OPERATING,
  ...REST,
];

/* ── Placing an amount ─────────────────────────────────────────────────── */

/** A supplier's account, where what was bought is on the bills and not here: not the related companies' and the owners'. */
export const isSuppliers = (code: string): boolean => /^(?:400-|405-(?!000[1245]$))/.test(code);
/** Customers with no contract, and cards and online payments on their way to the bank. */
const isPaidIn = (code: string): boolean => /^(?:300|326|327)-/.test(code);
/** An account whose money goes by whose it is: a customers' or a suppliers', not a loan's or an owner's. */
export const isSomeones = (code: string): boolean => isSuppliers(code) || isPaidIn(code) || /^(?:30(?!5-H001$)|408-|48)/.test(code);

/** An amount to place. `code` null: paid to a supplier before the bill. `section`: its account's in the chart. `sen`: money in, or
    below zero money out. `passedOn`: rent paid to the owner of a unit we only manage. */
export type Money = { code: string | null; section: string; part: Part; sen: number; passedOn?: boolean };

/** What an amount is looked for by in a plan, until it is found. Money that says whose it is and not what it was for goes by its
    department: a customer's, and a supplier's with no bill to go by. */
function keysOf({ code, section, part, passedOn }: Money): string[] {
  if (code === null || isSuppliers(code)) return [`suppliers of ${part}`];
  if (isPaidIn(code)) return [`customers of ${part}`];
  return [...(passedOn ? ['rent passed on'] : []), code, section, 'any other'];
}

/** A row as the page prints it: `depth` 0 is a running total, 1 a group, and `parent` the heading a row is under. A heading's
    figure is its rows', a running total's that of every group above it. */
export type StatementRow = { id: string; parent: string | null; depth: number; kind: 'category' | 'row' | 'total'; label: string };
/** An account that has something under a heading, `at` its place there. `key`: what it is known by there. */
export type Placed = { heading: string; at: number; key: string; label: string };
export const rowId = (p: Pick<Placed, 'heading' | 'key'>): string => `${p.heading}/${p.key}`;

export type Statement = {
  /** The group the others are a share of, by its id. */
  revenue: string;
  headingOf: (a: Money) => Pick<Placed, 'heading' | 'at'>;
  /** The rows of the accounts there are, under their headings, with every running total. A heading with nothing is left out. */
  rows: (accounts: readonly Placed[]) => StatementRow[];
};

function statement(plan: Plan, revenue: string): Statement {
  type Slot = { fits: string; heading: string; at: number; paired: boolean };
  const slotsUnder = (under: Heading['under'], heading: string, paired: boolean): Slot[] =>
    under.flatMap((u, at) => (typeof u === 'string' ? [{ fits: u, heading, at, paired }] : slotsUnder(u.under, `${heading}/${u.id}`, paired)));
  const slots = plan.flatMap((g) => ('total' in g ? [] : slotsUnder(g.under, g.id, 'in' in g))).sort((a, b) => b.fits.length - a.fits.length);
  const slotOf = (key: string): Slot | undefined => slots.find(({ fits }) => (fits.startsWith('-') ? key.endsWith(fits) : key.startsWith(fits)));
  const groups = plan.flatMap((g): Array<Heading | Total> => ('in' in g ? [{ id: `${g.id}-in`, label: g.in, under: g.under }, { id: `${g.id}-out`, label: g.out, under: g.under }] : [g]));
  return {
    revenue,
    headingOf(a) {
      const { heading, at, paired } = keysOf(a).flatMap((key) => slotOf(key) ?? [])[0]!;
      return { heading: paired ? `${heading}-${a.sen < 0 ? 'out' : 'in'}` : heading, at };
    },
    rows(accounts) {
      const print = (h: Heading, id: string, parent: string | null, depth: number): StatementRow[] => {
        const own = accounts.filter((a) => a.heading === id).sort((a, b) => a.key.localeCompare(b.key));
        const under = h.under.flatMap((u, at): StatementRow[] => (typeof u === 'string'
          ? own.filter((a) => a.at === at).map((a) => ({ id: rowId(a), parent: id, depth: depth + 1, kind: 'row', label: a.label }))
          : print(u, `${id}/${u.id}`, id, depth + 1)));
        return under.length === 0 ? [] : [{ id, parent, depth, kind: 'category', label: h.label }, ...under];
      };
      return groups.flatMap((g): StatementRow[] => ('total' in g ? [{ id: `sum:${g.total}`, parent: null, depth: 0, kind: 'total', label: g.label }] : print(g, g.id, null, 1)));
    },
  };
}

export const COMPANY = statement(COMPANY_PLAN, 'revenue');
export const RENTAL = statement(RENTAL_PLAN, 'income');
/** A department's statement; null, the whole company's. */
export const statementOf = (part: Part | null): Statement => (part === 'rental' ? RENTAL : COMPANY);
