import { usePrompt } from "../../vendor/scm/components/PromptDialog";
import { useConfirm } from "../../vendor/scm/components/ConfirmDialog";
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
  const askConfirm = useConfirm();
  const updateStatus = useUpdateMfgSalesOrderStatus();
  const askReason = async (docNo: string, expectedStatus: string | null): Promise<string | null | undefined> => {
    if (expectedStatus?.toUpperCase() !== "DRAFT") return prompt(soCancelPrompt(docNo));
    const isConfirmed = await askConfirm({ title: `Cancel draft ${docNo}?`, body: "This draft was never confirmed, so no reason is needed.", confirmLabel: "Cancel draft", danger: true });
    return isConfirmed ? undefined : null;
  };
  const cancelSo = async (docNo: string, expectedStatus: string | null): Promise<boolean> => {
    const reason = await askReason(docNo, expectedStatus);
    if (reason === null) return false;
    try {
      await updateStatus.mutateAsync({ docNo, status: "CANCELLED", expectedStatus, reason: reason?.trim() });
      void serviceNotify({ title: `${docNo} cancelled`, body: "The reason is kept on the order." });
      return true;
    } catch {
      // useUpdateMfgSalesOrderStatus.onError already tells the person why the server refused.
      return false;
    }
  };
  return { cancelSo, isPending: updateStatus.isPending };
}
