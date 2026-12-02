import { usePrompt } from "../../vendor/scm/components/PromptDialog";
import { serviceNotify } from "../../vendor/scm/lib/dialog-service";
import { useUpdateMfgSalesOrderStatus } from "../../vendor/scm/lib/sales-order-queries";

export const MIN_SO_CANCEL_REASON = 5;

export const soCancelPrompt = (docNo: string) => ({
  title: `Cancel ${docNo}?`,
  body:
    "Say why this sales order is being cancelled. " +
    "It is cancelled as soon as you confirm, no approval is needed, and this reason is kept on the order.",
  placeholder: "e.g. customer cancelled the order and asked for a refund",
  confirmLabel: "Cancel order",
  multiline: true,
  validate: (reason: string) =>
    reason.trim().length < MIN_SO_CANCEL_REASON ? "Say why in a few words, this is what the next person reads." : null,
});

export function useSoCancelAction() {
  const prompt = usePrompt();
  const updateStatus = useUpdateMfgSalesOrderStatus();
  const cancelSo = async (docNo: string, expectedStatus: string | null): Promise<boolean> => {
    const reason = await prompt(soCancelPrompt(docNo));
    if (reason == null) return false;
    try {
      await updateStatus.mutateAsync({ docNo, status: "CANCELLED", expectedStatus, reason: reason.trim() });
      void serviceNotify({ title: `${docNo} cancelled`, body: "The reason is kept on the order." });
      return true;
    } catch {
      // useUpdateMfgSalesOrderStatus.onError already tells the person why the server refused.
      return false;
    }
  };
  return { cancelSo, isPending: updateStatus.isPending };
}
