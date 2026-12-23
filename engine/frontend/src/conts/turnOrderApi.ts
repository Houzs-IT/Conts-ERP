// Conts only (not part of Houzs's code): talking to /renovation/sales-orders/:docNo/turn-into-contract (backend
// scm/lib/renovation-from-order): an ordinary sales order turned into the renovation contract it should have been (owner,
// 19 Dec 2026). A dry run says what would happen and what stops it; the same request then does it.
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { renoSend, useRenoMutation, type ContractPosting } from "../lib/renovation/api";

/** What finance chooses: AutoCount's accounts for the job (null opens the project's own) and what it collected. */
export type TurnChoice = { customerCode: string | null; advanceAccountCode: string | null; receivedSen: number | null };
export type NamedAccount = { code: string; name: string };
export type TurnPayment = {
  id: string; paidOn: string; amountSen: number; receiptNo: string | null; jeNo: string | null; partyCode: string | null; partyName: string | null; bankMatched: boolean;
  /** kept: already on this customer; move: booked on another; book: confirmed and never booked; waiting: not confirmed. */
  step: "kept" | "move" | "book" | "waiting";
};
export type TurnPreview = {
  soDocNo: string; version: number; soDate: string; turned: boolean;
  customerName: string; building: string; unitNo: string; projectName: string; brand: string | null;
  control: string | null; advanceParent: string;
  contractSen: number; areas: Array<{ heading: string; lines: number }>; instalments: Array<{ label: string; pctBp: number }>;
  account: { code: string; name: string | null } | null;
  customer: { code: string | null; name: string }; advance: { code: string | null; name: string };
  suggestions: { customers: NamedAccount[]; advances: NamedAccount[] };
  recordedReceivedSen: number | null;
  autocount: { receivedSen: number; owedSen: number; bookedSen: number; advanceSen: number; incomeSen: number } | null;
  posts: { how: "signed" | "difference" | "nothing"; amountSen: number; date: string } | null;
  payments: TurnPayment[];
  problems: string[];
};
export type RebookedPayment = {
  paymentId: string; amountSen: number; status: "kept" | "moved" | "booked" | "waiting" | "not_booked" | "failed"; jeNo: string | null; reason?: string;
};
export type TurnResult = {
  ok: true; soDocNo: string;
  payments: { ok: true; payments: RebookedPayment[] } | { ok: false; reason: string };
  posting: ContractPosting;
};

const path = (docNo: string): string => `/sales-orders/${encodeURIComponent(docNo)}/turn-into-contract`;
/** Read again once an order is a contract: its History, the orders list and the two lists of accounts. */
export const CONTRACT_TOUCHED = ["mfg-sales-order-audit-log", "mfg-sales-orders-paged", "conts-debtors", "accounts"];

export const useTurnPreview = (docNo: string, choice: TurnChoice, enabled: boolean) => useQuery({
  queryKey: ["reno", "turn-order", docNo, choice],
  queryFn: () => renoSend<{ ok: true; preview: TurnPreview }>(path(docNo), "POST", { ...choice, dryRun: true }),
  enabled,
  placeholderData: keepPreviousData,
  staleTime: 0,
  retry: false,
});

export function useTurnOrder(docNo: string) {
  const qc = useQueryClient();
  return useRenoMutation(async (v: TurnChoice & { version: number }) => {
    const done = await renoSend<TurnResult>(path(docNo), "POST", v);
    for (const key of CONTRACT_TOUCHED) void qc.invalidateQueries({ queryKey: [key] });
    return done;
  });
}
