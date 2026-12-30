// Conts only (Dream Crafter AI Connector writes): the tier rules for the engine's write routes, reviewed module by module
// (owner's brief, 13 Dec 2026). The generic words are in ../write/classify.ts; these are the engine's lists. Changing a
// line here changes the catalog: run `npm run gen:mcp-write-catalog` and commit the result.
import type { TierRules } from "../write/classify";
import type { CatalogEntry, IdField } from "../write/types";
import { MCP_BLOCKED_PREFIXES } from "../access";
import { NORMAL_ALLOW } from "./normal-allow";

/** The read connector's blocked paths are never written either (sign-in, private mail, sync, outside portals, the
 *  connector itself), plus the engine's own internal doors. */
const EXCLUDED: ReadonlyArray<readonly [string, string]> = [
  ...MCP_BLOCKED_PREFIXES.map((p) => [p, "never through the AI connector (sign-in, private mail, sync, outside portals, server-to-server doors or the connector itself)"] as const),
  ["/api/pos", "POS PIN sign-in and sessions"],
  ["/api/presence", "the app's own online-status heartbeat"],
  ["/api/projects/:id/activity", "reporting a message or a person: only a person's own press in the app"],
  ["/api/admin", "system health operations (IT only)"],
  ["/api/scm/admin", "system administration (IT only)"],
  ["/api/settings/ai-connector", "the AI connector's own switches: only an admin on the Settings screen"],
  ["/api/udf", "screen field definitions (admin configuration of the app itself)"],
  ["/api/table-layouts", "screen column layouts (the app's own display settings)"],
  // Security review round 2 (engine HIGH): accounts and access are never changed by an AI app, even with approval:
  // sign-in as someone else, two-factor, passwords, invitations (their reply carries the invite link), companies,
  // deleting users, roles and positions, and staff bank accounts.
  ["/api/users", "user accounts, sign-in, invitations, passwords, two-factor and company access: only a person on the Team screen"],
  ["/api/roles", "roles and permissions: only a person on the Settings screen"],
  ["/api/positions", "positions and their permissions: only a person on the Settings screen"],
  ["/api/position-capabilities", "what each position may do: only a person on the Settings screen"],
  ["/api/position-policy", "each position's access policy: only a person on the Settings screen"],
  ["/api/scm/accounting/roles", "accounting roles and permissions: only a person on the Settings screen"],
  ["/api/scm/accounting/staff-bank", "staff bank accounts (where salaries and claims are paid)"],
  ["/api/ai-actions", "approving the AI connector's own high-risk changes: only the person, in the app"],
  ["/api/doc-pdfs", "the printed-PDF copies the screen keeps (only the screen uploads them)"],
  ["/api/conts-ir-crm", "the IR CRM's own server-to-server door, opened with its key only"],
  ["/api/scm/mfg-sales-orders/ir-quote", "marks an IR CRM quotation as ordered: only New Sales Order does, after the order is saved"],
  ["/api/scm/payment-vouchers/owners", "records owners as paid: only the Unit report's Paid does, which also asks whether Payouts is sending the money"],
  // Owner rule (gap brief, 16 Dec 2026): nothing new leaves the company through the AI connector, even with approval.
  ["/api/scm/venture-portal-feed", "sends company orders to an outside portal: nothing new leaves the company through the AI connector (owner rule)"],
  ["/api/brand-share", "makes or revokes a link brands outside the company open: nothing new leaves the company through the AI connector (owner rule)"],
];

