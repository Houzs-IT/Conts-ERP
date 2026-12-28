import { buildRowMenu, dangerItem, type MaybeItem, type RowMenuItem } from "../../lib/rowMenu";
import {
  printChainLabel, printChainOverflowLabel,
  salesOrderPrintChain, deliveryOrderPrintChain, salesInvoicePrintChain,
  deliveryReturnPrintChain, purchaseOrderPrintChain, grnPrintChain,
  purchaseInvoicePrintChain, purchaseReturnPrintChain,
  type PrintChain, type PrintTarget,
  type SoChainRow, type DoChainRow, type SiChainRow, type DrChainRow,
  type PoChainRow, type GrnChainRow, type PiChainRow, type PrChainRow,
} from "../../lib/printChain";
import { transferToLabel } from "../../lib/convertScope";
import { soCanRaiseDo } from "../../vendor/shared/so-deliverable-states";
import { DO_STOCK_OUT_STATES } from "../../vendor/shared/do-shipped-states";
import { rowIsHeld, type HoldFields } from "../../vendor/scm/components/HoldChip";

type StatusRow = { status?: string | null } & HoldFields;

type MigratedRow = { migrated_readonly?: boolean | null };

/* ── THE HOLD, ON ALL FIVE DOCUMENTS (owner 2026-08-22) ──────────────────────
   「我们的hold是给我们知道一个 order hold这的」 — a hold is a MARKER telling
   people an order is paused. 「take off hold也要看」 — releasing had to be looked
   at too, and it was where the damage was.

   WHAT THESE TWO ENTRIES USED TO DO, on the Sales Order, and why it was broken:

       Put On Hold     setStatus(r, "ON_HOLD")
       Take Off Hold   setStatus(r, "CONFIRMED")

   The first OVERWROTE the order's progress. `status` is the only place an
   order's position in its life is recorded, so holding an IN_PRODUCTION order
   destroyed the fact that it was in production — permanently, because no
   `previous_status` column exists anywhere in scm. The second then had nothing
   to restore from, so it sent EVERY released order to Confirmed regardless of
   where it had actually been.

   Both now write the mig-0324 MARKER through `setHold`, which touches four
   columns and never `status`. Releasing therefore restores nothing, because
   nothing was lost: the order never moved.

   THE ENTRY IS OFFERED ON ALL FIVE DOCUMENTS NOW. The PO, the GRN and the PI
   were given the WORD "On Hold" on 2026-08-21 (migs 0318/0319/0320) with no
   control anywhere that could produce it; the Delivery Order was asked for on
   the same day (「再加到一个 Hold」) and missed entirely.

   IT IS ALSO THE ONE STATUS-SHAPED ENTRY THE DELIVERY ORDER MENU ACCEPTS, and
   the comment on that menu explains why the others are refused: a DO status
   move writes an inventory OUT, and a stock-moving action does not belong two
   pixels from "Open". A hold moves no stock at all — it is a note. */
function holdEntries<R extends StatusRow>(
  r: R,
  setHold: (r: R, onHold: boolean) => void,
): Array<RowMenuItem | false> {
  const held = rowIsHeld(r);
  return [
    !held && { label: "Put On Hold", onClick: () => setHold(r, true) },
    held && { label: "Take Off Hold", onClick: () => setHold(r, false) },
  ];
}

function printEntries(chain: PrintChain, h: { print: (t: PrintTarget) => void; open: () => void }): MaybeItem[] {
  return [
    { label: "Print", onClick: () => h.print(chain.own) },
    ...chain.related.map((t) => ({ label: printChainLabel(t), onClick: () => h.print(t) })),
    ...chain.hidden.map((x) => ({ label: printChainOverflowLabel(x), onClick: h.open })),
  ];
}

const norm = (s: string | null | undefined) => String(s ?? "").toUpperCase();

