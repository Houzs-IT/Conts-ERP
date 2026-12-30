// Conts only (Dream Crafter AI Connector writes). The AI connector never deletes anything (owner rule, 15 Dec 2026). A
// write route whose handler, or a helper it calls, deletes rows (scripts/mcp-delete-scan.ts: DELETE FROM, a Supabase
// .delete(), a stored file, or a soft delete) is excluded from the catalog unless EVERY place it deletes is named here
// with the reason. Only two kinds of reason count:
//
//   own lines           the record's own child lines inside a whole-record edit (or the lines of the new record a create
//                       makes: a fresh id, nothing to drop);
//   internal recompute  rows the code itself derives and rebuilds, or a compensating delete of a row the same request
//                       inserted a moment before and could not finish: no record anyone keeps is removed.
//
// Neither list can lift the rule itself: an HTTP DELETE, or a route whose address says delete, remove, destroy, purge,
// trash, hide or archive, is never, whatever is written here (../write/classify.ts isDeleteRoute, checked before any
// override). Mirrors Houzs-IT/hookka-erp-testing src/api/lib/mcp-write-overrides.json (allowDelete). Changing a line
// here changes the catalog: run `npm run gen:mcp-write-catalog` and commit the result.
import type { DeleteAllow } from "../write/classify";

/** A helper reviewed once ("file#function", from the scan): allowed wherever it is called, because its delete removes
 *  nothing anyone keeps in ANY caller. A helper whose delete depends on the caller is never listed here. */
export const DELETE_PLACE_ALLOW: Readonly<Record<string, DeleteAllow>> = {
  "acc/engine.ts#postJournal": {
    tables: ["journal_entries"],
    why: "internal recompute",
    reason: "Compensating delete: the journal header this call inserted a moment before, when its lines could not be saved. A posted journal is never deleted.",
  },
  "acc/engine.ts#reverseJournal": {
    tables: ["journal_entries"],
    why: "internal recompute",
    reason: "Compensating delete: the reversal header this call inserted a moment before, when its lines could not be saved. The journal it reverses is kept.",
  },
  "acc/receipts.ts#discardDraftEntry": {
    tables: ["journal_entries", "journal_entry_lines"],
    why: "internal recompute",
    reason: "The DRAFT entry (posted false) of money waiting for the bank, derived from its payment and rebuilt when the payment changes. It booked nothing; a posted journal is never deleted.",
  },
  "services/projectCostRates.ts#purgeAuto": {
    tables: ["project_finance_lines"],
    why: "internal recompute",
    reason: "The project's automatic cost lines (auto_source set), derived from the rate cards and rebuilt on every recompute. A line a person typed is never touched.",
  },
  "services/projectCostRates.ts#upsertAutoLines": {
    tables: ["project_finance_lines"],
    why: "internal recompute",
    reason: "The project's automatic cost lines whose rate-card rule is gone, rebuilt from the rate cards. A line a person typed is never touched.",
  },
  "scm/lib/grn-from-po-core.ts#createDraftGrnsFromPoItemsCore": {
    tables: ["grns", "grn_items"],
    why: "internal recompute",
    reason: "Compensating delete: the draft goods received note (and its lines) this call created a moment before, when its lines failed or it would over-receive the order.",
  },
  "scm/routes/delivery-orders-mfg.ts#stockOutDoLinesFromRacks": {
    tables: ["warehouse_rack_items"],
    why: "internal recompute",
    reason: "A rack placement whose quantity the stock-out took to zero: the stock is moved out on the delivery order and recorded there, not deleted.",
  },
  "scm/routes/onsite-twin.ts#claimTwin": {
    tables: ["onsite_twin_claims"],
    why: "internal recompute",
    reason: "A lapsed one-at-a-time lock row (older than two minutes) for the on-site twin; it holds no record.",
  },
  "scm/routes/onsite-twin.ts#releaseTwin": {
    tables: ["onsite_twin_claims"],
    why: "internal recompute",
    reason: "The one-at-a-time lock row this call took for the on-site twin, released when it is done; it holds no record.",
  },
  "scm/routes/delivery-planning.ts#scheduleOntoTrip": {
    tables: ["trip_stops"],
    why: "internal recompute",
    reason: "Moving a delivery onto a trip takes its stop off another trip that is still PLANNED, so one leg is never on two lorries; a stop on a trip that has gone out or is done is never touched (the move is refused). The delivery itself is kept.",
  },
  "scm/routes/delivery-planning.ts#scheduleAssrOntoTrip": {
    tables: ["trip_stops"],
    why: "internal recompute",
    reason: "Moving a service case leg onto a trip takes its stop off another trip that is still PLANNED, so one leg is never on two lorries; a stop on a trip that has gone out or is done is never touched (the move is refused). The case itself is kept.",
  },
  "services/configCache.ts#bustBannerForUser": {
    tables: ["(stored file)"],
    why: "internal recompute",
    reason: "A cached copy of the person's banner in the session cache (KV), dropped so it is read again: no record is touched.",
  },
  "conts/claims-follow-po.ts#moveClaim": {
    tables: ["staff_receipt_lines"],
    why: "internal recompute",
    reason: "The lines of a claim nobody pays yet, drawn again over the projects its purchase order is for now, in the same transaction: the claim and what it comes to are kept.",
  },

};