export const CONTS_TIER_RULES: TierRules = {
  excludedPrefixes: EXCLUDED,
  // Money, people and access: every write is high.
  highModules: ["accounting", "hr", "access", "announcements"],
  highPrefixes: [
    ["/api/scm/delivery-messages", "sends WhatsApp messages to customers"],
    ["/api/settings", "system-wide settings (email channels, branding)"],
    ["/api/branding", "the company's letterhead and payment details on every document"],
    ["/api/document-types", "document numbering for the whole company"],
    ["/api/scm/so-settings", "sales order rules for the whole company"],
    ["/api/scm/currencies", "exchange rates used on money documents"],
    // Security review round 2 (MED): approvals, confirmations, stock adjustments and goods received.
    ["/api/scm/po-amendments", "approves or changes a purchase order already with the supplier"],
    ["/api/scm/so-amendments", "approves or changes a confirmed sales order"],
    ["/api/sales/entries/change-requests", "approves or rejects a change to a recorded sale"],
    ["/api/beta/amendment-requests", "approves or rejects a customer's amendment request"],
    ["/api/scm/inventory/adjustments", "adjusts stock quantities and their value"],
    ["/api/scm/stock-transfers", "moves stock between locations"],
    ["/api/projects/stock-transfers", "confirms or reverses a stock transfer to a project"],
    ["/api/scm/grns", "goods received: stock in and what is owed to the supplier"],
    ["/api/scm/onsite-twin/grn", "goods received on site: stock in and what is owed to the supplier"],
    ["/api/scm/purchase-consignment-receives", "consignment goods received from a supplier"],
    ["/api/scm/purchase-returns", "returns goods to a supplier (stock and money)"],
    ["/api/scm/purchase-consignment-returns", "returns consignment goods to a supplier"],
    ["/api/scm/slips", "confirms a delivery slip"],
    // Independent review of 8cbe2dde (blocker 1): stock, price and finance areas.
    ["/api/scm/warehouse", "stock in, stock out and transfers between racks"],
    ["/api/scm/site-receipts", "goods received on site (stock in)"],
    ["/api/scm/stock-takes", "stock counts that adjust stock"],
    ["/api/projects/finance", "a project's money lines"],
    ["/api/projects/cost-rates", "cost rates used for every project"],
    ["/api/scm/renovation/po-instalments", "releases a supplier instalment (money)"],
    ["/api/scm/purchase-consignment-orders", "orders consignment stock from a supplier"],
  ],
  normalAllow: NORMAL_ALLOW,
  overrides: {
    // Reviewed one by one: a plain-looking route that can cancel, charge or send outside.
    "POST /api/assr/:id/approve": { tier: "high", reason: "approves a service case (its charges and the work)" },
    "POST /api/beta/projects/:id/client-link": { tier: "excluded", reason: "makes a link the customer opens outside the company: nothing new leaves the company through the AI connector (owner rule)" },
    // Gap brief (16 Dec 2026), closed on purpose when the record became readable: the company's bank details printed on
    // every document, the email channels that decide what goes outside, and departments (their lead approves for them).
    "PUT /api/branding": { tier: "excluded", reason: "the company's payment details (bank account) printed on every document: no bank account goes through the AI connector" },
    "PATCH /api/settings/email": { tier: "excluded", reason: "the email channels decide what is sent outside the company: only an admin on the Settings screen" },
    "POST /api/departments": { tier: "excluded", reason: "departments and their leads decide who approves for whom: only a person on the Team screen" },
    "PATCH /api/departments/:id": { tier: "excluded", reason: "departments and their leads decide who approves for whom: only a person on the Team screen" },
    "POST /api/projects/contractors/:id/share-link": { tier: "excluded", reason: "makes a link an outside contractor opens: nothing new leaves the company through the AI connector (owner rule)" },
    // The person's own saved screen layouts (gap brief follow-up, 16 Dec 2026): their own rows only, read back from their
    // own list. A company default and a shared layout stay closed (the /api/table-layouts prefix above). Saving the live
    // arrangement (PUT /:tableKey) also deletes the person's older copies under other companies, so it stays closed too.
    "POST /api/table-layouts/:tableKey/layouts": { tier: "normal", reason: "saves a new layout of the person's own (their own row, nothing shared)" },
    "PATCH /api/table-layouts/:tableKey/layouts/:id": { tier: "normal", reason: "renames a layout of the person's own (their own row, nothing shared)" },
    "PUT /api/table-layouts/:tableKey/layouts/:id": { tier: "normal", reason: "replaces the columns of a layout of the person's own (their own row, nothing shared)" },
    "POST /api/scm/mfg-sales-orders/:docNo/amendments": { tier: "high", reason: "changes a confirmed sales order (price, items)" },
    "POST /api/beta/projects/:id/amendments": { tier: "high", reason: "changes a signed project's scope and price" },
    "POST /api/assr/:id/transition": { tier: "high", reason: "moving a case to completed emails the customer a survey" },
    "PATCH /api/scm/delivery-orders-mfg/:id/status": { tier: "high", reason: "can cancel a delivery order or mark it signed" },
    "PATCH /api/scm/mfg-sales-orders/:docNo/status": { tier: "high", reason: "can cancel or close a sales order" },
    "PATCH /api/scm/consignment-orders/:docNo/status": { tier: "high", reason: "can cancel a consignment order" },
    "PATCH /api/scm/mfg-purchase-orders/:id/confirm": { tier: "high", reason: "confirms an order with the supplier (money committed)" },
    "PATCH /api/scm/grns/:id/post": { tier: "high", reason: "posts goods received into stock and the payables" },
    "POST /api/renovation/:id/handover": { tier: "high", reason: "hands the property over and records the customer's signature" },
    "POST /api/scm/mfg-sales-orders/:docNo/money/refund": { tier: "high", reason: "refunds the customer" },
    // Independent review of #1776 (MUST-FIX 3-6): whole lists replaced, fields reset when left out, data sent outside,
    // and a scheme that changes open months.
    "PUT /api/scm/model-free-gifts": { tier: "excluded", reason: "replaces a model's whole free-gift list: its lines can be dropped by leaving them out (a dropped line is a delete), and the card cannot show it honestly" },
    "PATCH /api/scm/quotes/:id": { tier: "excluded", reason: "replaces a quotation's whole cart: its lines can be dropped by leaving them out (a dropped line is a delete), and the card cannot show it honestly" },
    "PUT /api/scm/pos-cart": { tier: "excluded", reason: "replaces the till's whole cart: its lines can be dropped by leaving them out (a dropped line is a delete), and the card cannot show it honestly" },
    "PUT /api/scm/accounting/reports/layout": { tier: "excluded", reason: "replaces the company's whole report layout: its lines can be dropped by leaving them out (a dropped line is a delete), and the card cannot show it honestly" },
    "PUT /api/scm/sofa-combos/:id": { tier: "excluded", reason: "replaces a combo's whole price lists and recalculates the master cost on another row: its lines can be dropped by leaving them out (a dropped line is a delete), and the card cannot show it honestly" },
    "PUT /api/scm/pos-pools/sofa-combos/:id": { tier: "excluded", reason: "replaces a combo's whole price lists and recalculates the master cost on another row: its lines can be dropped by leaving them out (a dropped line is a delete), and the card cannot show it honestly" },
    "PUT /api/scm/accounting/reports/reno-performance/rates": { tier: "excluded", reason: "saves a month's whole set of percentages, or takes the set back: a set taken back is a delete, and the AI connector never deletes anything" },
    "PUT /api/scm/accounting/einvoice/settings": { tier: "excluded", reason: "replaces the company's whole e-invoice settings: a field left out is reset, not kept, so the card would not show what really changes" },
    "PUT /api/scm/accounting/everyday-expense": { tier: "excluded", reason: "replaces the everyday-expense setting: a field left out is reset, not kept, so the card would not show what really changes" },
    "PUT /api/scm/accounting/daily-close": { tier: "excluded", reason: "saves a day's whole cash count, and the screen's read of it is shaped differently: a field left out is reset, not kept, so the card would not show what really changes" },
    "PUT /api/scm/delivery-fees/special": { tier: "excluded", reason: "replaces the special delivery fees: a field left out is reset, not kept, so the card would not show what really changes" },
    "PUT /api/scm/accounting/reno-alert-settings": { tier: "excluded", reason: "sets the email addresses alerts are sent to, any address: nothing new leaves the company through the AI connector (owner rule)" },
    "POST /api/scm/autocount-outbox/:id/send-now": { tier: "excluded", reason: "sends a document to the outside accounting system now: nothing new leaves the company through the AI connector (owner rule)" },
    "POST /api/scm/autocount-outbox/:id/requeue": { tier: "excluded", reason: "queues a document to be sent to the outside accounting system: nothing new leaves the company through the AI connector (owner rule)" },
    "POST /api/scm/mfg-purchase-orders/:id/send-to-supplier": { tier: "excluded", reason: "emails the order to the supplier: nothing new leaves the company through the AI connector (owner rule)" },
    "POST /api/scm/mfg-products": { tier: "excluded", reason: "a new product is pushed to the Venture Portal outside the company: nothing new leaves the company through the AI connector (owner rule). Could reopen if the owner accepts the portal push" },
    "POST /api/scm/product-models": { tier: "excluded", reason: "a new model is pushed to the Venture Portal outside the company: nothing new leaves the company through the AI connector (owner rule). Could reopen if the owner accepts the portal push" },
    "POST /api/scm/special-addons": { tier: "excluded", reason: "a new add-on is pushed to the Venture Portal outside the company: nothing new leaves the company through the AI connector (owner rule). Could reopen if the owner accepts the portal push" },
    "PATCH /api/projects/contractors/:id": { tier: "excluded", reason: "sets how much of the calendar an outside contractor's share link exports: nothing new leaves the company through the AI connector (owner rule)" },
    "POST /api/assr/:id/track-link": { tier: "excluded", reason: "makes the tracking link the customer opens outside the company: nothing new leaves the company through the AI connector (owner rule)" },
    "POST /api/assr/:id/survey-token": { tier: "excluded", reason: "makes the survey link the customer opens outside the company: nothing new leaves the company through the AI connector (owner rule)" },
    "POST /api/assr/:id/supplier-link": { tier: "excluded", reason: "makes the link a supplier opens outside the company: nothing new leaves the company through the AI connector (owner rule)" },
    "POST /api/assr/:id/sales-link": { tier: "excluded", reason: "makes the link opened outside the company: nothing new leaves the company through the AI connector (owner rule)" },
    "POST /api/scm/product-models/:id/generate-skus": { tier: "excluded", reason: "makes new products, which are pushed to the Venture Portal outside the company: nothing new leaves the company through the AI connector (owner rule)" },
    // Second review of #1779, item 2.
    "POST /api/scm/mfg-products/batch-import": { tier: "excluded", reason: "new products are pushed to the Venture Portal outside the company: nothing new leaves the company through the AI connector (owner rule)" },
    "POST /api/scm/mfg-purchase-orders/bulk-supplier-date": { tier: "excluded", reason: "pushes the orders to AutoCount outside the company, and the line dates it changes are not on the card: only a person in the app" },
    // Carried onto main 25 Dec 2026: the route came after the first review. The card shows the bank movement, but the
    // receipt only by its number, so the customer and the amount being confirmed could not be checked before it posts.
    "POST /api/scm/accounting/bank/lines/:id/confirm-receipt": { tier: "excluded", reason: "it posts a receipt the card can only name by its number, not show: only a person on the bank screen" },
    "POST /api/scm/production-orders/bulk-supplier-date": { tier: "excluded", reason: "with applyToLines it changes the line dates too, which are not on the card: only a person in the app" },
    "POST /api/scm/accounting/renovation-opening/autocount-contract": { tier: "excluded", reason: "switches the merged customer off (is_active = false), a soft delete: the AI connector never deletes anything" },
    "PUT /api/scm/renovation/paid-stages/auto": { tier: "excluded", reason: "lets the system issue invoices by itself for the whole company: only a person on the Self-check screen" },
    "POST /api/scm/renovation/paid-stages/run": { tier: "excluded", reason: "issues several invoices in one go, which the card cannot list before it does: only a person on the Self-check screen" },
    "PUT /api/scm/renovation/sales-orders/:docNo/payment-terms": { tier: "excluded", reason: "it changes what the customer is billed and can issue invoices, which the card cannot show: only a person on the order page" },
    "PUT /api/scm/renovation/sales-orders/:docNo/bill-hold": { tier: "excluded", reason: "taking the hold off issues the invoices that waited, which the card cannot show: only a person on the order page" },
    "POST /api/scm/commission/schemes": { tier: "excluded", reason: "a new scheme goes live at once and changes the commission of open months, which the card cannot show: only a person in the app" },
  },
};

