/** The words an owner sees for money, from the owner's own Owner Income Report (the printed two-page report the company
 *  sends every month), in one place. The statement generator's deduction rows and the statement screen read them from
 *  here; scripts/api-checks/statement-terms.mjs holds them to the report. Shared by the app and functions/ (like phone.ts). */

export const TERMS = {
  grossIncome: 'Gross Income',
  hospitalityIncome: 'Hospitality Income',
  monthlyRent: 'Monthly Rent',
  /** Our part of a managed unit's rent when its owner collects it (src/lib/managedRent.ts). */
  operatorShare: 'Operator Share',
  expenseDeduction: 'Expense Deduction',
  totalDeduction: 'Total Deduction',
  /** The report's line in full; `netIncome` is its short form (the year-to-date page's column). */
  netIncomeFull: 'Net Income Before Deduct Management Fees',
  netIncome: 'Net Income',
  toOperator: 'To Operator',
  fixedRent: 'Fixed Rent',
  topUp: 'Minimum Guarantee Top-up',
  /** A month imported from the owner workbook where the company paid more than the unit made, on a fixed-rent unit. */
  fixedRentTopUp: 'Fixed Rent Top-up',
  payoutBeforeAdjustment: 'Payout Before O2 Adjustment',
  adjustments: 'Owner Adjustments',
  netPayout: 'Net Payout to Owner',
  /** A month paid before Property OS with no breakdown: only what was paid is known. */
  payout: 'Payout to Owner',
  /** Year-to-date page columns. */
  ytdGross: 'Gross Income',
  ytdExpense: 'Expense Deduction',
  ytdGrossDeduction: 'Gross Deduction',
  ytdNet: 'Net Income',
} as const;

/** The report's deduction rows, in its order: [category, label, unit of measure]. */
export const DEDUCTION_TERMS = [
  ['cleaning_basic', 'Basic Cleaning Fee', 'sessions'],
  ['cleaning_deep', 'Deep Cleaning Fee', 'sessions'],
  ['electricity', 'Electricity Usage', 'months'],
  ['water', 'Water Usage', 'months'],
  ['internet', 'Wi-Fi Subscription Fee', 'months'],
  ['sewerage', 'IndahWater Usage', 'tasks'],
  ['additional', 'Additional Deduction', 'tasks'],
  ['misc', 'Miscellaneous Charges', 'services'],
] as const;

/** Deduction categories outside the report's rows: months imported from the owner workbook carry cleaning and
 *  utilities as one figure each. */
const OTHER_DEDUCTIONS: Record<string, string> = {
  cleaning: 'Cleaning Fee', housekeeping: 'Cleaning Fee', utilities: 'Utilities', other: 'Additional Deduction', maintenance: 'Additional Deduction',
};

/** Where a deduction sits on the report: its row order, then anything else (workbook cleaning, utilities). */
export function deductionRank(label: string): number {
  const i = DEDUCTION_TERMS.findIndex(d => d[1] === label);
  if (i >= 0) return i;
  const extra = ['Cleaning Fee', 'Utilities'].indexOf(label);
  return extra >= 0 ? extra + 0.5 : DEDUCTION_TERMS.length;
}

const pctText = (p: number) => `${Number(p.toFixed(2))}%`;

/** "15% To Operator"; just "To Operator" when the percentage is not known or differs between units. */
export const toOperator = (operatorPct?: number | null) => (operatorPct == null ? TERMS.toOperator : `${pctText(operatorPct)} ${TERMS.toOperator}`);

/** What a unit's income on a statement is: stays by the night; the month's rent from its tenant (a long-term let, a managed
 *  unit whose rent we collect); or our fee on a rent the owner collects. */
export type IncomeKind = 'stays' | 'rent' | 'fee';
/** Read from the unit's own lines, so a statement keeps the kind it was generated with. */
export function incomeKindOf(model: string | null | undefined, lines: readonly TermLine[]): IncomeKind {
  const has = (category: string) => lines.some(l => l.line_type === 'gross' && l.category === category);
  return has('rent_fee') ? 'fee' : model === 'long_term' || has('long_term_rent') ? 'rent' : 'stays';
}
/** The income row on the printed report. */
export const INCOME_TERM: Record<IncomeKind, string> = {
  stays: TERMS.hospitalityIncome, rent: `${TERMS.monthlyRent} (long-term tenant)`, fee: `${TERMS.operatorShare} of the Rent (collected by the owner)`,
};
/** The gross income row on the staff's screens. */
export const GROSS_TERM: Record<IncomeKind, string> = {
  stays: `${TERMS.grossIncome} (reservations)`, rent: `${TERMS.grossIncome} (monthly rent from tenant)`, fee: `${TERMS.grossIncome} (operator share, the owner collects the rent)`,
};
/** The operator's row: "15% To Operator". On a rent it is a % of the rent, not of the net income printed above it; our fee
 *  is all the operator's. */
