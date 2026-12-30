import { rm } from './format';
import { TERMS } from './statementTerms';

/** Owner statements not yet sent to their owner: drafts and final ones alike (walk W7-24: the header read "0 not yet sent"
 *  while all 3 statements were drafts, as it counted only final ones). The Dashboard's "ready to send" and the API's
 *  summary.notSent stay final only: those are the ones that can go out now. */
export const notYetSent = (p: { provisional: number; finalised: number }): number => p.provisional + p.finalised;

/** An owner adjustment with its sign, as the statement prints it: "− RM 1,395.00" or "+ RM 200.00". */
export const signedRm = (sen: number): string => `${sen < 0 ? '−' : '+'} ${rm(Math.abs(sen))}`;

/** A statement's money in one line, Owner Adjustments included when there are any, so a row that ends in RM 0.00 says
 *  what took the rest (net = income − operator share − deductions ± adjustments). */
export function statementLine(s: { grossBookingValue: number; managementFee: number; expensesTotal: number; adjustmentsTotal?: number }): string {
  const parts = [`Income ${rm(s.grossBookingValue)}`, `operator share ${rm(s.managementFee)}`, `deductions ${rm(s.expensesTotal)}`];
  if (s.adjustmentsTotal) parts.push(`${TERMS.adjustments.toLowerCase()} ${signedRm(s.adjustmentsTotal)}`);
  return parts.join(' · ');
}
