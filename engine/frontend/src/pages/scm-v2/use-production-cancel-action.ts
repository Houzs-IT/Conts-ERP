/* ----------------------------------------------------------------------------
   use-po-cancel-action — ask why, then cancel the Production Order.

   THE OWNER, 2026-09-09: 「Production Order cancelled 不需要审批，只需要 remark 原因取消」. So a
   Production Order cancel is one step again — no request, no approver, no waiting — but it
   may not happen silently: the reason is mandatory, the server refuses a cancel
   without one (400 `reason_required`, the guard in
   backend/src/scm/routes/document-cancel-routes.ts), and it is recorded in the
   cancellation ledger and on the Production Order's own history.

   ONE COPY OF THE WORDS, NOT FOUR. The Production Order has four Cancel controls — the read
   page, the editor, the list row menu and mobile — and what the buyer is told
   has to be the same sentence on all of them, or it stops being true somewhere.
   Sibling of use-so-cancel-action.ts, the Sales Order's own reason-only cancel.

   THE IN-APP usePrompt, NOT window.prompt — the lint gate refuses a native
   prompt in this tree, and a mandatory reason needs a real field.
   ---------------------------------------------------------------------------- */

import { usePrompt } from "../../vendor/scm/components/PromptDialog";
import { serviceNotify } from "../../vendor/scm/lib/dialog-service";
import {
  useCancelProductionOrder,
} from "../../vendor/scm/lib/production-order-queries";

export const MIN_PO_CANCEL_REASON = 5;

export const poCancelPrompt = (poNumber: string) => ({
  title: `Cancel Production Order ${poNumber}?`,
  body:
    "Say why this production order is being cancelled. " +
    "It is cancelled as soon as you confirm — no approval is needed — and this reason is kept on the Production Order.",
  placeholder: "e.g. supplier cannot meet the delivery date; re-ordering from another supplier",
  confirmLabel: "Cancel Production Order",
  multiline: true,
  validate: (v: string) =>
    v.trim().length < MIN_PO_CANCEL_REASON ? "Say why in a few words — this is what the next person reads." : null,
});

export function usePoCancelAction() {
  const prompt = usePrompt();
  const cancel = useCancelProductionOrder();
  const cancelPo = async (id: string, poNumber: string): Promise<boolean> => {
    const reason = await prompt(poCancelPrompt(poNumber));
    if (reason == null) return false;
    try {
      const done = await cancel.mutateAsync({ id, reason: reason.trim() });
      void serviceNotify({ title: `Production Order ${poNumber} cancelled`, body: done.warning ?? "It is cancelled." });
      return true;
    } catch (err) {
      void serviceNotify({
        title: "Could not cancel this Production Order",
        body: err instanceof Error ? err.message : "Something went wrong with this production order.",
        tone: "error",
      });
      return false;
    }
  };
  return { cancelPo, isPending: cancel.isPending };
}