const DRIVER = { from: "/api/scm/drivers", what: "driver", name: ["name", "driver_code"] } as const;
const HELPER = { from: "/api/scm/helpers", what: "helper", name: ["name", "helper_code"] } as const;
const LORRY = { from: "/api/scm/lorries", what: "lorry", name: ["plate"] } as const;

/**
 * The fields of a route whose handler does not show them to the generator (it reads the body through a schema or a
 * helper), so the AI was offered an action with no fields (drill, 25 Dec 2026). Strict: nothing else is sent.
 * tests/mcpDeliveryFields.test.ts fails when a list here and its handler part.
 */
export const CONTS_BODY_FIELDS: Readonly<Record<string, { keys: readonly string[]; ids?: Readonly<Record<string, IdField>> }>> = {
  // scm/routes/delivery-planning.ts scheduleSchema
  "PATCH /api/scm/delivery-planning/:type/:id/schedule": {
    keys: ["scheduleDate", "deliveryState", "jobKind", "tripId", "lorryId", "driverId", "helper1Id", "helper2Id", "tripDate", "warehouseId", "stopNo", "etaOffsetS", "legDistanceM", "legDurationS", "threePlCostSen"],
    ids: {
      tripId: { from: "/api/scm/trips/{id}", what: "trip", name: ["trip_no", "trip_date"], before: ["tripId", "tripNo"] },
      lorryId: { ...LORRY, before: ["lorryId", "lorryPlate"] },
      driverId: { ...DRIVER, before: ["driverId", "driverName"] },
      helper1Id: { ...HELPER, before: ["helper1Id", "helper1Name"] },
      helper2Id: { ...HELPER, before: ["helper2Id", "helper2Name"] },
    },
  },
  // scm/lib/crew-seats.ts resolveCrewSeats
  "PUT /api/scm/delivery-orders-mfg/:id/crew": {
    keys: ["driver1Id", "driver2Id", "helper1Id", "helper2Id", "lorryId"],
    ids: {
      driver1Id: { ...DRIVER, before: ["driver_1_id", "driver_1_name"] },
      driver2Id: { ...DRIVER, before: ["driver_2_id", "driver_2_name"] },
      helper1Id: { ...HELPER, before: ["helper_1_id", "helper_1_name"] },
      helper2Id: { ...HELPER, before: ["helper_2_id", "helper_2_name"] },
      lorryId: { ...LORRY, before: ["lorry_id", "lorry_plate"] },
    },
  },
};

