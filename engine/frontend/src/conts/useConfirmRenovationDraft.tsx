import { useRef } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { customerPhoneForSo } from "../pages/renovation/customerPhoneForSo";
import { inputCls } from "../pages/renovation/shared";
import { useConfirm } from "../vendor/scm/components/ConfirmDialog";
import { useNotify } from "../vendor/scm/components/NotifyDialog";
import { PhoneInput } from "../vendor/scm/components/PhoneInput";
import { usePrompt } from "../vendor/scm/components/PromptDialog";
import { SaveProblemsList } from "../vendor/scm/components/SaveProblemsList";
import { authedFetch, type SaveProblem } from "../vendor/scm/lib/authed-fetch";
import { useUpdateMfgSalesOrderHeader } from "../vendor/scm/lib/sales-order-queries";
import { rememberSoVersion, resolveLoadedSoVersion } from "../vendor/scm/lib/so-versioned-mutation";
import { confirmDraftQuestion } from "./newContract";

export interface DraftToConfirm { doc_no: string; debtor_name: string | null; phone: string | null }

const NAME_FIELD = "Customer name";
const PHONE_FIELD = "Phone number";
const errorText = (error: unknown): string => (error instanceof Error ? error.message : "The order is still a draft. Try again.");

export function useConfirmRenovationDraft(): (draft: DraftToConfirm) => Promise<boolean> {
  const queryClient = useQueryClient();
  const askConfirm = useConfirm();
  const prompt = usePrompt();
  const notify = useNotify();
  const updateHeader = useUpdateMfgSalesOrderHeader();
  const isRunning = useRef(false);

  const askCustomer = async (draft: DraftToConfirm, isPhoneMissing: boolean): Promise<{ customerName: string; phone: string | undefined } | null> => {
    const typedName = await prompt({
      title: "Customer name", body: `${draft.doc_no} needs its customer before it can be confirmed.`,
      defaultValue: draft.debtor_name ?? "", confirmLabel: isPhoneMissing ? "Next" : "Save and confirm",
      validate: (typed) => (typed.trim() ? null : "Enter the customer name."),
    });
    if (typedName === null) return null;
    const customerName = typedName.trim();
    if (!isPhoneMissing) return { customerName, phone: draft.phone ?? undefined };
    const typedPhone = await prompt({
      title: `Phone for ${customerName}`, body: "The sales order needs a phone number to reach the customer.", confirmLabel: "Save and confirm",
      validate: (typed) => (customerPhoneForSo(typed) ? null : "Enter a valid phone number."),
      renderField: ({ value, onChange }) => <PhoneInput className={inputCls} value={value} onChange={onChange} aria-label="Phone" />,
    });
    return typedPhone === null ? null : { customerName, phone: customerPhoneForSo(typedPhone) ?? typedPhone };
  };

  const saveCustomer = async (docNo: string, { customerName, phone }: { customerName: string; phone: string | undefined }): Promise<boolean> => {
    try {
      const version = await resolveLoadedSoVersion(queryClient, docNo);
      const saved = await updateHeader.mutateAsync({ docNo, version, debtorName: customerName, phone, recustomer: true });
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
    const customer = await askCustomer(draft, problems.some(({ field }) => field === PHONE_FIELD));
    return customer !== null && saveCustomer(draft.doc_no, customer);
  };

  return async (draft) => {
    if (isRunning.current) return false;
    isRunning.current = true;
    try { return await confirmDraft(draft); } finally { isRunning.current = false; }
  };
}
