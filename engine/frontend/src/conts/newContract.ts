import type { QueryClient } from "@tanstack/react-query";
import { contractPostingWarning, type ContractPosting } from "../lib/renovation/api";
import type { ConfirmOpts } from "../vendor/scm/lib/dialog-service";
import type { NotifyOpts } from "../vendor/scm/components/NotifyDialog";
import { CONTRACT_TOUCHED, type TurnResult } from "./turnOrderApi";

export type ContractOutcome = { signed: true; payments: TurnResult["payments"]; posting: ContractPosting } | { signed: false; reason: string };

export const confirmDraftQuestion = (what: string): ConfirmOpts => ({
  title: `Confirm ${what}?`,
  body: "A confirmed order is its project's contract: it takes its own customer and advance accounts and goes into the ledger. It cannot go back to a draft. Changes to its lines after that are saved as a variation order.",
  confirmLabel: "Confirm Order",
});

export function contractNotice(docNo: string, outcome: ContractOutcome | undefined): NotifyOpts | null {
  if (!outcome) return null;
  if (!outcome.signed) {
    return { title: `${docNo} is saved, but it is not a contract yet`, body: `${outcome.reason} Finance can finish it with "Turn into contract" on the order.` };
  }
  const isBooked = outcome.payments.ok && !outcome.payments.payments.some((p) => p.status === "failed" || p.status === "not_booked");
  const left = [contractPostingWarning(outcome.posting), isBooked ? null : 'Its payments are not all booked yet. Finance can finish them with "Finish payments" on the order.'].filter(Boolean);
  return left.length > 0 ? { title: `${docNo} is a contract, but part of it is not in the ledger yet`, body: left.join("\n"), tone: "error" } : null;
}

export function refreshAfterContract(qc: QueryClient, outcome: ContractOutcome | undefined): void {
  if (!outcome) return;
  for (const key of ["reno", "renovation-so-billing", ...CONTRACT_TOUCHED]) void qc.invalidateQueries({ queryKey: [key] });
}
