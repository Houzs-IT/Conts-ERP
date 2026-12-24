export type ProjectStatus = "confirmed" | "pending" | "cancelled";

export const PROJECT_STATUS_OPTIONS: Array<{ value: ProjectStatus; label: string }> = [
  { value: "confirmed", label: "Confirmed" },
  { value: "pending", label: "Pending" },
  { value: "cancelled", label: "Cancelled" },
];

export const PAYMENT_PILL_OPTIONS: Record<string, Array<[string, string]>> = {
  rental_payment: [["none", "N/A"], ["unpaid", "Pending"], ["fully_paid", "Fully paid"]],
  deposit: [["none", "N/A"], ["unpaid", "Pending"], ["refunded", "Refunded"]],
};

export function paymentPillOptions(pillKind: string | null | undefined): Array<[string, string]> {
  return pillKind === "rental_payment"
    ? PAYMENT_PILL_OPTIONS.rental_payment
    : PAYMENT_PILL_OPTIONS.deposit;
}
