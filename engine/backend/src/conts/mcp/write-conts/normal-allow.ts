// Conts only (Dream Crafter AI Connector writes), independent review of 8cbe2dde (blocker 1): the ONLY write routes an
// AI app may make after a "yes" in the chat. Everything else that is not excluded is high and runs only after the
// person's own click on Approve in the app. Reviewed one by one as low risk: notes and comments, progress on stages,
// tasks, checklists and defects, holds, scheduling and crew, site measures, mileage and breakdown logs. Nothing here
// moves money, stock or prices, cancels, approves, creates a priced document, changes a setting, or makes a link.
// A new route is high until someone adds it here (the ratchet in tests/mcpWriteCatalog.test.ts lists them).
export const NORMAL_ALLOW: ReadonlySet<string> = new Set([
  // Service cases: notes and the logistics log.
  "POST /api/assr/:id/notes",
  "POST /api/assr/:id/notes/:noteId/correct",
  "POST /api/assr/:id{[0-9]+}/sales-comment",
  "POST /api/assr/:id{[0-9]+}/mark-opened",
  "POST /api/assr/:id/logistics",
  "PATCH /api/assr/:id/logistics/:logId",
  // Renovation (beta screens): defects, events, appointments, handover checks, design remarks.
  "POST /api/beta/projects/:id/defects",
  "PATCH /api/beta/defects/:defectId",
  "POST /api/beta/defects/:defectId/close",
  "POST /api/beta/defects/:defectId/fixed",
  "POST /api/beta/defects/:defectId/redo",
  "POST /api/beta/events",
  "PATCH /api/beta/events/:id",
  "PUT /api/beta/projects/:id/appointments/:kind",
  "POST /api/beta/projects/:id/appointments/:kind/done",
  "POST /api/beta/handover-check-items/:itemId",
  "POST /api/beta/projects/:id/design-remarks",
  "PUT /api/beta/design-notes/:noteId/days",
  // Renovation projects: notes, stages, tasks, snags, holds, site measures, key moves.
  "POST /api/renovation/:id/design-notes",
  "POST /api/renovation/:id/timeline/notes",
  "POST /api/renovation/:id/hold",
  "POST /api/renovation/:id/hold/clear",
  "POST /api/renovation/:id/site-measures",
  "PATCH /api/renovation/site-measures/:recordId",
  "POST /api/renovation/:id/snags",
  "POST /api/renovation/snags/:defectId/close",
  "PATCH /api/renovation/:id/stages/:key",
  "POST /api/renovation/:id/stages/:key/start",
  "POST /api/renovation/:id/stages/:key/complete",
  "POST /api/renovation/:id/stages/:key/skip",
  "POST /api/renovation/:id/stages/:key/unskip",
  "POST /api/renovation/:id/tasks",
  "POST /api/renovation/checklist/:itemId/skip",
  "POST /api/renovation/checklist/:itemId/unskip",
  "POST /api/renovation/:id/key-moves",
  "PATCH /api/renovation/key-moves/:moveId",
  "PATCH /api/renovation/trade-tasks/:taskId",
  "PUT /api/renovation/trade-tasks/:taskId/assignees",
  "POST /api/renovation/trade-tasks/:taskId/start",
  "POST /api/renovation/trade-tasks/:taskId/complete",
  "POST /api/renovation/trade-tasks/:taskId/skip",
  "POST /api/renovation/trade-tasks/:taskId/unskip",
  // Event projects: notes, checklist, defects.
  "POST /api/projects/:id/notes",
  "POST /api/projects/:id/read",
  "POST /api/projects/:id/checklist",
  "PATCH /api/projects/checklist/:itemId",
  "POST /api/projects/:id/defects",
  "PATCH /api/projects/defects/:defectId",
  // Fleet: mileage and breakdown logs. (Component events are not here: they carry a cost, re-review of c86e7181.)
  "POST /api/fleet-maintenance/vehicles/:id/mileage",
  "POST /api/fleet-maintenance/vehicles/:id/breakdowns",
  "PATCH /api/fleet-maintenance/breakdowns/:caseId",
  // Holds, dates, crew and planning (no money, no stock).
  "PATCH /api/scm/mfg-sales-orders/:docNo/hold",
  "PUT /api/scm/mfg-sales-orders/:docNo/line-delivery-dates",
  "PUT /api/scm/mfg-sales-orders/:docNo/line-processing-dates",
  "PATCH /api/scm/mfg-purchase-orders/:id/hold",
  "PATCH /api/scm/production-orders/:id/hold",
  "PATCH /api/scm/delivery-orders-mfg/:id/hold",
  "PATCH /api/scm/delivery-orders-mfg/:id/arrival",
  "PUT /api/scm/delivery-orders-mfg/:id/crew",
  "PATCH /api/scm/delivery-planning/:type/:id/schedule",
  "PUT /api/scm/delivery-planning-row-marks",
  "PUT /api/scm/delivery-planning-row-order",
  "POST /api/scm/delivery-jobs/:sourceType/:sourceId/:leg/depart",
  "POST /api/scm/delivery-jobs/:sourceType/:sourceId/:leg/arrive",
  "POST /api/scm/trips/:id/location",
  // Production time logs.
  "POST /api/scm/production-orders/:id/hours/start",
  "POST /api/scm/production-orders/:id/hours/stop",
  // The person's own saved screen layouts (gap brief follow-up, 16 Dec 2026): their own rows; nothing shared, no data.
  // The /api/table-layouts prefix stays excluded in rules.ts; these three are let through there by name.
  "POST /api/table-layouts/:tableKey/layouts",
  "PATCH /api/table-layouts/:tableKey/layouts/:id",
  "PUT /api/table-layouts/:tableKey/layouts/:id",
]);

const isCustomer = (v: unknown): boolean => typeof v === "string" && v.trim().toLowerCase() === "customer";
const CUSTOMER_NOTE =
  "A customer note shows on the customer's tracking page, so it cannot be added after a chat yes. Add it as a service, supplier or sales note, or write the customer note in the app.";

/**
 * Fields that would make a listed route risky (re-review of c86e7181): a normal entry with one of these is refused, so
 * the AI app cannot publish to a customer or change a supplier on a chat "yes". "METHOD /path" -> why, or null.
 */
export const NORMAL_BODY_LIMITS: Readonly<Record<string, (body: Readonly<Record<string, unknown>>) => string | null>> = {
  "POST /api/assr/:id/notes": (b) => (isCustomer(b.category) ? CUSTOMER_NOTE : null),
  "POST /api/assr/:id/notes/:noteId/correct": (b) => (isCustomer(b.category) ? CUSTOMER_NOTE : null),
  "PATCH /api/renovation/trade-tasks/:taskId": (b) =>
    "supplierId" in b ? "Changing a trade task's supplier decides who is paid, so it cannot be done after a chat yes; change it in the app." : null,
};