/**
 * The record a write reads "before" (and the stale check compares), where the generator cannot line one up by path
 * (independent review of 8cbe2dde, item 4). "METHOD /path" -> the GET; its parameters fill from the write's by
 * position. A high-tier entry with no read route is not offered at all (../write/flow.ts).
 */
export const CONTS_READ_OVERRIDES: Readonly<Record<string, string>> = {
  "PUT /api/scm/renovation-so-info/:docNo": "/api/scm/renovation-so-info/so/:docNo",
  "PUT /api/scm/renovation-so-info/:docNo/brand": "/api/scm/renovation-so-info/so/:docNo",
  "PUT /api/scm/renovation-so-info/:docNo/line-order": "/api/scm/renovation-so-info/so/:docNo",
  "PUT /api/scm/renovation-so-info/:docNo/lines/:itemId/spec": "/api/scm/renovation-so-info/so/:docNo",
  "PUT /api/scm/renovation-so-info/:docNo/rooms": "/api/scm/renovation-so-info/so/:docNo",
  "PUT /api/scm/renovation/purchase-orders/:poId/schedule": "/api/scm/renovation/purchase-orders/:poId/schedule",
  "POST /api/scm/renovation/purchase-orders/:poId/schedule/default": "/api/scm/renovation/purchase-orders/:poId/schedule",
  "PATCH /api/scm/delivery-planning/:type/:id/schedule": "/api/scm/delivery-planning/:type/:id/schedule",
  "PATCH /api/scm/categories/:id/hero-meta": "/api/scm/categories/:id/hero-meta",
};