/** A route reviewed on its own ("METHOD /path"): covers the places the handler itself deletes in, and helpers not
 *  listed above. Every other route that deletes rows is never through the AI connector. Left never for now (review of
 *  #1766, 15 Dec 2026), with what each deletes:
 *    - PATCH so-amendments/:id/approve-po, approve-so, po-amendments/:id/approve: the amended order's lines
 *      (purchase_order_items, mfg_sales_order_items) the amendment takes out.
 *    - PATCH stock-takes/:id/post, /reverse: rack placements (warehouse_rack_items) the count empties.
 *    - cancel / complete / reopen (credit notes, payment vouchers, production orders, purchase orders): the document's
 *      allocations, journals, advances and worker rows (acc_credit_note_allocations, journal_entries,
 *      purchase_order_item_allocations, production_order_workers), and on complete the GRN it makes and rack rows.
 *    - POST mfg-sales-orders/.../tbc-swap, tbc-swap-sofa: the line swapped out (mfg_sales_order_items, pwp_codes, a photo).
 *    - PATCH assr/:id, POST assr/:id/unarchive, POST delivery-jobs/.../complete: the case's categories
 *      (assr_case_categories), and unarchive's soft-delete flag.
 *    - POST onsite-twin/grn/:id, other-debtors bills and receipts, sales-invoices/:id/status, credit-notes/:id/post,
 *      PUT delivery-planning-regions/states/:stateKey, POST mfg-sales-orders/:docNo/amendments,
 *      POST production-orders/:id/request-more: see the scan (catalog deletesRows); not reviewed yet. */
