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
const AUTOCOUNT_CANCEL = "If it had gone to AutoCount, it is cancelled there too, when AutoCount sending is switched on.";
const SHIPPED = (s: string) => (DO_SHIPPED_STATES as readonly string[]).includes(s);
/** A bill or invoice that reached the accounts: not a draft, not already cancelled. */
const POSTED = (record: unknown) => !["DRAFT", "CANCELLED"].includes(up(record, "status"));
const PV_POSTED: Effect = (_s, b) => [
  "The payment is posted to the accounts.",
  up(b, "purpose") === "SUPPLIER_PAYMENT" && "The invoices it pays are marked paid, and any extra is kept as an advance to the supplier.",
  up(b, "purpose") === "CUSTOMER_REFUND" && "It is recorded as money given back to the customer, with a credit note where it returns a deposit invoice.",
];
/* Approving a request does not cancel the document: the screen's own cancel does. */
const CANCEL_APPROVAL: Effect = () => ["This records an approval only: nothing is cancelled yet.", "After the last approval, press Cancel now on the order in the screen."];

/** A returned-goods document cancelled: what it booked into stock is taken out, and it stays cancelled. */
const RETURN_STATUS: Effect = (s, b) => (up(s, "status") === "CANCELLED" && up(b, "status") !== "CANCELLED"
  ? ["Stock that came back with this return is taken out again.", "A cancelled return cannot be reopened."]
  : []);
const COMPLETED: Effect = () => ["Once completed it can no longer be cancelled."];

export const EFFECTS: Readonly<Partial<Record<string, Effect>>> = {
  "PATCH /api/scm/grns/:id/post": () => ["Stock comes into the warehouse, except for goods received at a customer's unit.", "The purchase order's received quantities are updated."],
  "PATCH /api/scm/grns/:id/cancel": (_s, b) => [
    up(b, "status") === "POSTED" && "Any stock this receipt brought in is taken out again.",
    up(b, "status") !== "CANCELLED" && "The purchase order's received quantities are updated.",
  ],
  "PATCH /api/scm/purchase-invoices/:id/post": () => ["The invoice is posted to the accounts.", "Any goods receipt it bills is marked as invoiced, and stock costs follow its prices."],
  "PATCH /api/scm/purchase-invoices/:id/cancel": (_s, b) => (POSTED(b)
    ? ["Its accounting entry is reversed.", "Its goods receipt can be billed again, and stock costs are worked out again.", AUTOCOUNT_CANCEL]
    : []),
  "POST /api/scm/ap-invoices/:id/post": () => ["The bill is posted to the accounts."],
  "POST /api/scm/ap-invoices/:id/cancel": (_s, b) => [POSTED(b) && "Its accounting entry is reversed.", up(b, "status") !== "CANCELLED" && "Payment requests for this bill are released."],
  "POST /api/scm/payment-vouchers/:id/post": PV_POSTED,
  "POST /api/scm/payment-vouchers/:id/approve": PV_POSTED,
  "PATCH /api/scm/stock-transfers/:id/cancel": (_s, b) => [up(b, "status") !== "CANCELLED" && "The stock moves back."],
  "PATCH /api/scm/purchase-returns/:id/cancel": (_s, b) => [up(b, "status") !== "CANCELLED" && "The returned stock comes back into the warehouse."],
  "PATCH /api/scm/mfg-purchase-orders/:id/confirm": (_s, b) => (up(b, "status") === "SUBMITTED" ? [] : [AUTOCOUNT_NEW]),
  "POST /api/scm/mfg-purchase-orders/:id/cancel-request/approve": CANCEL_APPROVAL,
  "POST /api/scm/mfg-sales-orders/:docNo/cancel-request/approve": CANCEL_APPROVAL,
  "PATCH /api/scm/delivery-orders-mfg/:id/status": (s, b) => {
    const to = up(s, "status"), from = up(b, "status");
    if (!to || to === from) return [];
    if (to === "CANCELLED") {
      return [
        SHIPPED(from) && "Stock that left with this delivery comes back.",
        SHIPPED(from) && "A sales order that counted this delivery may no longer show as delivered.",
        from !== "DRAFT" && AUTOCOUNT_CANCEL,
      ];
    }
    const leaves = SHIPPED(to) && !SHIPPED(from);
    const confirms = leaves && (from === "DRAFT" || from === "");
    return [
      confirms && "The stock leaves the warehouse.",
      confirms && "Lines going straight to a customer's unit are also booked in with a goods receipt.",
      (leaves || to === "DELIVERED") && "A sales order that is now fully delivered moves to delivered.",
    ];
  },
  "PATCH /api/scm/mfg-sales-orders/:docNo/status": (s, b) => {
    const to = up(s, "status"), from = up(b, "status");
    if (!to || to === from) return [];
    if (to !== "CANCELLED") return [from === "DRAFT" && AUTOCOUNT_NEW];
    /* An order brought over from AutoCount can be opened again; any other stays cancelled. */
    const final = !fieldOf(b, "linked_ac_docno").value;
    return [
      final ? "It cannot be opened again, and the stock set aside for it is released." : "Stock set aside for this order is released.",
      from !== "DRAFT" && "A deposit already received is kept as credit for the customer.",
      "Any promotion vouchers it gave are cancelled, and ones used on it are given back.",
      from !== "DRAFT" && AUTOCOUNT_CANCEL,
    ];
  },
  "PATCH /api/scm/delivery-returns/:id/status": RETURN_STATUS,
  "PATCH /api/scm/consignment-returns/:id/status": RETURN_STATUS,
  "PATCH /api/scm/consignment-notes/:id/status": (s, b) => {
    const to = up(s, "status"), from = up(b, "status");
    if (!to || to === from) return [];
    if (to === "CANCELLED") return [SHIPPED(from) && "Stock that left with this note comes back.", "A cancelled note cannot be reopened."];
    return [SHIPPED(to) && !SHIPPED(from) && "The stock leaves the warehouse."];
  },
  "PATCH /api/scm/purchase-consignment-receives/:id/post": (_s, b) => (["POSTED", "CANCELLED"].includes(up(b, "status"))
    ? [] : ["Stock comes into the warehouse.", "The consignment order's received quantities are updated."]),
  "PATCH /api/scm/purchase-consignment-receives/:id/cancel": (_s, b) => (up(b, "status") === "CANCELLED"
    ? [] : ["Any stock this receipt brought in is taken out again.", "The consignment order's received quantities are updated."]),
  "PATCH /api/scm/purchase-consignment-returns/:id/cancel": (_s, b) => [!["CANCELLED", "COMPLETED"].includes(up(b, "status")) && "The returned stock comes back into the warehouse."],
  "PATCH /api/scm/purchase-consignment-returns/:id/complete": COMPLETED,
  "PATCH /api/scm/purchase-returns/:id/complete": COMPLETED,
  "POST /api/scm/deposit-invoices/:id/cancel": (_s, b) => [up(b, "status") !== "CANCELLED" && "If it was in the books, a reversing entry is posted."],
  "POST /api/scm/delivery-messages/send": () => ["The delivery message goes through Houzs Connect to customers who have a phone number; some may not go through."],
};

export function alsoHappens(route: string, sent: unknown, before: unknown): string[] {
  const effect = EFFECTS[route];
  return (effect?.(sent, before) ?? []).filter((l): l is string => !!l);
}