export const operatorTerm = (kind: IncomeKind, operatorPct: number | null | undefined): string =>
  kind === 'fee' ? TERMS.toOperator : kind === 'rent' && operatorPct ? `${toOperator(operatorPct)} (of the rent)` : toOperator(operatorPct);

/** The operator's row over several units: what every one of them says, else "To Operator". */
export function operatorTermOf(units: readonly { kind: IncomeKind; pct: number | null | undefined }[]): string {
  const said = [...new Set(units.map(u => operatorTerm(u.kind, u.pct)))];
  return said.length === 1 ? said[0] : TERMS.toOperator;
}

const MODEL_NAME: Record<string, string> = {
  management: 'Profit share', management_guarantee: 'Profit share, minimum guarantee', management_yearly_guarantee: 'Profit share, yearly guarantee', grr: 'Guaranteed rent', master_lease: 'Master lease', long_term: 'Long-term let',
};
/** The kind of contract a unit is under, on the owner's all-units page. */
export function contractTerm(u: { model: string | null; basis: string; incomeKind: IncomeKind }): string {
  if (u.model === 'management' && u.incomeKind !== 'stays') return u.incomeKind === 'fee' ? 'Listing management, rent collected by the owner' : 'Listing management';
  return MODEL_NAME[u.model ?? (u.basis === 'share' ? 'management' : 'grr')] ?? String(u.model);
}

export function deductionTerm(category: string | null | undefined, description?: string | null): string {
  const hit = DEDUCTION_TERMS.find(d => d[0] === category);
  if (hit) return hit[1];
  if (category === 'other' && /miscellaneous/i.test(description ?? '')) return 'Miscellaneous Charges';
  return OTHER_DEDUCTIONS[category ?? 'other'] ?? 'Additional Deduction';
}

/** Words a statement line used to carry that are not for the owner: the import's source tag and the unit name
 *  glued to the front ("Regalia A33A-09 (1): Utilities (owner workbook)"). */
const SOURCE_TAG = /\s*\((?:owner workbook)(?:, no breakdown)?\)\s*$/i;
/** A reference nobody is to read: the import's source tag, or what the system finds a late change, an Unlock final or a
 *  balance carried on by (functions/_lib/ownerLocks.ts, src/lib/carryOver.ts). */
export const isSourceReference = (ref: string | null | undefined) => !!ref && /^(?:owner workbook$|(?:stage-lock|stage-lock-carried|final-unlock|carry):)/i.test(ref.trim());

export interface TermLine { line_type: string; category: string | null; description: string | null }

/** What a statement line is called, from what it is (type and category), never from free text that may carry the
 *  unit or the import's wording. Owner credits and charges keep their own words ("Maintenance fee Sep 26"). */
export function lineTerm(l: TermLine): string {
  const d = String(l.description ?? '');
  switch (l.line_type) {
    case 'gross': return l.category === 'long_term_rent' ? TERMS.monthlyRent : l.category === 'rent_fee' ? TERMS.operatorShare : TERMS.hospitalityIncome;
    case 'expense': return deductionTerm(l.category, d);
    case 'management_fee': {
      const m = /(\d+(?:\.\d+)?)%/.exec(d);
      return toOperator(m ? Number(m[1]) : null);
    }
    case 'adjustment':
      if (l.category === 'guarantee_top_up') return TERMS.topUp;
      if (l.category === 'fixed_rent') return TERMS.fixedRent;
      if (l.category === 'workbook_payout') return /fixed rent top-up/i.test(d) ? TERMS.fixedRentTopUp : /top-up/i.test(d) ? TERMS.topUp : TERMS.payout;
      return d.replace(/^O2:\s*/i, '') || 'Adjustment';
    default: return d;
  }
}

/** The second line under a term, when there is one worth showing: the stay (guest and dates) under Hospitality
 *  Income, the expense's own text under a deduction. Never the unit name (statements group by unit) or the import's tags. */
export function lineDetail(l: TermLine & { unitLabel?: string | null }): string | null {
  if (l.line_type === 'management_fee' || l.line_type === 'adjustment') return null;
  let d = String(l.description ?? '').trim();
  if (!d || SOURCE_TAG.test(d)) return null;
  if (l.unitLabel) {
    for (const sep of [' · ', ': ']) if (d.startsWith(`${l.unitLabel}${sep}`)) d = d.slice(l.unitLabel.length + sep.length);
  }
  const term = lineTerm(l);
  if (d.toLowerCase().startsWith(`${term.toLowerCase()} · `)) d = d.slice(term.length + 3);
  if (!d || d.toLowerCase() === term.toLowerCase() || /^miscellaneous charges/i.test(d) || /^monthly rent$/i.test(d)) return null;
  // A deduction whose own words are only its term (Charge owner's "Additional Deduction", 0444), deducted after its
  // month: "Late bill", not the term twice.
  if (d.toLowerCase() === `${term.toLowerCase()} (late bill)`) return 'Late bill';
  return d;
}
