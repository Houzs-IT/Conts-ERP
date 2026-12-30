// Conts only (not part of Houzs's code): what a Property OS role may do in these screens.
//
// Management sets each role's level per area on Property OS's Permissions chart. The sign-on carries
// those levels here (signed, see sso.ts); this file turns them into the engine's own page access and
// permission keys, and keeps them per role in app_settings so every request by that role follows them.
import type { Env } from "../types";
import { PAGES, type AccessLevel } from "../services/pageAccess";
import { ledgerPermissions } from "./ledger-access";

export type ContsLevel = "none" | "view" | "edit" | "full";
const LEVELS: ContsLevel[] = ["none", "view", "edit", "full"];
const rank = (l: ContsLevel) => LEVELS.indexOf(l);

/** Property OS area -> the engine page it covers (the page and everything under it). */
const AREA_PAGE: Record<string, string> = {
  scSales: "scm.sales",
  scConsignment: "scm.consignment",
  scProcurement: "scm.procurement",
  scTransportPlan: "scm.transportation",
  scWarehouse: "scm.warehouse",
  scInvoices: "scm.finance",
  serviceCases: "service_cases",
  projects: "projects",
};
export const CONTS_AREAS = Object.keys(AREA_PAGE);
/** Areas split off one of the eight above after sign-ons carried them (split permission areas, part 2): each covers
 *  one page under its parent's. A sign-on without one (Property OS before the split) gives it the parent's level.
 *  `shell` is the page whose screen it opens inside (the route guard of /projects and /assr): it opens at view when
 *  the sub-area is open, so the screen loads; the parent's other pages keep the parent's level. */
const SUB_AREAS: Record<string, { parent: string; page: string; shell?: string }> = {
  scProduction: { parent: "scProcurement", page: "scm.procurement.production" },
  serviceMetrics: { parent: "serviceCases", page: "service_cases.metrics", shell: "service_cases" },
  projectDefects: { parent: "projects", page: "projects.defects", shell: "projects" },
  projectHandover: { parent: "projects", page: "projects.handover", shell: "projects" },
  projectFinances: { parent: "projects", page: "projects.finances", shell: "projects" },
  projectSettings: { parent: "projects", page: "projects.maintenance", shell: "projects" },
  serviceSettings: { parent: "serviceCases", page: "service_cases.settings", shell: "service_cases" },
  serviceMyCases: { parent: "serviceCases", page: "service_cases.my_cases", shell: "service_cases" },
  scQuotations: { parent: "scSales", page: "scm.sales.quotations", shell: "scm.sales.orders" },
  scPackages: { parent: "scSales", page: "scm.sales.packages", shell: "scm.sales.orders" },
  scVariationOrders: { parent: "scSales", page: "scm.sales.amendments", shell: "scm.sales.orders" },
  scDeliveryOrders: { parent: "scSales", page: "scm.sales.delivery" },
  scDeliveryReturns: { parent: "scSales", page: "scm.sales.returns" },
  scProducts: { parent: "scProcurement", page: "scm.procurement.products" },
  scSuppliers: { parent: "scProcurement", page: "scm.procurement.suppliers" },
  scGoodsReceipt: { parent: "scProcurement", page: "scm.procurement.grn" },
  scStockAdjustments: { parent: "scWarehouse", page: "scm.warehouse.adjustments" },
  scStockTransfers: { parent: "scWarehouse", page: "scm.warehouse.transfers" },
  scStockTakes: { parent: "scWarehouse", page: "scm.warehouse.stock_take" },
};
const SPLIT_AREAS = [...CONTS_AREAS, ...Object.keys(SUB_AREAS)];
const POWER_AREAS: Record<string, (levelsBeforeSplit: ContsAccess) => ContsLevel> = {
  soPickSalesperson: () => "none",
  soSeeAllOrders: (levelsBeforeSplit) => levelsBeforeSplit.scInvoices,
  renoTerms: (levelsBeforeSplit) => (levelsBeforeSplit.scSales === "full" ? "full" : "none"),
  renoTermsSigned: () => "none",
  renoBillOwn: (levelsBeforeSplit) => (rank(levelsBeforeSplit.scSales) >= 2 ? levelsBeforeSplit.scSales : "none"),
  skuCreate: () => "none",
  skuEdit: () => "none",
  soPriceOverride: () => "none",
  soRemoveProcessingDate: () => "none",
  productSetupEdit: () => "none",
  poAmendRaise: () => "none",
  poAmendApprove: () => "none",
  stockTakeSupervise: () => "none",
};
const SUPPLY_CHAIN_AREAS = [
  "scSales", "scQuotations", "scPackages", "scVariationOrders", "scDeliveryOrders", "scDeliveryReturns",
  "scConsignment", "scProcurement", "scProducts", "scSuppliers", "scGoodsReceipt", "scProduction", "scTransportPlan", "scWarehouse",
  "scStockAdjustments", "scStockTransfers", "scStockTakes", "scInvoices", "scHinlimStock",
];
/** Invoices sit inside Sales and Procurement here but are their own area in Property OS. */
const INVOICE_PAGES = ["scm.sales.invoices", "scm.procurement.pi"];
/** Profit and cost views inside an area: open only at Full. */
const MONEY_PAGES: Record<string, string> = { "projects.finances": "projectFinances", "service_cases.pnl": "serviceCases" };

