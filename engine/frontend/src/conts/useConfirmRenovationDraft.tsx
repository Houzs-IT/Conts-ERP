import { useRef } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useAskCustomer, type CustomerForSo } from "../pages/renovation/useAskCustomer";
import { useConfirm } from "../vendor/scm/components/ConfirmDialog";
import { useNotify } from "../vendor/scm/components/NotifyDialog";
import { SaveProblemsList } from "../vendor/scm/components/SaveProblemsList";
import { authedFetch, type SaveProblem } from "../vendor/scm/lib/authed-fetch";
import { useUpdateMfgSalesOrderHeader } from "../vendor/scm/lib/sales-order-queries";
import { rememberSoVersion, resolveLoadedSoVersion } from "../vendor/scm/lib/so-versioned-mutation";
import { confirmDraftQuestion } from "./newContract";
import { userErrorText } from "../lib/error-sentences";

export interface DraftToConfirm { doc_no: string; debtor_name: string | null; phone: string | null }

const NAME_FIELD = "Customer name";
const PHONE_FIELD = "Phone number";
const errorText = (error: unknown): string => (userErrorText(error, "The order is still a draft. Try again."));

export function useConfirmRenovationDraft(): (draft: DraftToConfirm) => Promise<boolean> {
  const queryClient = useQueryClient();
  const askConfirm = useConfirm();
  const askCustomer = useAskCustomer();
  const notify = useNotify();
  const updateHeader = useUpdateMfgSalesOrderHeader();
  const isRunning = useRef(false);

  const saveCustomer = async (docNo: string, { customerName, customerPhone }: CustomerForSo): Promise<boolean> => {
    try {
      const version = await resolveLoadedSoVersion(queryClient, docNo);
      const saved = await updateHeader.mutateAsync({ docNo, version, debtorName: customerName, phone: customerPhone || undefined, recustomer: true });
      rememberSoVersion(queryClient, docNo, saved.version);
      return true;
    } catch (error) {
      void notify({ title: "Customer not saved", body: errorText(error), tone: "error" });
      return false;
    }
  };

  const confirmDraft = async (draft: DraftToConfirm): Promise<boolean> => {
    let problems: SaveProblem[];
    try {
      ({ problems } = await authedFetch<{ problems: SaveProblem[] }>(`/mfg-sales-orders/${encodeURIComponent(draft.doc_no)}/confirm-problems`));
    } catch (error) {
      void notify({ title: "Could not check the order", body: errorText(error), tone: "error" });
      return false;
    }
    if (problems.some(({ field }) => field !== NAME_FIELD && field !== PHONE_FIELD)) {
      void notify({ title: `${draft.doc_no} is not ready to confirm`, body: <SaveProblemsList problems={problems} />, tone: "error" });
      return false;
    }
    if (!(await askConfirm(confirmDraftQuestion(draft.doc_no)))) return false;
    if (problems.length === 0) return true;
    const isPhoneMissing = problems.some(({ field }) => field === PHONE_FIELD);
    const saved = { customerName: draft.debtor_name ?? "", customerPhone: isPhoneMissing ? "" : draft.phone ?? "" };
    const customer = await askCustomer(saved, "Save and confirm", { canEditName: true });
    return customer !== null && saveCustomer(draft.doc_no, customer);
  };

  return async (draft) => {
    if (isRunning.current) return false;
    isRunning.current = true;
    try { return await confirmDraft(draft); } finally { isRunning.current = false; }
  };
}
