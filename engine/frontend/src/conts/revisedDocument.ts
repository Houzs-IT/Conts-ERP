// Conts only (not part of Houzs's code): the sums of the Revised documents dialog (RevisedDocuments.tsx). The engine
// checks the same again when it is accepted (conts/request-revision-finance.ts).
import { fmtSenPlain } from "../vendor/shared/format";

/** One item, on the old paper and on the new one. */
export type RevisedRow = { description: string; oldSen: number; newSen: number; accountCode: string | null };

export const stateOf = (r: RevisedRow): "Same" | "Added" | "Removed" | "Changed" => (r.newSen === r.oldSen ? "Same" : r.oldSen === 0 ? "Added" : r.newSen === 0 ? "Removed" : "Changed");
export const changedRows = <R extends RevisedRow>(rows: readonly R[]): R[] => rows.filter((r) => r.newSen !== r.oldSen);
export const addsUp = (rows: readonly RevisedRow[]) => ({ oldSen: rows.reduce((n, r) => n + r.oldSen, 0), newSen: rows.reduce((n, r) => n + r.newSen, 0) });

/** Why it cannot be accepted yet, or null. */
export function whyNot(rows: readonly RevisedRow[], oldTotalSen: number, newTotalSen: number): string | null {
  if (newTotalSen <= 0) return "Enter the new total.";
  if (newTotalSen === oldTotalSen) return `The total is still RM ${fmtSenPlain(oldTotalSen)}, so there is nothing to change.`;
  const sums = addsUp(rows), changed = changedRows(rows);
  if (sums.oldSen !== oldTotalSen) return "The old lines do not add up to the old total. Correct them above.";
  if (sums.newSen !== newTotalSen) return "The new lines do not add up to the new total. Correct them above.";
  if (changed.some((r) => !r.description.trim())) return "Give every changed line a description.";
  const open = changed.filter((r) => !r.accountCode).length;
  return open ? `Choose the account for ${open} line${open > 1 ? "s" : ""}.` : null;
}
