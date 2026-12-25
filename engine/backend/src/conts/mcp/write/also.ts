/**
 * What else a change does by itself, one short sentence each. Every line was read from the handler that does the work,
 * and is said only when this change causes it (it often depends on the status before and after). Keyed like titles.ts.
 */
import { DO_SHIPPED_STATES } from "../../../scm/shared/do-shipped-states";
import { fieldOf } from "./words";

type Line = string | false;
type Effect = (sent: unknown, before: unknown) => Line[];

const up = (record: unknown, key: string): string => String(fieldOf(record, key).value ?? "").toUpperCase();
const AUTOCOUNT_NEW = "It is queued for AutoCount, when AutoCount sending is switched on.";
const AUTOCOUNT_CANCEL = "The cancellation is queued for AutoCount, when AutoCount sending is switched on.";
const SHIPPED = (s: string) => (DO_SHIPPED_STATES as readonly string[]).includes(s);
const PV_POSTED: Effect = () => ["The payment is posted to the accounts."];

export const EFFECTS: Readonly<Partial<Record<string, Effect>>> = {
  "PATCH /api/scm/grns/:id/post": () => ["Stock comes into the warehouse, except for goods received at a customer's unit.", "The purchase order's received quantities are updated."],
  "PATCH /api/scm/grns/:id/cancel": (_s, b) => [up(b, "status") === "POSTED" && "Stock that came in with this receipt is taken out again.", "The purchase order's received quantities are updated."],
  "PATCH /api/scm/purchase-invoices/:id/post": () => ["The invoice is posted to the accounts."],
  "PATCH /api/scm/purchase-invoices/:id/cancel": (_s, b) => [up(b, "status") !== "CANCELLED" && "Its accounting entry is reversed.", up(b, "status") !== "CANCELLED" && AUTOCOUNT_CANCEL],
  "POST /api/scm/ap-invoices/:id/post": () => ["The bill is posted to the accounts."],
  "POST /api/scm/ap-invoices/:id/cancel": () => ["Its accounting entry is reversed.", "Payment requests for this bill are released."],
  "POST /api/scm/payment-vouchers/:id/post": PV_POSTED,
  "POST /api/scm/payment-vouchers/:id/approve": PV_POSTED,
  "PATCH /api/scm/stock-transfers/:id/cancel": (_s, b) => [up(b, "status") !== "CANCELLED" && "The stock moves back."],
  "PATCH /api/scm/purchase-returns/:id/cancel": (_s, b) => [up(b, "status") !== "CANCELLED" && "The returned stock comes back into the warehouse."],
  "PATCH /api/scm/mfg-purchase-orders/:id/confirm": (_s, b) => (up(b, "status") === "SUBMITTED" ? [] : [AUTOCOUNT_NEW]),
  "PATCH /api/scm/delivery-orders-mfg/:id/status": (s, b) => {
    const to = up(s, "status"), from = up(b, "status");
    if (!to || to === from) return [];
    if (to === "CANCELLED") return [SHIPPED(from) && "Stock that left with this delivery comes back.", AUTOCOUNT_CANCEL];
    return [SHIPPED(to) && !SHIPPED(from) && (from === "DRAFT" || from === "") && "The stock leaves the warehouse.", to === "DELIVERED" && "A sales order that is now fully delivered moves to delivered."];
  },
  "PATCH /api/scm/mfg-sales-orders/:docNo/status": (s, b) => {
    const to = up(s, "status"), from = up(b, "status");
    if (!to || to === from) return [];
    if (to === "CANCELLED") return ["Stock set aside for this order is released.", AUTOCOUNT_CANCEL];
    return [from === "DRAFT" && AUTOCOUNT_NEW];
  },
  "POST /api/scm/delivery-messages/send": () => ["The customers are sent the delivery message through Houzs Connect."],
};

export function alsoHappens(route: string, sent: unknown, before: unknown): string[] {
  const effect = EFFECTS[route];
  return (effect?.(sent, before) ?? []).filter((l): l is string => !!l);
}