export type ContsAccess = Record<string, ContsLevel>;

/** The Ledger area (finance phase 1): not one of the eight above. It never counts towards Full
 *  everywhere, and a sign-on without it (Property OS before the area existed) reads as none. */
export const LEDGER_AREA = "ledger";

/** Mail Center (CONTS-0004): like the Ledger, outside the eight above and none when a sign-on leaves it out.
 *  View or Edit opens the inbox (what each person reads is still set per mailbox); Full also manages mailboxes. */
export const MAIL_AREA = "mail";
/** Design overrides: given one by one on Property OS, none when a sign-on leaves it out. Edit or Full holds the key. */
export const DESIGN_OVERRIDE_AREA = "designOverride";
/** Hinlim stock status: given one by one on Property OS, none when a sign-on leaves it out. Any level opens the page at
 *  view, as it has no writes. */
export const HINLIM_STOCK_AREA = "scHinlimStock";
const HINLIM_STOCK_PAGE = "scm.procurement.hinlim_stock";
const OPTIONAL_AREAS = [LEDGER_AREA, MAIL_AREA, DESIGN_OVERRIDE_AREA, HINLIM_STOCK_AREA];

/** Reads the levels out of a sign-on, refusing anything that is not a known area and level. */
export function parseContsAccess(raw: unknown): ContsAccess | null {
  if (!raw || typeof raw !== "object") return null;
  const out: ContsAccess = {};
  for (const area of CONTS_AREAS) {
    const level = (raw as Record<string, unknown>)[area];
    if (typeof level !== "string" || !LEVELS.includes(level as ContsLevel)) return null;
    out[area] = level as ContsLevel;
  }
  for (const [area, { parent }] of Object.entries(SUB_AREAS)) {
    const level = (raw as Record<string, unknown>)[area] ?? out[parent];
    if (typeof level !== "string" || !LEVELS.includes(level as ContsLevel)) return null;
    out[area] = level as ContsLevel;
  }
  for (const [area, levelBeforeSplit] of Object.entries(POWER_AREAS)) {
    const level = (raw as Record<string, unknown>)[area] ?? levelBeforeSplit(out);
    if (typeof level !== "string" || !LEVELS.includes(level as ContsLevel)) return null;
    out[area] = level as ContsLevel;
  }
  for (const area of OPTIONAL_AREAS) {
    const level = (raw as Record<string, unknown>)[area];
    if (level !== undefined && (typeof level !== "string" || !LEVELS.includes(level as ContsLevel))) return null;
    out[area] = (level as ContsLevel | undefined) ?? "none";
  }
  return out;
}

const ledgerOf = (a: ContsAccess): ContsLevel => a[LEDGER_AREA] ?? "none";
const mailOf = (a: ContsAccess): ContsLevel => a[MAIL_AREA] ?? "none";
export const isFullEverywhere = (a: ContsAccess) => SPLIT_AREAS.every((k) => a[k] === "full");
export const hasAnyAccess = (a: ContsAccess) =>
  SPLIT_AREAS.some((k) => a[k] !== "none") || OPTIONAL_AREAS.some((k) => (a[k] ?? "none") !== "none");

