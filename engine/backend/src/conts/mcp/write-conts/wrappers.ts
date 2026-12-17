// Conts only (Dream Crafter AI Connector writes): quick-action tools for the things staff do most in the engine, each a
// thin call into propose_change with a friendly schema (../write/tools.ts wrapperArgs). Their catalog entries take
// ONLY the keys below (strict): the generator reads WRAPPER_BODIES, so a quick action can never carry another field.
// Body keys are the ones each route's own handler reads (routes/assr.ts, routes/renovation*.ts, scm/lib/document-hold.ts,
// scm/routes/delivery-orders-mfg.ts).
import type { WrapperSpec } from "../write/types";

const id = (d: string) => ({ type: "string" as const, description: d, required: true });
const holdDoc = (name: string, title: string, actionId: string, param: string, what: string): WrapperSpec => ({
  name,
  title,
  description: `Put a ${what} on hold, or take it off hold, with a reason (the document's own Hold button).`,
  actionId,
  params: {
    [param]: { ...id(`The ${what}'s ${param === "docNo" ? "number" : "id"}`), pathParam: param },
    on_hold: { type: "boolean", description: "true to put on hold, false to release", required: true, bodyKey: "onHold" },
    reason: { type: "string", description: "Why (shown on the document)", bodyKey: "reason" },
  },
});

export const CONTS_WRAPPERS: readonly WrapperSpec[] = [
  {
    name: "add_service_case_note",
    title: "Add a note to a service case",
    description: "Adds a note to a service case's log (the case page's Add note).",
    actionId: "assr_id_notes_post",
    params: {
      case_id: { ...id("The service case id"), pathParam: "id" },
      note: { type: "string", description: "The note", required: true, bodyKey: "note" },
      // No "customer": a customer note shows on the customer's tracking page (re-review of c86e7181).
      category: { type: "string", description: "Who the note is for (internal: service, supplier or sales)", enum: ["service", "supplier", "sales"], bodyKey: "category" },
    },
  },
  {
    name: "move_service_case",
    title: "Move a service case to another stage",
    description: "Moves a service case to a stage, with an optional note (the case page's stage buttons). Completing a case emails the customer a survey, so this is high risk.",
    actionId: "assr_id_transition_post",
    openWorld: true,
    params: {
      case_id: { ...id("The service case id"), pathParam: "id" },
      stage: { type: "string", description: "The stage key to move to, as the case page shows it", required: true, bodyKey: "stage" },
      note: { type: "string", description: "Optional note", bodyKey: "note" },
    },
  },
  {
    name: "add_project_note",
    title: "Add a note to a renovation project",
    description: "Adds a dated note to a renovation project's timeline.",
    actionId: "renovation_id_timeline_notes_post",
    params: {
      project_id: { ...id("The renovation project id"), pathParam: "id" },
      type: { type: "string", description: "Kind of note", required: true, enum: ["customer", "design", "supplier", "site", "sales"], bodyKey: "type" },
      note: { type: "string", description: "The note (up to 2,000 characters)", required: true, bodyKey: "note" },
    },
  },
  {
    name: "start_project_stage",
    title: "Start a renovation project stage",
    description: "Marks one stage of a renovation project as started.",
    actionId: "renovation_id_stages_key_start_post",
    params: { project_id: { ...id("The renovation project id"), pathParam: "id" }, stage: { ...id("The stage key, as the project page shows it"), pathParam: "key" } },
  },
  {
    name: "complete_project_stage",
    title: "Complete a renovation project stage",
    description: "Marks one stage of a renovation project as done (refused while the stage has blockers).",
    actionId: "renovation_id_stages_key_complete_post",
    params: { project_id: { ...id("The renovation project id"), pathParam: "id" }, stage: { ...id("The stage key, as the project page shows it"), pathParam: "key" } },
  },
  {
    name: "set_project_hold",
    title: "Put a renovation project on hold or in defect",
    description: "Flags a renovation project as on hold or in defect, with a note.",
    actionId: "renovation_id_hold_post",
    params: {
      project_id: { ...id("The renovation project id"), pathParam: "id" },
      flag: { type: "string", description: "on_hold or in_defect", required: true, enum: ["on_hold", "in_defect"], bodyKey: "flag" },
      note: { type: "string", description: "Why", bodyKey: "note" },
    },
  },
  {
    name: "clear_project_hold",
    title: "Take a renovation project off hold",
    description: "Clears a renovation project's on-hold or in-defect flag.",
    actionId: "renovation_id_hold_clear_post",
    params: { project_id: { ...id("The renovation project id"), pathParam: "id" }, note: { type: "string", description: "Optional note", bodyKey: "note" } },
  },
  {
    name: "add_project_defect",
    title: "Report a defect or snag on a renovation project",
    description: "Adds a defect (snag) to a renovation project's defect list.",
    actionId: "renovation_id_snags_post",
    params: {
      project_id: { ...id("The renovation project id"), pathParam: "id" },
      description: { type: "string", description: "What is wrong", required: true, bodyKey: "description" },
      location: { type: "string", description: "Where (room, wall...)", bodyKey: "location" },
      phase: { type: "string", description: "snag (handover) or defect_check", enum: ["snag", "defect_check"], bodyKey: "phase" },
    },
  },
  {
    name: "close_project_defect",
    title: "Close a renovation defect",
    description: "Marks one defect (snag) as fixed and closed.",
    actionId: "renovation_snags_defectid_close_post",
    params: { defect_id: { ...id("The defect id"), pathParam: "defectId" } },
  },
  {
    name: "start_trade_task",
    title: "Start a renovation trade task",
    description: "Marks a trade task (carpentry, plumbing...) of a renovation project as in progress.",
    actionId: "renovation_trade_tasks_taskid_start_post",
    params: { task_id: { ...id("The trade task id"), pathParam: "taskId" } },
  },
  {
    name: "complete_trade_task",
    title: "Complete a renovation trade task",
    description: "Marks a trade task as done, with an optional note (a subcontracted task completes on receipt instead).",
    actionId: "renovation_trade_tasks_taskid_complete_post",
    params: { task_id: { ...id("The trade task id"), pathParam: "taskId" }, note: { type: "string", description: "Optional note", bodyKey: "note" } },
  },
  holdDoc("hold_sales_order", "Put a sales order on hold", "scm_mfg_sales_orders_docno_hold_patch", "docNo", "sales order"),
  holdDoc("hold_purchase_order", "Put a purchase order on hold", "scm_mfg_purchase_orders_id_hold_patch", "id", "purchase order"),
  holdDoc("hold_delivery_order", "Put a delivery order on hold", "scm_delivery_orders_mfg_id_hold_patch", "id", "delivery order"),
  {
    name: "set_delivery_order_status",
    title: "Change a delivery order's status",
    description: "Moves a delivery order to another status (the delivery order page's status buttons). It can cancel a delivery order, so this is high risk. Signing (proof of delivery) is done on the page, not here.",
    actionId: "scm_delivery_orders_mfg_id_status_patch",
    params: { id: { ...id("The delivery order id"), pathParam: "id" }, status: { type: "string", description: "The new status, as the page shows it", required: true, bodyKey: "status" } },
  },
];

/** The keys each quick action's catalog entry takes (strict), from the specs above plus their fixed values. */
export const WRAPPER_BODIES: Readonly<Record<string, readonly string[]>> = Object.fromEntries(
  CONTS_WRAPPERS.map((w) => [
    w.actionId,
    [...new Set([...Object.values(w.params).flatMap((p) => (p.bodyKey ? [p.bodyKey] : [])), ...Object.keys(w.fixed ?? {})])],
  ]),
);