export const DELETE_ROUTE_ALLOW: Readonly<Record<string, DeleteAllow>> = {
  "PUT /api/renovation/trade-tasks/:taskId/assignees": {
    tables: ["project_trade_task_assignees"],
    why: "own lines",
    reason: "The trade task's own list of people, replaced by the list sent: who is on the task changes, no task or person is removed.",
  },
  "PATCH /api/renovation/site-measures/:recordId": {
    tables: ["project_design_record_people"],
    why: "own lines",
    reason: "The site measure record's own list of people, replaced by the list sent: no record or person is removed.",
  },
  // Assign and unassign: who is on it changes, nobody and nothing is removed.
  "PATCH /api/renovation/:id/people": {
    tables: ["project_attendees"],
    why: "own lines",
    reason: "Assign or unassign: the project's own attending list is replaced by the one sent. No project or person is removed.",
  },
  "PUT /api/scm/production-orders/:id/workers": {
    tables: ["production_order_workers"],
    why: "own lines",
    reason: "Assign or unassign: the production order's assigned people are replaced by the ones sent; whoever pressed Start stays. No order or person is removed.",
  },
  // Adding a line: the only delete is of the line this request inserted a moment before, when it would take more than is left.
  ...Object.fromEntries((
    [
      ["grns", "grn_items", "goods received note"],
      ["purchase-invoices", "purchase_invoice_items", "purchase invoice"],
      ["purchase-returns", "purchase_return_items", "purchase return"],
      ["purchase-consignment-receives", "purchase_consignment_receive_items", "consignment receive"],
      ["purchase-consignment-returns", "purchase_consignment_return_items", "consignment return"],
    ] as const
  ).map(([route, table, label]): [string, DeleteAllow] => [`POST /api/scm/${route}/:id/items`, {
    tables: [table],
    why: "internal recompute",
    reason: `Adds a line to the ${label}; the only delete takes back the line this request inserted a moment before, when it would take more than is left. No line anyone kept is removed.`,
  }])),
  // Sales order lines: the free-gift lines are derived from what the order holds, and redrawn when a line changes.
  "POST /api/scm/mfg-sales-orders/:docNo/items": {
    tables: ["mfg_sales_order_items"],
    why: "internal recompute",
    reason: "Adds a line; the free-gift lines the promotions no longer grant are redrawn (a gift line already on a delivery order or invoice stays). A line a person typed is never removed.",
  },
  "PATCH /api/scm/mfg-sales-orders/:docNo/items/:itemId": {
    tables: ["mfg_sales_order_items"],
    why: "internal recompute",
    reason: "Changes a line; the free-gift lines the promotions no longer grant are redrawn (a gift line already on a delivery order or invoice stays). A line a person typed is never removed.",
  },
  // Sales invoice lines: the invoice's journal is reversed and posted again, and its renovation revenue allocation redrawn.
  ...Object.fromEntries(["POST /api/scm/sales-invoices/:id/items", "PATCH /api/scm/sales-invoices/:id/items/:itemId", "POST /api/scm/sales-invoices/:id/items/from-do/:doId"].map((k): [string, DeleteAllow] => [k, {
    tables: ["journal_entries", "reno_revenue_allocations"],
    why: "internal recompute",
    reason: k.includes("from-do")
      ? "Adds the delivery order's lines to the invoice; the invoice's journal is reversed (kept) and posted again, and its renovation revenue allocation, derived from that journal, is drawn again. No line or document is removed."
      : "Adds or changes a line; the invoice's journal is reversed (kept) and posted again, and its renovation revenue allocation, derived from that journal, is drawn again. No line or document is removed.",
  }])),
  // Whole-record edits: every line the record has now must be sent again (keepLines), never fewer.
  "PUT /api/scm/accounting/journal-entries/:id": {
    tables: ["journal_entries", "journal_entry_lines"],
    why: "own lines",
    reason: "A draft journal's own lines, rewritten in place (it has booked nothing), never fewer than it has now. A posted journal is never edited this way through the AI connector.",
    keepLines: [{ body: "lines", before: "lines", match: "position" }],
    onlyWhen: { field: "journalEntry.posted", not: [true], why: "this journal is posted: through the AI connector only a draft journal's lines are rewritten (a posted one is reversed and replaced in the ERP)" },
  },
  "POST /api/scm/ap-invoices/:id/cancel": {
    tables: ["payment_request_lines"],
    why: "internal recompute",
    reason: "One of the two bills a payment request was split into: the request's lines are redrawn from the bill still standing, or, with neither left, from what was first asked (kept in asked_lines). The cancelled bill and its lines are kept.",
  },
  "PATCH /api/scm/ap-invoices/:id": {
    tables: ["ap_invoice_lines", "payment_request_lines"],
    why: "own lines",
    reason: "The bill's own lines, replaced by the ones sent (never fewer than it has now), and its payment request's lines redrawn to follow them (what was asked is kept). A posted bill's journal is reversed (kept) and posted again.",
    keepLines: [{ body: "lines", before: "lines", match: "position" }],
  },
  "PATCH /api/scm/credit-notes/:id": {
    tables: ["acc_credit_note_lines", "acc_credit_note_allocations"],
    why: "own lines",
    reason: "A draft note's own lines and knock-off plan, replaced by the ones sent: never fewer lines, and every document it knocks off now is sent again.",
    keepLines: [{ body: "lines", before: "lines", match: "position" }, { body: "allocations", before: "allocations", match: "keys", keys: ["id"], beforeKeys: ["docId"] }],
  },
  "PUT /api/scm/credit-notes/:id/allocations": {
    tables: ["acc_credit_note_allocations"],
    why: "own lines",
    reason: "The note's knock-off picture, set whole: every document it knocks off now is sent again (an amount may change; a posted note's old take is given back before the new one is taken, never dropped).",
    // required: the handler reads a missing targets as none and clears the plan (review of #1768).
    keepLines: [{ body: "targets", before: "allocations", match: "keys", keys: ["id"], beforeKeys: ["docId"], required: true }],
  },
  "PATCH /api/scm/payment-vouchers/:id": {
    tables: ["payment_voucher_lines", "pv_allocations", "payment_request_lines", "staff_receipt_lines"],
    why: "own lines",
    reason: "The voucher's own lines and the bills it pays, replaced by the ones sent (never fewer lines, every bill it pays now sent again); the lines of its payment requests and staff receipts are redrawn to follow (what was asked is kept).",
    // pinned: the handler carries a line's request / receipt link over by line number, so lines keep their places;
    // nonZero: an allocation of 0 is skipped by the handler (review of #1768).
    keepLines: [
      { body: "lines", before: "lines", match: "position", pinned: { keys: ["id"] } },
      { body: "allocations", before: "allocations", match: "keys", keys: ["piId", "apInvoiceId"], nonZero: "amountSen" },
    ],
  },
  "PATCH /api/scm/payment-vouchers/:id/lines": {
    tables: ["journal_entry_lines", "payment_request_lines", "staff_receipt_lines"],
    why: "internal recompute",
    reason: "Changes a draft voucher's existing lines by number (none can be added or dropped); its requests' and receipts' lines are redrawn from them. A posted voucher's journal is never rewritten this way through the AI connector.",
    onlyWhen: { field: "paymentVoucher.status", is: ["DRAFT"], why: "this voucher is not a draft: through the AI connector only a draft voucher's lines are changed (a posted one is cancelled and raised again in the ERP)" },
  },
  "PATCH /api/scm/receipts/:id": {
    tables: ["acc_receipt_lines"],
    why: "own lines",
    reason: "The receipt's own lines, replaced by the ones sent, never fewer than it has now; its journal is reversed (kept) and posted again.",
    keepLines: [{ body: "lines", before: "lines", match: "position" }],
  },
  "PATCH /api/scm/inventory/adjustments/:id": {
    tables: ["stock_adjustment_lines"],
    why: "own lines",
    reason: "The adjustment's own lines, replaced by the ones sent, never fewer than it has now; the stock it moved is corrected by new movements (none is removed).",
    keepLines: [{ body: "lines", before: "lines", match: "position" }],
  },
  "PATCH /api/scm/stock-transfers/:id": {
    tables: ["stock_transfer_lines"],
    why: "own lines",
    reason: "The transfer's own lines, replaced by the ones sent, never fewer than it has now; its stock movements are reversed (kept) and applied again.",
    keepLines: [{ body: "items", before: "lines", match: "position" }],
  },
};