export function salesOrderRowMenu<R extends StatusRow & SoChainRow & MigratedRow>(h: {
  open: (r: R) => void;
  edit: (r: R) => void;
  copyAsNew: (r: R) => void;
  print: (t: PrintTarget) => void;
  confirm: (r: R) => void;
  transferToDo: (r: R) => void;
  setStatus: (r: R, status: string) => void;
  close: (r: R) => void;
  setHold: (r: R, onHold: boolean) => void;
  cancel: (r: R) => void;
  reopen: (r: R) => void;
  canDeliver: boolean;
}): (r: R) => RowMenuItem[] {
  return (r) => {
    const s = norm(r.status);
    const isDraft = s === "DRAFT";
    const isCancelled = s === "CANCELLED";
    const isClosed = s === "CLOSED";
    const live = !isDraft && !isCancelled && !isClosed;
    /* CUTOVER (owner 2026-09-08) — an order carried across from AutoCount is
       view-only until its payments are reconciled, so the menu offers Open and
       Print and nothing else. Leaving Confirm / Cancel / Close / Hold on it
       would offer a click the API is going to refuse: a toast the operator has
       to read to find out the row was never actionable. Edit stays out for the
       same reason; the detail page states why in a banner.
       `migrated_readonly` is decided by the SERVER (the list stamps it per row)
       — the browser cannot see the app_config switch or the caller's bypass. */
    if (r.migrated_readonly === true) {
      return buildRowMenu(
        [
          { label: "Open", onClick: () => h.open(r) },
          { label: "Copy as new", onClick: () => h.copyAsNew(r) },
          ...printEntries(salesOrderPrintChain(r), { print: h.print, open: () => h.open(r) }),
        ],
        [], [], [],
      );
    }
    return buildRowMenu(
      [
        { label: "Open", onClick: () => h.open(r) },
        { label: "Edit", onClick: () => h.edit(r) },
        { label: "Copy as new", onClick: () => h.copyAsNew(r) },
        ...printEntries(salesOrderPrintChain(r), { print: h.print, open: () => h.open(r) }),
      ],
      [
        h.canDeliver && soCanRaiseDo(r.status, r.on_hold ?? null) && !isDraft &&
          { label: transferToLabel("do"), onClick: () => h.transferToDo(r) },
      ],
      [
        isDraft && { label: "Confirm", onClick: () => h.confirm(r) },
        ...holdEntries(r, h.setHold),
        live && { label: "Close remaining", onClick: () => h.close(r) },
        isCancelled && { label: "Reopen", onClick: () => h.reopen(r) },
      ],
      [!isCancelled && dangerItem("Cancel order", () => h.cancel(r))],
    );
  };
}

export function deliveryOrderRowMenu<R extends StatusRow & DoChainRow>(h: {
  open: (r: R) => void;
  edit: (r: R) => void;
  print: (t: PrintTarget) => void;
  transferToSi: (r: R) => void;
  transferToDr: (r: R) => void;
  confirm: (r: R) => void;
  setStatus: (r: R, status: string) => void;
  setHold: (r: R, onHold: boolean) => void;
  cancel: (r: R) => void;
  canInvoice: (r: R) => boolean;
  canReturn: (r: R) => boolean;
  canConfirm: (r: R) => boolean;
  canCancel: (r: R) => boolean;
  canSetStatus: (r: R) => boolean;
}): (r: R) => RowMenuItem[] {
  return (r) => {
    const s = norm(r.status);
    const canMark = h.canSetStatus(r) && (DO_STOCK_OUT_STATES as readonly string[]).includes(s);
    return buildRowMenu(
      [
        { label: "Open", onClick: () => h.open(r) },
        { label: "Edit", onClick: () => h.edit(r) },
        ...printEntries(deliveryOrderPrintChain(r), { print: h.print, open: () => h.open(r) }),
      ],
      [
        h.canInvoice(r) && { label: transferToLabel("si"), onClick: () => h.transferToSi(r) },
        h.canReturn(r) && { label: transferToLabel("dr"), onClick: () => h.transferToDr(r) },
      ],
      [
        h.canConfirm(r) && { label: "Confirm", onClick: () => h.confirm(r) },
        canMark && s !== "DISPATCHED" && { label: "Mark Loaded", onClick: () => h.setStatus(r, "DISPATCHED") },
        canMark && s !== "IN_TRANSIT" && { label: "Mark In Transit", onClick: () => h.setStatus(r, "IN_TRANSIT") },
        canMark && s !== "DELIVERED" && { label: "Mark Delivered", onClick: () => h.setStatus(r, "DELIVERED") },
        ...holdEntries(r, h.setHold),
      ],
      [h.canCancel(r) && dangerItem("Cancel Delivery Order", () => h.cancel(r))],
    );
  };
}

