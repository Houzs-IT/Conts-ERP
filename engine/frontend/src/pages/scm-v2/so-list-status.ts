export type StatusTab =
  | "all"
  | "draft"
  | "contract"
  | "in_progress"
  | "completed"
  | "closed"
  | "on_hold"
  | "cancelled"
  | "other";


export const SO_STATUS_TABS: Array<{ value: StatusTab; label: string }> = [
  { value: "all", label: "All" },
  { value: "draft", label: "Draft" },
  { value: "contract", label: "Contract" },
  { value: "in_progress", label: "In Progress" },
  { value: "completed", label: "Completed" },
  { value: "closed", label: "Closed" },
  { value: "on_hold", label: "On Hold" },
  { value: "cancelled", label: "Cancelled" },
];

const STAGE_OF_OLD_TAB: Record<string, StatusTab> = {
  confirmed: "contract",
  reno_confirmed: "contract",
  reno_in_progress: "in_progress",
  in_production: "in_progress",
  ready_to_ship: "in_progress",
  reno_completed: "completed",
  delivered: "completed",
  invoiced: "completed",
};

export const soStatusTabOf = (raw: string | null): StatusTab => {
  const v = raw ?? "all";
  return STAGE_OF_OLD_TAB[v] ?? (v as StatusTab);
};


const STATUS_TONE: Record<string, { tone: "success" | "warning" | "error" | "neutral"; label: string }> = {
  draft: { tone: "warning", label: "Draft" },
  confirmed: { tone: "success", label: "Submitted" },
  cancelled: { tone: "error", label: "Cancelled" },
  cancel: { tone: "error", label: "Cancelled" },
  invoiced: { tone: "success", label: "Invoiced" },
  delivered: { tone: "success", label: "Delivered" },
  completed: { tone: "success", label: "Completed" },
  closed: { tone: "neutral", label: "Closed" },
  in_production: { tone: "warning", label: "In Production" },
  ready_to_ship: { tone: "success", label: "Ready to Ship" },
  shipped: { tone: "success", label: "Shipped" },
  on_hold: { tone: "warning", label: "On Hold" },
  reno_confirmed: { tone: "neutral", label: "Contract confirmed" },
  reno_in_progress: { tone: "warning", label: "Works in progress" },
  reno_completed: { tone: "success", label: "Works completed" },
};

export const statusFor = (
  s: string | null | undefined,
): { tone: "success" | "warning" | "error" | "neutral"; label: string } =>
  STATUS_TONE[(s ?? "").toLowerCase()] ?? { tone: "neutral", label: s || "—" };

export type SoRowStatusFields = {
  status: string;
  delivery_state?: "none" | "partial" | "full" | null;
  lifecycle_state?: "none" | "delivered" | "invoiced" | "returned" | null;
};

export type SoRowStatus = {
  tone: "success" | "warning" | "error" | "neutral";
  label: string;
  storedLabel: string | null;
};

export function soRowStatus(
  row: SoRowStatusFields,
  derive: (
    status: string,
    deliveryState: "none" | "partial" | "full" | undefined,
    lifecycleState?: "none" | "delivered" | "invoiced" | "returned",
  ) => { label: string | null; classKey: string },
): SoRowStatus {
  const stored = statusFor(row.status);
  const d = derive(
    row.status,
    row.delivery_state ?? undefined,
    row.lifecycle_state ?? undefined,
  );
  if (!d.label) return { tone: stored.tone, label: stored.label, storedLabel: null };
  const tone = statusFor(d.classKey).tone;
  return {
    tone,
    label: d.label,
    storedLabel: d.label === stored.label ? null : stored.label,
  };
}
