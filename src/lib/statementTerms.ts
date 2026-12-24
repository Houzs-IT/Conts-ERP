export const TERMS = {
  grossIncome: 'Gross Income',
  hospitalityIncome: 'Hospitality Income',
  monthlyRent: 'Monthly Rent',
  operatorShare: 'Operator Share',
  expenseDeduction: 'Expense Deduction',
  totalDeduction: 'Total Deduction',
  netIncomeFull: 'Net Income Before Deduct Management Fees',
  netIncome: 'Net Income',
  toOperator: 'To Operator',
  fixedRent: 'Fixed Rent',
  topUp: 'Minimum Guarantee Top-up',
  fixedRentTopUp: 'Fixed Rent Top-up',
  payoutBeforeAdjustment: 'Payout Before O2 Adjustment',
  adjustments: 'Owner Adjustments',
  netPayout: 'Net Payout to Owner',
  payout: 'Payout to Owner',
  ytdGross: 'Gross Income',
  ytdExpense: 'Expense Deduction',
  ytdGrossDeduction: 'Gross Deduction',
  ytdNet: 'Net Income',
} as const;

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

const OTHER_DEDUCTIONS: Record<string, string> = {
  cleaning: 'Cleaning Fee', housekeeping: 'Cleaning Fee', utilities: 'Utilities', other: 'Additional Deduction', maintenance: 'Additional Deduction',
};

export function deductionRank(label: string): number {
  const i = DEDUCTION_TERMS.findIndex(d => d[1] === label);
  if (i >= 0) return i;
  const extra = ['Cleaning Fee', 'Utilities'].indexOf(label);
  return extra >= 0 ? extra + 0.5 : DEDUCTION_TERMS.length;
}

const pctText = (p: number) => `${Number(p.toFixed(2))}%`;

export const toOperator = (operatorPct?: number | null) => (operatorPct == null ? TERMS.toOperator : `${pctText(operatorPct)} ${TERMS.toOperator}`);

export type IncomeKind = 'stays' | 'rent' | 'fee';
export function incomeKindOf(model: string | null | undefined, lines: readonly TermLine[]): IncomeKind {
  const has = (category: string) => lines.some(l => l.line_type === 'gross' && l.category === category);
  return has('rent_fee') ? 'fee' : model === 'long_term' || has('long_term_rent') ? 'rent' : 'stays';
}
export const INCOME_TERM: Record<IncomeKind, string> = {
  stays: TERMS.hospitalityIncome, rent: `${TERMS.monthlyRent} (long-term tenant)`, fee: `${TERMS.operatorShare} of the Rent (collected by the owner)`,
};
export const GROSS_TERM: Record<IncomeKind, string> = {
  stays: `${TERMS.grossIncome} (reservations)`, rent: `${TERMS.grossIncome} (monthly rent from tenant)`, fee: `${TERMS.grossIncome} (operator share, the owner collects the rent)`,
};
export const operatorTerm = (kind: IncomeKind, operatorPct: number | null | undefined): string =>
  kind === 'fee' ? TERMS.toOperator : kind === 'rent' && operatorPct ? `${toOperator(operatorPct)} (of the rent)` : toOperator(operatorPct);

export function operatorTermOf(units: readonly { kind: IncomeKind; pct: number | null | undefined }[]): string {
  const said = [...new Set(units.map(u => operatorTerm(u.kind, u.pct)))];
  return said.length === 1 ? said[0] : TERMS.toOperator;
}

const MODEL_NAME: Record<string, string> = {
  management: 'Profit share', management_guarantee: 'Profit share, minimum guarantee', management_yearly_guarantee: 'Profit share, yearly guarantee', grr: 'Guaranteed rent', master_lease: 'Master lease', long_term: 'Long-term let',
};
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

const SOURCE_TAG = /\s*\((?:owner workbook)(?:, no breakdown)?\)\s*$/i;
export const isSourceReference = (ref: string | null | undefined) => !!ref && /^owner workbook$/i.test(ref.trim());

export interface TermLine { line_type: string; category: string | null; description: string | null }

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
  if (d.toLowerCase() === `${term.toLowerCase()} (late bill)`) return 'Late bill';
  return d;
}