export function purchaseOrderRowMenu<R extends StatusRow & PoChainRow>(h: {
  open: (r: R) => void;
  edit: (r: R) => void;
  copyAsNew: (r: R) => void;
  print: (t: PrintTarget) => void;
  transferToGrn: (r: R) => void;
  setHold: (r: R, onHold: boolean) => void;
  cancel: (r: R) => void;
  canReceive: (r: R) => boolean;
  canCancel: (r: R) => boolean;
  isDraft: (r: R) => boolean;
}): (r: R) => RowMenuItem[] {
  return (r) => buildRowMenu(
    [
      { label: "Open", onClick: () => h.open(r) },
      { label: "Edit", onClick: () => h.edit(r) },
      { label: "Copy as new", onClick: () => h.copyAsNew(r) },
      ...printEntries(purchaseOrderPrintChain(r), { print: h.print, open: () => h.open(r) }),
    ],
    [h.canReceive(r) && { label: transferToLabel("grn"), onClick: () => h.transferToGrn(r) }],
    holdEntries(r, h.setHold),
    [h.canCancel(r) && dangerItem(h.isDraft(r) ? "Cancel Purchase Order" : "Request cancellation", () => h.cancel(r))],
  );
}

export function productionOrderRowMenu<R extends StatusRow>(h: {
  open: (r: R) => void;
  edit: (r: R) => void;
  print: (r: R) => void;
  setHold: (r: R, onHold: boolean) => void;
  cancel: (r: R) => void;
  canCancel: (r: R) => boolean;
}): (r: R) => RowMenuItem[] {
  return (r) => buildRowMenu(
    [
      { label: "Open", onClick: () => h.open(r) },
      { label: "Edit", onClick: () => h.edit(r) },
      { label: "Print", onClick: () => h.print(r) },
    ],
    holdEntries(r, h.setHold),
    [h.canCancel(r) && dangerItem("Cancel Production Order", () => h.cancel(r))],
  );
}

export function grnRowMenu<R extends StatusRow & GrnChainRow>(h: {
  open: (r: R) => void;
  edit: (r: R) => void;
  print: (t: PrintTarget) => void;
  transferToPi: (r: R) => void;
  transferToPr: (r: R) => void;
  post: (r: R) => void;
  setHold: (r: R, onHold: boolean) => void;
  cancel: (r: R) => void;
  canBill: (r: R) => boolean;
  canPost: (r: R) => boolean;
  canCancel: (r: R) => boolean;
}): (r: R) => RowMenuItem[] {
  return (r) => buildRowMenu(
    [
      { label: "Open", onClick: () => h.open(r) },
      { label: "Edit", onClick: () => h.edit(r) },
      ...printEntries(grnPrintChain(r), { print: h.print, open: () => h.open(r) }),
    ],
    [
      h.canBill(r) && { label: transferToLabel("pi"), onClick: () => h.transferToPi(r) },
      h.canBill(r) && { label: transferToLabel("pr"), onClick: () => h.transferToPr(r) },
    ],
    [
      h.canPost(r) && { label: "Confirm", onClick: () => h.post(r) },
      ...holdEntries(r, h.setHold),
    ],
    [h.canCancel(r) && dangerItem("Cancel Goods Received Note", () => h.cancel(r))],
  );
}

export function salesInvoiceRowMenu<R extends StatusRow & SiChainRow>(h: {
  open: (r: R) => void;
  edit: (r: R) => void;
  print: (t: PrintTarget) => void;
  recordPayment: (r: R) => void;
  canPay: (r: R) => boolean;
}): (r: R) => RowMenuItem[] {
  /* NO CANCEL here either, same reason as the delivery order: the list has no
     cancel handler, and cancelling an issued invoice REVERSES revenue and AR.
     That belongs on the detail page with its own words around it. */
  return (r) => buildRowMenu(
    [
      { label: "Open", onClick: () => h.open(r) },
      { label: "Edit", onClick: () => h.edit(r) },
      ...printEntries(salesInvoicePrintChain(r), { print: h.print, open: () => h.open(r) }),
    ],
    [h.canPay(r) && { label: "Record payment", onClick: () => h.recordPayment(r) }],
  );
}

