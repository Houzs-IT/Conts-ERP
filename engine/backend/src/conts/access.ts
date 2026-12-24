import type { Env } from "../types";
import { PAGES, type AccessLevel } from "../services/pageAccess";
import { ledgerPermissions } from "./ledger-access";

export type ContsLevel = "none" | "view" | "edit" | "full";
const LEVELS: ContsLevel[] = ["none", "view", "edit", "full"];
const rank = (l: ContsLevel) => LEVELS.indexOf(l);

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
const INVOICE_PAGES = ["scm.sales.invoices", "scm.procurement.pi"];
const MONEY_PAGES: Record<string, string> = { "projects.finances": "projectFinances", "service_cases.pnl": "serviceCases" };

export type ContsAccess = Record<string, ContsLevel>;

export const LEDGER_AREA = "ledger";

export const MAIL_AREA = "mail";
export const DESIGN_OVERRIDE_AREA = "designOverride";
export const HINLIM_STOCK_AREA = "scHinlimStock";
const HINLIM_STOCK_PAGE = "scm.procurement.hinlim_stock";
const OPTIONAL_AREAS = [LEDGER_AREA, MAIL_AREA, DESIGN_OVERRIDE_AREA, HINLIM_STOCK_AREA];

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
  if ("scm.finance.accounting" in out && rank(ledgerOf(a)) > rank(out["scm.finance.accounting"] as ContsLevel)) {
    out["scm.finance.accounting"] = ledgerOf(a);
  }
  for (const [key, area] of Object.entries(MONEY_PAGES)) if (key in out) out[key] = a[area] === "full" ? "full" : "none";
  if ("scm" in out) out.scm = PAGES.some((p) => p.key.startsWith("scm.") && out[p.key] !== "none") ? "view" : "none";
  if ("team" in out && mailOf(a) === "full") out.team = "view";
  return out;
}

export function contsPermissions(a: ContsAccess): string[] {
  const keys: string[] = [];
  if (SUPPLY_CHAIN_AREAS.some((k) => (a[k] ?? "none") !== "none")) keys.push("scm.access");
  const ladder = (level: ContsLevel, view: string[], edit: string[], full: string[]) =>
    [...(rank(level) >= 1 ? view : []), ...(rank(level) >= 2 ? edit : []), ...(rank(level) >= 3 ? full : [])];
  keys.push(...ladder(a.serviceCases, ["service_cases.read"], ["service_cases.create", "service_cases.write"], ["service_cases.manage", "service_cases.approve"]));
  keys.push(...ladder(a.projects, ["projects.read"], ["projects.write", "projects.chat"], ["projects.manage", "projects.approve"]));
  if ((a.projectFinances ?? a.projects) === "full") keys.push("projects.finance.view");
  keys.push(...ladder(a[DESIGN_OVERRIDE_AREA] ?? "none", [], ["projects.design.override"], []));
  for (const area of ["scSales", "scQuotations", "scPackages", "scVariationOrders"]) keys.push(...ladder(a[area], [], ["scm.renovation.quote"], []));
  keys.push(...ladder(a.scVariationOrders, [], ["scm.renovation.vo.apply", "scm.amendment.create", "scm.amendment.approve_lines", "scm.amendment.approve_delivery", "scm.amendment.approve_price"], []));
  keys.push(...ladder(a.renoTerms, [], ["scm.renovation.terms"], []));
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
  keys.push(...ladder(a.renoBillOwn, [], ["scm.renovation.bill_own"], []));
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

export async function contsSavedAccess(env: Env, roleName: string | null | undefined): Promise<ContsAccess | null> {
  if (!roleName || !roleName.startsWith(ROLE_PREFIX)) return null;
  const row = await env.DB.prepare(`SELECT value FROM app_settings WHERE key = ?`).bind(settingKey(roleName)).first<{ value: string | null }>();
  try { return parseContsAccess(JSON.parse(row?.value ?? "null")); } catch { return null; }
}

export async function contsRoleAccess(env: Env, roleName: string | null | undefined): Promise<Record<string, AccessLevel> | null> {
  if (!roleName || !roleName.startsWith(ROLE_PREFIX)) return null;
  const saved = await contsSavedAccess(env, roleName);
  return contsPageAccess(saved ?? Object.fromEntries(SPLIT_AREAS.map((k) => [k, "none" as ContsLevel])));
}

export const fullEverywhere = (): ContsAccess => Object.fromEntries([...SPLIT_AREAS, ...OPTIONAL_AREAS].map((k) => [k, "full" as ContsLevel]));