/**
 * A high-tier write on one record whose list is the only read, where the generator cannot infer the field (its
 * parameter is not named id, code or key). Each list was checked: its items carry that field. "METHOD /path" -> the
 * list GET and the field; the item whose field equals the write's last parameter is the "before".
 */
export const CONTS_READ_PICKS: Readonly<Record<string, { read: string; readPick: NonNullable<CatalogEntry["readPick"]> } | null>> = {
  // The list names its records by another field than the address does.
  "PATCH /api/renovation/flow-steps/:key": { read: "/api/renovation/flow-steps", readPick: { field: "step_key" } },
  "PUT /api/renovation/flow-steps/:key/sla": { read: "/api/renovation/flow-steps", readPick: { field: "step_key" } },
  "PATCH /api/scm/accounting/accounts/:code": { read: "/api/scm/accounting/accounts", readPick: { field: "account_code" } },
  "PATCH /api/renovation/people/:personId": { read: "/api/renovation/people", readPick: { field: "id" } },
  "PUT /api/scm/state-warehouse-mappings/:state": { read: "/api/scm/state-warehouse-mappings", readPick: { field: "state", in: "mappings" } },
  "PUT /api/projects/cost-rates/:brand": { read: "/api/projects/cost-rates", readPick: { field: "brand" } },
  "PATCH /api/scm/renovation-catalog/groups/:code": { read: "/api/scm/renovation-catalog", readPick: { field: "code", in: "groups" } },
  "PATCH /api/scm/renovation-catalog/sub-categories/:code": { read: "/api/scm/renovation-catalog", readPick: { field: "code", in: "subCategories" } },
  "PATCH /api/scm/renovation-catalog/uoms/:code": { read: "/api/scm/renovation-catalog", readPick: { field: "code", in: "uoms" } },
  "PATCH /api/renovation/layouts/:listId": { read: "/api/renovation/property-lists", readPick: { field: "id", in: "layouts" } },
  "PATCH /api/renovation/property-types/:listId": { read: "/api/renovation/property-lists", readPick: { field: "id", in: "propertyTypes" } },
  "PATCH /api/assr/portal/targets/:id": { read: "/api/assr/portal/priority-targets", readPick: { field: "id", in: "targets" } },
  // Gap brief follow-up (16 Dec 2026): lists checked one by one.
  "PATCH /api/scm/production-orders/sku-composition/:rowId": { read: "/api/scm/production-orders/sku-composition", readPick: { field: "id", in: "rows" } },
  "POST /api/sales/entries/change-requests/:reqId/reject": { read: "/api/sales/entries/change-requests", readPick: { field: "id" } },
  "PATCH /api/table-layouts/:tableKey/layouts/:id": { read: "/api/table-layouts/:tableKey/layouts", readPick: { field: "id", in: "layouts" } },
  "PUT /api/table-layouts/:tableKey/layouts/:id": { read: "/api/table-layouts/:tableKey/layouts", readPick: { field: "id", in: "layouts" } },
  // null: the list cannot show the record (it answers names only without ?full=1, or needs a query the read cannot send).
  "PATCH /api/projects/brands/:id": null,
  "PATCH /api/scm/lorry-service-records/:id": null,
};