export function purchaseInvoiceRowMenu<R extends StatusRow & PiChainRow>(h: {
  open: (r: R) => void;
  edit: (r: R) => void;
  copyAsNew: (r: R) => void;
  print: (t: PrintTarget) => void;
  confirm: (r: R) => void;
  setHold: (r: R, onHold: boolean) => void;
  cancel: (r: R) => void;
  canConfirm: (r: R) => boolean;
  canCancel: (r: R) => boolean;
}): (r: R) => RowMenuItem[] {
  return (r) => buildRowMenu(
    [
      { label: "Open", onClick: () => h.open(r) },
      { label: "Edit", onClick: () => h.edit(r) },
      { label: "Copy as new", onClick: () => h.copyAsNew(r) },
      ...printEntries(purchaseInvoicePrintChain(r), { print: h.print, open: () => h.open(r) }),
    ],
    [h.canConfirm(r) && { label: "Confirm", onClick: () => h.confirm(r) }],
    holdEntries(r, h.setHold),
    [h.canCancel(r) && dangerItem("Cancel Purchase Invoice", () => h.cancel(r))],
  );
}

export function purchaseReturnRowMenu<R extends StatusRow & PrChainRow>(h: {
  open: (r: R) => void;
  edit: (r: R) => void;
  print: (t: PrintTarget) => void;
  confirm: (r: R) => void;
  cancel: (r: R) => void;
  canConfirm: (r: R) => boolean;
  canCancel: (r: R) => boolean;
}): (r: R) => RowMenuItem[] {
  return (r) => buildRowMenu(
    [
      { label: "Open", onClick: () => h.open(r) },
      { label: "Edit", onClick: () => h.edit(r) },
      ...printEntries(purchaseReturnPrintChain(r), { print: h.print, open: () => h.open(r) }),
    ],
    [h.canConfirm(r) && { label: "Confirm", onClick: () => h.confirm(r) }],
    [h.canCancel(r) && dangerItem("Cancel Purchase Return", () => h.cancel(r))],
  );
}

/* ── Delivery Return ────────────────────────────────────────────────────────
   NO CONFIRM, and it is not an omission. A Delivery Return has no draft step:
   it is RECEIVED the moment it is created and the stock is already back in, so
   there is no "make this real" transition for a person to perform. Its states
   are Received, Inspected, Refunded, Credit noted, Rejected, Cancelled —
   `document-status-vocabulary.md` has no Confirmed row for this document
   because there is nothing to put in it.

   CANCEL IS FINAL HERE, which is why `canCancel` excludes an already-cancelled
   row rather than relying on the server: un-cancelling is refused outright
   (`patchDeliveryReturnStatusHandler` — the cancel's stock drain would be left
   in place), so a second Cancel is a dead entry, not a no-op. */
export function deliveryReturnRowMenu<R extends StatusRow & DrChainRow>(h: {
  open: (r: R) => void;
  edit: (r: R) => void;
  print: (t: PrintTarget) => void;
  cancel: (r: R) => void;
  canCancel: (r: R) => boolean;
}): (r: R) => RowMenuItem[] {
  return (r) => buildRowMenu(
    [
      { label: "Open", onClick: () => h.open(r) },
      { label: "Edit", onClick: () => h.edit(r) },
      ...printEntries(deliveryReturnPrintChain(r), { print: h.print, open: () => h.open(r) }),
    ],
    [h.canCancel(r) && dangerItem("Cancel Delivery Return", () => h.cancel(r))],
  );
}

export function stockTransferRowMenu<R extends StatusRow>(h: {
  open: (r: R) => void;
  print: (r: R) => void;
  cancel: (r: R) => void;
  canCancel: (r: R) => boolean;
}): (r: R) => RowMenuItem[] {
  return (r) => buildRowMenu(
    [
      { label: "Open", onClick: () => h.open(r) },
      { label: "Print", onClick: () => h.print(r) },
    ],
    [h.canCancel(r) && dangerItem("Cancel Stock Transfer", () => h.cancel(r))],
  );
}

export function stockTakeRowMenu<R extends StatusRow>(h: {
  open: (r: R) => void;
  print: (r: R) => void;
  cancel: (r: R) => void;
  canCancel: (r: R) => boolean;
}): (r: R) => RowMenuItem[] {
  return (r) => buildRowMenu(
    [
      { label: "Open", onClick: () => h.open(r) },
      { label: "Print", onClick: () => h.print(r) },
    ],
    [h.canCancel(r) && dangerItem("Cancel Stock Take", () => h.cancel(r))],
  );
}
