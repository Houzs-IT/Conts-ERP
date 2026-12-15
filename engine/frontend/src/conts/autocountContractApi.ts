// Conts only (not part of Houzs's code): talking to /accounting/renovation-opening/autocount-contract (backend
// acc/reno-autocount-contract.ts): a renovation contract AutoCount booked before go-live and entered again after it,
// handed back to AutoCount's figures. A dry run first; then the same request applies.
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { authedFetch } from "../vendor/scm/lib/authed-fetch";

export type AutocountContractInput = { soDocNo: string; autocountDebtorCode: string; advanceAccountCode: string; billedBeforeGoLiveSen: number };
export type ContractJournal = { jeId: string; jeNo: string; sourceType: string; sourceDocNo: string; entryDate: string; advanceSen: number };
export type CustomerMerge = {
  from: string; to: string; date: string; moves: { accountCode: string; balanceSen: number }[];
  orders: string[]; invoices: string[]; credits: number; done: boolean; jeNo?: string | null;
};
export type AutocountContractPreview = {
  soDocNo: string;
  customer: { code: string; name: string | null };
  contractSen: number;
  current: { advanceAccountCode: string | null; goLiveContractSen: number | null; billedBeforeGoLiveSen: number };
  reverse: ContractJournal[];
  merge: CustomerMerge | null;
  problems: string[];
};
export type AutocountContractApplied = { ok: true; reversed: Array<{ jeNo: string; contraJeNo: string | null }>; merge: CustomerMerge | null };

const PATH = "/accounting/renovation-opening/autocount-contract";

export const useAutocountContractCheck = () => useMutation({
  mutationFn: (input: AutocountContractInput) =>
    authedFetch<{ ok: true; preview: AutocountContractPreview }>(PATH, { method: "POST", body: JSON.stringify({ ...input, dryRun: true }) }),
});

/** Apply reverses the contract's journals and merges the customer: the contract screens read again. */
export const useAutocountContractApply = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: AutocountContractInput) => authedFetch<AutocountContractApplied>(PATH, { method: "POST", body: JSON.stringify(input) }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ["reno"] }); },
  });
};
