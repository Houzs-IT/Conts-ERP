// Conts only (Dream Crafter AI Connector writes): the tier rules for the engine's write routes, reviewed module by module
// (owner's brief, 13 Dec 2026). The generic words are in ../write/classify.ts; these are the engine's lists. Changing a
// line here changes the catalog: run `npm run gen:mcp-write-catalog` and commit the result.
import type { TierRules } from "../write/classify";
import type { CatalogEntry } from "../write/types";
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
  "POST /api/scm/commission/schemes",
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
  "POST /api/scm/mfg-products",
  "POST /api/scm/other-debtors",
  "POST /api/scm/personal-quick-picks",
  "POST /api/scm/product-models",
  "POST /api/scm/pwp-rules",
  "POST /api/scm/quotes",
  "POST /api/scm/renovation-catalog/sub-categories",
  "POST /api/scm/renovation-catalog/uoms",
  "POST /api/scm/so-dropdown-options",
  "POST /api/scm/special-addons",
  "POST /api/scm/suppliers",
  "POST /api/scm/threepl-companies",
  "POST /api/scm/production-orders/sku-composition",
]);