/**
 * POSTs that only add a new record, reviewed handler by handler (owner's gap brief, 16 Dec 2026): nothing exists to read
 * before them, so the approval screen shows every field the new record will have. A POST that also changes a record
 * that already exists, runs a whole batch, sends anything, or posts money to the ledger is not listed: it stays
 * unoffered until it has a read of what it changes.
 */
export const CONTS_CREATES: ReadonlySet<string> = new Set<string>([
  "POST /api/assr/creditors/create",
  "POST /api/assr/portal/profiles",
  "POST /api/document-types",
  "POST /api/fleet-maintenance/workshops",
  "POST /api/memos",
  "POST /api/projects/brands",
  "POST /api/projects/event-types",
  "POST /api/renovation/people",
  "POST /api/renovation/types",
  "POST /api/renovation/work-types",
  "POST /api/scm/accounting/accounts",
  "POST /api/scm/accounting/debtors",
  "POST /api/scm/accounting/petty-cash/floats",
  "POST /api/scm/accounting/sub-departments",
  "POST /api/scm/addons",
  "POST /api/scm/categories",
  "POST /api/scm/currencies",
  "POST /api/scm/delivery-planning-regions",
  "POST /api/scm/delivery-rate-cards",
  "POST /api/scm/delivery-residence-rules",
  "POST /api/scm/delivery-zones",
  "POST /api/scm/driver-leave",
  "POST /api/scm/drivers",
  "POST /api/scm/free-item-campaigns",
  "POST /api/scm/helpers",
  "POST /api/scm/hr/item-kpi",
  "POST /api/scm/hr/override-levels",
  "POST /api/scm/hr/profiles",
  "POST /api/scm/localities",
  "POST /api/scm/lorries",
  "POST /api/scm/lorry-service-records",
  "POST /api/scm/other-debtors",
  "POST /api/scm/personal-quick-picks",
  "POST /api/scm/pwp-rules",
  "POST /api/scm/quotes",
  "POST /api/scm/renovation-catalog/sub-categories",
  "POST /api/scm/renovation-catalog/uoms",
  "POST /api/scm/so-dropdown-options",
  "POST /api/scm/suppliers",
  "POST /api/scm/threepl-companies",
  "POST /api/scm/production-orders/sku-composition",
  // Gap brief follow-up (16 Dec 2026): a commission payout, and the month's settlement (several payouts in one go),
  // only add payout records (taken back later by void, which keeps them); nothing is posted to the ledger.
  "POST /api/scm/commission/payouts",
  "POST /api/scm/commission/payouts/batch",
]);

