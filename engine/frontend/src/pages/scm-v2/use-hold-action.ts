import { useConfirm } from "../../vendor/scm/components/ConfirmDialog";
import { useSetDocumentHold, type HoldDocType } from "../../vendor/scm/lib/document-hold-queries";

type HoldPrompt = { noun: string };

const PROMPTS: Record<HoldDocType, HoldPrompt> = {
  so:  { noun: "sales order" },
  po:  { noun: "purchase order" },
  pro: { noun: "production order" },
  grn: { noun: "goods received note" },
  pi:  { noun: "purchase invoice" },
  do:  { noun: "delivery order" },
};

export function useHoldAction(docType: HoldDocType) {
  const setHold = useSetDocumentHold(docType);
  const askConfirm = useConfirm();
  const { noun } = PROMPTS[docType];
  return async (key: string, docNumber: string, onHold: boolean) => {
    if (!(await askConfirm(holdPrompt(`${noun} ${docNumber}`, onHold)))) return;
    setHold.mutate({ key, onHold });
  };
}

export const holdPrompt = (docNumber: string, onHold: boolean) => ({
  title: onHold ? `Put ${docNumber} on hold?` : `Take ${docNumber} off hold?`,
  body: onHold
    ? "The order keeps its current status. It is marked so everyone can see it is paused."
    : "The hold marker is removed. The order was never moved, so it carries on from where it is.",
  confirmLabel: onHold ? "Put On Hold" : "Take Off Hold",
});
