import { useQueryClient } from "@tanstack/react-query";
import { useNotify } from "../vendor/scm/components/NotifyDialog";
import { usePrompt } from "../vendor/scm/components/PromptDialog";
import { useUpdateMfgSalesOrderHeader } from "../vendor/scm/lib/sales-order-queries";
import { rememberSoVersion, resolveLoadedSoVersion } from "../vendor/scm/lib/so-versioned-mutation";
import { normalizePhone } from "../vendor/shared/phone";

export interface DraftCustomer { doc_no: string; debtor_name: string | null; phone: string | null }

export function useCustomerForConfirm(): (draft: DraftCustomer) => Promise<boolean> {
  const queryClient = useQueryClient();
  const prompt = usePrompt();
  const notify = useNotify();
  const updateHeader = useUpdateMfgSalesOrderHeader();
  return async (draft) => {
    if ((draft.phone ?? "").trim()) return true;
    const typedName = await prompt({
      title: "Customer name", body: `${draft.doc_no} was saved without a phone number. Check the customer's name first.`,
      defaultValue: draft.debtor_name ?? "", confirmLabel: "Next",
      validate: (typed) => (typed.trim() ? null : "Enter the customer name."),
    });
    if (typedName === null) return false;
    const customerName = typedName.trim();
    const typedPhone = await prompt({
      title: `Phone for ${customerName}`, body: "The sales order needs a phone number to reach the customer.",
      placeholder: "e.g. 012-345 6789", confirmLabel: "Save and confirm",
      validate: (typed) => (normalizePhone(typed) ? null : "Enter a valid phone number."),
    });
    if (typedPhone === null) return false;
    try {
      const version = await resolveLoadedSoVersion(queryClient, draft.doc_no);
      const saved = await updateHeader.mutateAsync({
        docNo: draft.doc_no, version, debtorName: customerName, phone: normalizePhone(typedPhone) ?? typedPhone.trim(), recustomer: true,
      });
      rememberSoVersion(queryClient, draft.doc_no, saved.version);
      return true;
    } catch (error) {
      void notify({ title: "Customer not saved", body: error instanceof Error ? error.message : "The order is still a draft. Try again.", tone: "error" });
      return false;
    }
  };
}
