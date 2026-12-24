// Conts only (Dream Crafter AI Connector writes): the tier rules for the engine's write routes, reviewed module by module
// (owner's brief, 13 Dec 2026). The generic words are in ../write/classify.ts; these are the engine's lists. Changing a
// line here changes the catalog: run `npm run gen:mcp-write-catalog` and commit the result.
import type { TierRules } from "../write/classify";
import type { IdField } from "../write/types";
import { MCP_BLOCKED_PREFIXES } from "../access";
import { NORMAL_ALLOW } from "./normal-allow";

/** The read connector's blocked paths are never written either (sign-in, private mail, sync, outside portals, the
 *  connector itself), plus the engine's own internal doors. */
const EXCLUDED: ReadonlyArray<readonly [string, string]> = [
  ...MCP_BLOCKED_PREFIXES.map((p) => [p, "never through the AI connector (sign-in, private mail, sync, outside portals, server-to-server doors or the connector itself)"] as const),
  ["/api/pos", "POS PIN sign-in and sessions"],
  ["/api/presence", "the app's own online-status heartbeat"],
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
];

export const CONTS_TIER_RULES: TierRules = {
  excludedPrefixes: EXCLUDED,
  // Money, people and access: every write is high.
  highModules: ["accounting", "hr", "access", "announcements"],
  highPrefixes: [
    ["/api/brand-share", "makes or revokes a link brands outside the company open"],
    ["/api/scm/venture-portal-feed", "pushes to an outside portal"],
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
    "POST /api/beta/projects/:id/client-link": { tier: "high", reason: "makes a link the customer opens outside the company" },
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
