// Conts only: the renovation project status table (SOP 4.2.3; backend acc/reno-projects.ts, GET /accounting/reno-projects).
// Management only: completion revenue is never in the books.
import { useQuery } from "@tanstack/react-query";
import { authedFetch } from "../vendor/scm/lib/authed-fetch";

export type RenoProjectRow = {
  soDocNo: string; projectId: number | null; projectName: string; projectCode: string | null; customerCode: string | null; customerName: string;
  salesperson: string | null; brand: string | null; kind: "RENOVATION" | "INHOUSE_RENOVATION"; status: string; stage: string | null;
  handoverDate: string | null; delayed: boolean; handedOver: boolean;
  contractSen: number; voSen: number; revisedContractSen: number;
  receivedSen: number; outstandingSen: number; collectedBp: number | null;
  nextInstalment: { seq: number; label: string; amountSen: number; trigger: string } | null;
  gapsByInvoiceDays: Array<number | null>; gapsByPaymentDays: Array<number | null>;
  invoicedSen: number; advanceLeftSen: number; completionBp: number; earnedSen: number; differenceSen: number;
  expectedCostSen: number; costSpentSen: number; orderedNotBilledSen: number; remainingCostSen: number; owedToSuppliersSen: number;
  overBudget: boolean; lossExpected: boolean; goliveCostMissing: boolean;
  expectedGpBp: number | null; gpToDateBp: number | null;
  workAheadOfMoney: boolean;
  /** SOP 4.2.2: the close-out check of a handed-over project; null before handover. */
  closeOut: CloseOut | null;
};
export type CloseOutCheck = { key: "billed" | "suppliers" | "deposit" | "advance"; ok: boolean | null; text: string };
export type CloseOut = { closed: boolean; checks: CloseOutCheck[] };

export const useRenoProjects = (asOf: string) => useQuery({
  queryKey: ["conts-reno-projects", asOf],
  queryFn: () => authedFetch<{ asOf: string; rows: RenoProjectRow[] }>(`/accounting/reno-projects?asOf=${encodeURIComponent(asOf)}`),
  staleTime: 60_000,
});

/** Completion % as the table shows it: none while the expected cost is 0, since there is nothing to measure the work
 *  against (walk W6-21, 26 Dec 2026: a project still in design read 100.0%). Earned is not changed by this. */
export const completionShown = (r: Pick<RenoProjectRow, "completionBp" | "expectedCostSen">): number | null =>
  (r.expectedCostSen > 0 ? r.completionBp : null);

/** What is left of the expected cost: below zero, more is spent than expected (owner, 21 Dec 2026). */
export const costLeftSen = (r: RenoProjectRow): number => r.expectedCostSen - r.costSpentSen;
/** The two margins in RM, beside their percentages expectedGpBp and gpToDateBp, and null where those are: before anything
 *  is invoiced there is no margin to date, and the cost alone would read as a loss. */
export const expectedGpSen = (r: RenoProjectRow): number | null => (r.expectedGpBp == null ? null : r.revisedContractSen - r.expectedCostSen);
export const gpToDateSen = (r: RenoProjectRow): number | null => (r.gpToDateBp == null ? null : r.invoicedSen - r.costSpentSen);

/** The alerts a row raises, in plain words (SOP 4.2.1, 4.2.3). */
export function alertsOf(r: RenoProjectRow): string[] {
  const out: string[] = [];
  if (r.overBudget) out.push("Over budget");
  if (r.lossExpected) out.push("Loss expected");
  if (r.workAheadOfMoney) out.push("Work ahead of money");
  if (r.goliveCostMissing) out.push("Cost before go-live not entered");
  if (r.delayed) out.push("Delayed");
  if (r.closeOut && !r.closeOut.closed) out.push("Not closed");
  return out;
}

/** The KPI row, worked out once from the rows the table shows. */
export function kpisOf(rows: RenoProjectRow[]): { revisedSen: number; invoicedSen: number; earnedSen: number; overBudget: number } {
  return rows.reduce((k, r) => ({
    revisedSen: k.revisedSen + r.revisedContractSen, invoicedSen: k.invoicedSen + r.invoicedSen,
    earnedSen: k.earnedSen + r.earnedSen, overBudget: k.overBudget + (r.overBudget ? 1 : 0),
  }), { revisedSen: 0, invoicedSen: 0, earnedSen: 0, overBudget: 0 });
}