/** The engine's page access for those levels. Every page is stated, so nothing is left to inherit. */
export function contsPageAccess(a: ContsAccess): Record<string, AccessLevel> {
  const out: Record<string, AccessLevel> = {};
  for (const p of PAGES) out[p.key] = "none";
  for (const [area, page] of Object.entries(AREA_PAGE)) {
    for (const p of PAGES) if (p.key === page || p.key.startsWith(page + ".")) out[p.key] = a[area];
  }
  for (const [area, { parent, page, shell }] of Object.entries(SUB_AREAS)) {
    const level = a[area] ?? a[parent];
    for (const p of PAGES) if (p.key === page || p.key.startsWith(page + ".")) out[p.key] = level;
    if (shell && shell in out && out[shell] === "none" && level !== "none") out[shell] = "view";
  }
  for (const key of INVOICE_PAGES) if (key in out) out[key] = a.scInvoices;
  if (HINLIM_STOCK_PAGE in out) out[HINLIM_STOCK_PAGE] = (a[HINLIM_STOCK_AREA] ?? "none") === "none" ? "none" : "view";
  // The ledger screens sit on the accounting page: it opens at the higher of Invoices and Ledger.
  if ("scm.finance.accounting" in out && rank(ledgerOf(a)) > rank(out["scm.finance.accounting"] as ContsLevel)) {
    out["scm.finance.accounting"] = ledgerOf(a);
  }
  for (const [key, area] of Object.entries(MONEY_PAGES)) if (key in out) out[key] = a[area] === "full" ? "full" : "none";
  // The supply chain umbrella only opens the menu group; each page under it keeps its own level.
  if ("scm" in out) out.scm = PAGES.some((p) => p.key.startsWith("scm.") && out[p.key] !== "none") ? "view" : "none";
  // Mailboxes is a tab of the Team page and lists the people to give a mailbox to: Full on Mail opens both.
  if ("team" in out && mailOf(a) === "full") out.team = "view";
  return out;
}