/**
 * A read that needs a query value from the body (independent review of #1776, MUST-FIX 8): "METHOD /path" -> query
 * parameter -> body key. The record read is the one the body names; the value is sent encoded, and a body without it
 * proposes nothing.
 */
export const CONTS_READ_QUERY: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  "PUT /api/scm/mrp-supplier-lead-times": { supplierId: "supplierId" },
};

/**
 * Body fields an AI app may not send on a route (independent review of #1776, MUST-FIX 6): they choose who holds a
 * float or who a person signs in as, which are grants, not data. Personal ID and bank numbers are refused on every
 * route (../access.ts PERSONAL_ID_KEY).
 */
export const CONTS_BODY_DROP: Readonly<Record<string, readonly string[]>> = {
  "POST /api/renovation/people": ["userId", "user_id"],
  "POST /api/scm/accounting/petty-cash/floats": ["keeperUserId", "keeper_user_id"],
  // Second review of #1776, item 2: the same grants on the edits, and the sweep of every offered body for a user
  // binding, keeper, manager or permission field. A team member's user and role decide who sees the project; an HR
  // profile's staff is who it pays; a checklist item's required permission decides who may tick it. Announcement
  // audiences, notification lists and a checklist item's owner are who is told or who does a task, not a grant.
  "PATCH /api/scm/accounting/petty-cash/floats/:id": ["keeperUserId", "keeper_user_id"],
  "PATCH /api/renovation/people/:personId": ["userId", "user_id"],
  "POST /api/projects/:id/team": ["user_id", "userId", "role"],
  "POST /api/scm/hr/profiles": ["staffId", "staff_id"],
  "POST /api/projects/:id/checklist": ["required_perm", "requiredPerm"],
  "POST /api/projects/checklist-templates/:id/items": ["required_perm", "requiredPerm"],
};

/**
 * Bulk actions on records the body names (gap brief follow-up, 16 Dec 2026): each record is read alone as the person
 * before the proposal, shown on the approval card as it is now, and read again at approval (../write/types.ts `each`).
 * Reviewed handler by handler: the route changes only the records listed in `key`, each in the person's company.
 */
export const CONTS_EACH: Readonly<Record<string, NonNullable<CatalogEntry["each"]>>> = {
  "POST /api/assr/bulk/assign": { key: "ids", read: "/api/assr/:id{[0-9]+}", show: ["assr_no", "customer_name", "assigned_to", "assigned_to_name"], idType: "number" },
  "POST /api/assr/bulk/unarchive": { key: "ids", read: "/api/assr/:id{[0-9]+}", show: ["assr_no", "customer_name", "archived_at"], idType: "number" },
};

/**
 * Whole-run actions whose route works out what it would do without writing (gap brief follow-up: reuse the route's own
 * dry run). Each was read to check its dry run returns before any write. `flag`: the same route with that key true;
 * `path`: the route's separate preview, which takes the same body.
 */
export const CONTS_PREVIEWS: Readonly<Record<string, NonNullable<CatalogEntry["preview"]>>> = {
  "POST /api/scm/accounting/opening/deposits": { flag: "dryRun" },
  "POST /api/scm/accounting/renovation-opening/apply": { path: "/api/scm/accounting/renovation-opening/preview" },
};

/**
 * Whole-set replaces (gap brief follow-up): the route sets every field from the body, so a field left out is reset.
 * Each GET was checked to answer the same field names the PUT takes; `except` names what the GET adds that is not a
 * setting.
 */
export const CONTS_REPLACE_ALL: Readonly<Record<string, NonNullable<CatalogEntry["replaceAll"]>>> = {
  "PUT /api/scm/accounting/project-limit-settings": {},
  "PUT /api/scm/accounting/todo/settings": { except: ["mayEdit"] },
};
