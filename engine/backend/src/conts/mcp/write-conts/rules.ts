// Conts only (Dream Crafter AI Connector writes): the tier rules for the engine's write routes, reviewed module by module
// (owner's brief, 13 Dec 2026). The generic words are in ../write/classify.ts; these are the engine's lists. Changing a
// line here changes the catalog: run `npm run gen:mcp-write-catalog` and commit the result.
import type { TierRules } from "../write/classify";
import { MCP_BLOCKED_PREFIXES } from "../access";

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
  ],
  overrides: {
    // Reviewed one by one: a plain-looking route that can cancel, charge or send outside.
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