/** The permission keys that go with those levels (the engine checks both keys and pages). */
export function contsPermissions(a: ContsAccess): string[] {
  const keys: string[] = [];
  if (SUPPLY_CHAIN_AREAS.some((k) => (a[k] ?? "none") !== "none")) keys.push("scm.access");
  const ladder = (level: ContsLevel, view: string[], edit: string[], full: string[]) =>
    [...(rank(level) >= 1 ? view : []), ...(rank(level) >= 2 ? edit : []), ...(rank(level) >= 3 ? full : [])];
  keys.push(...ladder(a.serviceCases, ["service_cases.read"], ["service_cases.create", "service_cases.write"], ["service_cases.manage", "service_cases.approve"]));
  // Full on Finances opens the Finances view, which Property OS's menu offers at Full (owner, 16 Oct 2026).
  keys.push(...ladder(a.projects, ["projects.read"], ["projects.write", "projects.chat"], ["projects.manage", "projects.approve"]));
  if ((a.projectFinances ?? a.projects) === "full") keys.push("projects.finance.view");
  keys.push(...ladder(a[DESIGN_OVERRIDE_AREA] ?? "none", [], ["projects.design.override"], []));
  for (const area of ["scSales", "scQuotations", "scPackages", "scVariationOrders"]) keys.push(...ladder(a[area], [], ["scm.renovation.quote"], []));
  // A VO applies at once, so whoever records it holds the amendment keys (scm/lib/renovation-vo-rule.ts).
  keys.push(...ladder(a.scVariationOrders, [], ["scm.renovation.vo.apply", "scm.amendment.create", "scm.amendment.approve_lines", "scm.amendment.approve_delivery", "scm.amendment.approve_price"], []));
  keys.push(...ladder(a.renoTerms, [], ["scm.renovation.terms"], []));
  keys.push(...ladder(a.renoTermsSigned, [], ["scm.renovation.terms_signed"], []));
  keys.push(...ladder(a.soPickSalesperson, [], ["scm.so.attribute_other"], []));
  keys.push(...ladder(a.skuCreate, [], ["scm.products.create_sku"], []));
  keys.push(...ladder(a.skuEdit, [], ["scm.products.edit_sku"], []));
  keys.push(...ladder(a.soPriceOverride, [], ["scm.so.price_override"], []));
  keys.push(...ladder(a.soRemoveProcessingDate, [], ["scm.so.remove_processing_date"], []));
  keys.push(...ladder(a.productSetupEdit, [], ["scm.config.write"], []));
  keys.push(...ladder(a.poAmendRaise, [], ["scm.po_amendment.create"], []));
  keys.push(...ladder(a.poAmendApprove, [], ["scm.po_amendment.approve"], []));
  keys.push(...ladder(a.stockTakeSupervise, [], ["scm.stock_take.supervise"], []));
  keys.push(...ladder(a.scProcurement, [], ["scm.renovation.po_split"], []));
  keys.push(...ladder(a.scInvoices, [], ["scm.renovation.bill"], []));
  // The bill route holds them to the orders in their sales scope (scm/routes/renovation.ts).
  keys.push(...ladder(a.renoBillOwn, [], ["scm.renovation.bill_own"], []));
  // Finance sees every salesperson's orders and invoices (chew, 1 Dec 2026: the Finance Admin, Sales at View and
  // Invoices at Full, could not see the sales orders other salespeople made). Anyone without this key, and not Full
  // everywhere, is shown only their own sales documents, plus, for sales orders, those open to all or with no
  // salesperson (scm/lib/salesScope.ts): a Conts account has no title, department or manager in the engine, so Invoices
  // at Full saw no order another salesperson made and no sales invoice at all, though it may bill any order
  // (scm.renovation.bill above). It widens whose documents show, never what may be done to them: a change still needs
  // Edit on the area (scm/middleware/area-guard.ts), so Sales at View stays read-only.
  keys.push(...ladder(a.soSeeAllOrders, ["scm.so.view_all"], [], []));
  keys.push(...ledgerPermissions(ledgerOf(a)));
  keys.push(...ladder(mailOf(a), ["mail_center.read"], [], ["mail_center.manage", "users.read"]));
  return [...new Set(keys)];
}

const ROLE_PREFIX = "Conts: ";
export const contsRoleName = (contsRole: string) => ROLE_PREFIX + contsRole;
const settingKey = (roleName: string) => `conts_access:${roleName}`;

export async function saveContsRoleAccess(env: Env, roleName: string, a: ContsAccess): Promise<void> {
  await env.DB.prepare(
    `INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, datetime('now'))
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
  ).bind(settingKey(roleName), JSON.stringify(a)).run();
}

/** The Permissions chart levels last saved for a role that signs in from Property OS, or null (another role, or none
 *  saved yet). */
export async function contsSavedAccess(env: Env, roleName: string | null | undefined): Promise<ContsAccess | null> {
  if (!roleName || !roleName.startsWith(ROLE_PREFIX)) return null;
  const row = await env.DB.prepare(`SELECT value FROM app_settings WHERE key = ?`).bind(settingKey(roleName)).first<{ value: string | null }>();
  try { return parseContsAccess(JSON.parse(row?.value ?? "null")); } catch { return null; }
}

/** The page access for a role that signs in from Property OS, or null for any other role. */
export async function contsRoleAccess(env: Env, roleName: string | null | undefined): Promise<Record<string, AccessLevel> | null> {
  if (!roleName || !roleName.startsWith(ROLE_PREFIX)) return null;
  const saved = await contsSavedAccess(env, roleName);
  // A Conts role with nothing saved is closed, not open: the levels arrive with every sign-on.
  return contsPageAccess(saved ?? Object.fromEntries(SPLIT_AREAS.map((k) => [k, "none" as ContsLevel])));
}

/** Every area at Full: the levels of an account whose engine role holds every key ("*"). */
export const fullEverywhere = (): ContsAccess => Object.fromEntries([...SPLIT_AREAS, ...OPTIONAL_AREAS].map((k) => [k, "full" as ContsLevel]));
