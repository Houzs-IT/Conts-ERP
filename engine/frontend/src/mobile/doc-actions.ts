export type ActVariant = "solid" | "outline" | "danger";

export type DocAction = {
  key: string;
  label: string;
  variant: ActVariant;
  request: { path: string; method: "PATCH" | "POST" | "DELETE"; body?: unknown };
  confirm?: { title: string; body?: string; confirmLabel: string };
  reasonPrompt?: ReasonPrompt;
  removes?: boolean;
};

export type ReasonPrompt = {
  title: string;
  body: string;
  placeholder: string;
  confirmLabel: string;
  minChars: number;
};

export const PO_CANCEL_PROMPT: ReasonPrompt = {
  title: "Cancel this purchase order?",
  body: "Say why. It is cancelled as soon as you confirm — no approval is needed — and this reason is kept on the PO. Its sales-order lines go back to the picker.",
  placeholder: "e.g. supplier cannot meet the delivery date",
  confirmLabel: "Cancel PO",
  minChars: 5,
};

export const DO_CANCEL_PROMPT: ReasonPrompt = {
  title: "Cancel this delivery order?",
  body: "Say why. It is cancelled as soon as you confirm — no approval is needed: its stock goes back and its lines are released to the Sales Order. A cancelled delivery order cannot be reactivated, and this reason is kept on its History.",
  placeholder: "e.g. customer postponed the delivery",
  confirmLabel: "Cancel DO",
  minChars: 5,
};

export async function askActionReason(
  action: DocAction,
  prompt: (opts: {
    title: string; body: string; placeholder: string; confirmLabel: string;
    multiline: boolean; validate: (v: string) => string | null;
  }) => Promise<string | null>,
): Promise<DocAction | null> {
  const p = action.reasonPrompt;
  if (!p) return action;
  const reason = await prompt({
    title: p.title,
    body: p.body,
    placeholder: p.placeholder,
    confirmLabel: p.confirmLabel,
    multiline: true,
    validate: (v: string) => (v.trim().length < p.minChars ? "Say why in a few words — this is what the next person reads." : null),
  });
  if (reason == null) return null;
  const body = action.request.body;
  const carried = typeof body === "object" && body !== null ? (body as Record<string, unknown>) : {};
  return { ...action, request: { ...action.request, body: { ...carried, reason: reason.trim() } } };
}
