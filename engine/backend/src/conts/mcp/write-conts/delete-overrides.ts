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
    reason: "Moving a delivery onto a trip takes its stop off any other trip, so one leg is never on two lorries: the delivery itself is kept.",
  },
  "scm/routes/delivery-planning.ts#scheduleAssrOntoTrip": {
    tables: ["trip_stops"],
    why: "internal recompute",
    reason: "Moving a service case leg onto a trip takes its stop off any other trip, so one leg is never on two lorries: the case itself is kept.",
  },
};

/** A route reviewed on its own ("METHOD /path"): covers the places the handler itself deletes in, and helpers not
 *  listed above. Every other route that deletes rows is never through the AI connector. */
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
};
