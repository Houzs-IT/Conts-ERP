import { describe, expect, it } from "vitest";
import { CONTS_AREAS, HINLIM_STOCK_AREA, MAIL_AREA, contsPageAccess, contsPermissions, hasAnyAccess, isFullEverywhere, parseContsAccess } from "./access";
import { canViewAllSales } from "../scm/lib/houzs-perms";

const all = (level: string, extra: Record<string, string> = {}) => ({ ...Object.fromEntries(CONTS_AREAS.map((k) => [k, level])), ...extra });

// Finance sees every salesperson's orders and invoices (chew, 1 Dec 2026): the Finance Admin, Sales at View and
// Invoices at Full, saw only orders with no salesperson or open to all, never one another salesperson made.
describe("Conts Invoices area and whose sales documents show", () => {
  const keys = (extra: Record<string, string>) => contsPermissions(parseContsAccess(all("none", extra))!);
  /** The engine's own answer for an account holding these keys, as the SCM routes ask it (no title in the engine). */
  const seesEveryOrder = (perms: string[]) => {
    const caller: Parameters<typeof canViewAllSales>[0] = {
      get: () => ({ id: 22, permissions: perms, permissions_set: new Set(perms), position_name: null, department_name: null, position_policy: null }),
    };
    return canViewAllSales(caller);
  };

  it("any access to Invoices shows every salesperson's documents", () => {
    expect(keys({ scInvoices: "none" })).not.toContain("scm.so.view_all");
    for (const scInvoices of ["view", "edit", "full"]) expect(keys({ scInvoices })).toContain("scm.so.view_all");
  });

  it("Sales alone keeps a salesperson to their own orders", () => {
    for (const scSales of ["view", "edit", "full"]) {
      expect(keys({ scSales })).not.toContain("scm.so.view_all");
      expect(seesEveryOrder(keys({ scSales }))).toBe(false);
    }
  });

  it("the Finance Admin's levels see every order and stay read-only on Sales", () => {
    const access = parseContsAccess({ ...all("view"), scInvoices: "full", ledger: "full", mail: "none" })!;
    expect(seesEveryOrder(contsPermissions(access))).toBe(true);
    expect(contsPageAccess(access)["scm.sales.orders"]).toBe("view");
  });
});

// Mail Center (CONTS-0004): the Mail area on Property OS's chart opens the engine's inbox.
describe("Conts Mail area", () => {
  it("is none when a sign-on leaves it out, and refuses an unknown level", () => {
    expect(parseContsAccess(all("none"))?.[MAIL_AREA]).toBe("none");
    expect(parseContsAccess(all("none", { mail: "edit" }))?.[MAIL_AREA]).toBe("edit");
    expect(parseContsAccess(all("none", { mail: "owner" }))).toBeNull();
  });

  it("view and edit open the inbox; only full manages mailboxes", () => {
    const keys = (mail: string) => contsPermissions(parseContsAccess(all("none", { mail }))!);
    expect(keys("none")).not.toContain("mail_center.read");
    expect(keys("view")).toContain("mail_center.read");
    expect(keys("edit")).not.toContain("mail_center.manage");
    expect(keys("full")).toEqual(expect.arrayContaining(["mail_center.read", "mail_center.manage"]));
  });

  it("full opens the Mailboxes tab of the Team page and the people list it needs", () => {
    const of = (mail: string) => parseContsAccess(all("none", { mail }))!;
    expect(contsPageAccess(of("edit")).team).toBe("none");
    expect(contsPageAccess(of("full")).team).toBe("view");
    expect(contsPermissions(of("edit"))).not.toContain("users.read");
    expect(contsPermissions(of("full"))).toContain("users.read");
  });

  it("Mail alone is enough to be signed in", () => {
    expect(hasAnyAccess(parseContsAccess(all("none"))!)).toBe(false);
    expect(hasAnyAccess(parseContsAccess(all("none", { mail: "view" }))!)).toBe(true);
  });
});

// Production (split permission areas, part 2b): its own box, split off Procurement.
describe("Conts Production area", () => {
  it("takes Procurement's level when a sign-on leaves it out", () => {
    expect(parseContsAccess(all("none", { scProcurement: "edit" }))?.scProduction).toBe("edit");
    expect(parseContsAccess(all("none", { scProcurement: "edit", scProduction: "none" }))?.scProduction).toBe("none");
    expect(parseContsAccess(all("none", { scProduction: "owner" }))).toBeNull();
  });

  it("sets the Production orders page only", () => {
    const pages = contsPageAccess(parseContsAccess(all("none", { scProcurement: "edit", scProduction: "view" }))!);
    expect(pages["scm.procurement.production"]).toBe("view");
    expect(pages["scm.procurement.po"]).toBe("edit");
  });

  it("alone opens the supply chain and signs the person in", () => {
    const access = parseContsAccess(all("none", { scProduction: "edit" }))!;
    expect(contsPermissions(access)).toContain("scm.access");
    expect(hasAnyAccess(access)).toBe(true);
    expect(contsPageAccess(access).scm).toBe("view");
  });

  it("must be Full too for Full everywhere", () => {
    expect(isFullEverywhere(parseContsAccess(all("full"))!)).toBe(true);
    expect(isFullEverywhere(parseContsAccess(all("full", { scProduction: "edit" }))!)).toBe(false);
  });
});

// Split permission areas, part 2c: Quality metrics, Defects, Handover checklists and Finances are their own boxes.
describe("Conts Projects and Service cases boxes", () => {
  it("each takes its parent's level when a sign-on leaves it out", () => {
    const access = parseContsAccess(all("none", { projects: "edit", serviceCases: "view" }))!;
    expect([access.projectDefects, access.projectHandover, access.projectFinances]).toEqual(["edit", "edit", "edit"]);
    expect(access.serviceMetrics).toBe("view");
  });

  it("sets its own page and leaves the parent's other pages alone", () => {
    const pages = contsPageAccess(parseContsAccess(all("none", { projects: "edit", projectDefects: "none", projectHandover: "full", serviceCases: "edit", serviceMetrics: "none" }))!);
    expect(pages["projects.defects"]).toBe("none");
    expect(pages["projects.handover"]).toBe("full");
    expect(pages["projects.list"]).toBe("edit");
    expect(pages["service_cases.metrics"]).toBe("none");
    expect(pages["service_cases.cases"]).toBe("edit");
  });

  it("alone opens the parent's screen at view, not the parent's other pages", () => {
    const pages = contsPageAccess(parseContsAccess(all("none", { projectDefects: "view", serviceMetrics: "view" }))!);
    expect(pages.projects).toBe("view");
    expect(pages["projects.defects"]).toBe("view");
    expect(pages["projects.list"]).toBe("none");
    expect(pages.service_cases).toBe("view");
    expect(pages["service_cases.cases"]).toBe("none");
    expect(pages["projects.finances"]).toBe("none");
  });

  it("Finances opens at Full only, on its own box", () => {
    const at = (projects: string, projectFinances: string) => {
      const access = parseContsAccess(all("none", { projects, projectFinances }))!;
      return { page: contsPageAccess(access)["projects.finances"], key: contsPermissions(access).includes("projects.finance.view") };
    };
    expect(at("full", "full")).toEqual({ page: "full", key: true });
    expect(at("full", "edit")).toEqual({ page: "none", key: false });
    expect(at("none", "full")).toEqual({ page: "full", key: true });
    expect(contsPermissions(parseContsAccess(all("none", { projects: "full", projectFinances: "none" }))!)).toContain("projects.manage");
  });

  it("day one: the same pages and keys as before for every parent level", () => {
    for (const level of ["none", "view", "edit", "full"]) {
      const pages = contsPageAccess(parseContsAccess(all(level))!);
      expect(pages["projects.defects"]).toBe(pages["projects.list"]);
      expect(pages["projects.handover"]).toBe(pages["projects.list"]);
      expect(pages["service_cases.metrics"]).toBe(pages["service_cases.cases"]);
      expect(pages["projects.finances"]).toBe(level === "full" ? "full" : "none");
    }
  });
});

// One box per menu item: Project settings, Case settings and My cases follow their own boxes.
describe("Conts settings and My cases boxes", () => {
  it("each takes its parent's level when a sign-on leaves it out", () => {
    const access = parseContsAccess(all("none", { projects: "full", serviceCases: "edit" }))!;
    expect([access.projectSettings, access.serviceSettings, access.serviceMyCases]).toEqual(["full", "edit", "edit"]);
  });

  it("sets its own page and leaves the parent's other pages alone", () => {
    const pages = contsPageAccess(parseContsAccess(all("none", { projects: "full", projectSettings: "none", serviceCases: "view", serviceSettings: "full", serviceMyCases: "none" }))!);
    expect(pages["projects.maintenance"]).toBe("none");
    expect(pages["projects.list"]).toBe("full");
    expect(pages["service_cases.settings"]).toBe("full");
    expect(pages["service_cases.my_cases"]).toBe("none");
    expect(pages["service_cases.cases"]).toBe("view");
  });

  it("alone opens the parent's screen at view, not the parent's other pages", () => {
    const pages = contsPageAccess(parseContsAccess(all("none", { projectSettings: "full", serviceMyCases: "view" }))!);
    expect(pages.projects).toBe("view");
    expect(pages["projects.maintenance"]).toBe("full");
    expect(pages["projects.list"]).toBe("none");
    expect(pages.service_cases).toBe("view");
    expect(pages["service_cases.my_cases"]).toBe("view");
    expect(pages["service_cases.cases"]).toBe("none");
  });

  it("day one: the same pages as before for every parent level", () => {
    for (const level of ["none", "view", "edit", "full"]) {
      const pages = contsPageAccess(parseContsAccess(all(level))!);
      expect(pages["projects.maintenance"]).toBe(level);
      expect(pages["service_cases.settings"]).toBe(level);
      expect(pages["service_cases.my_cases"]).toBe(level);
    }
  });
});

describe("Conts Design overrides area", () => {
  const keys = (extra: Record<string, string>): string[] => {
    const access = parseContsAccess(all("none", extra));
    if (!access) throw new Error("the sign-on was refused");
    return contsPermissions(access);
  };

  it("Edit or Full gives the design override key", () => {
    expect(keys({ designOverride: "edit" })).toContain("projects.design.override");
    expect(keys({ designOverride: "full" })).toContain("projects.design.override");
  });

  it("View, none or a sign-on without it gives no design override", () => {
    expect(keys({ designOverride: "view" })).not.toContain("projects.design.override");
    expect(keys({ designOverride: "none" })).not.toContain("projects.design.override");
    expect(keys({})).not.toContain("projects.design.override");
  });

  it("Full on Projects alone never reaches the design override", () => {
    expect(keys({ projects: "full" })).not.toContain("projects.design.override");
  });
});

describe("Conts Sales order boxes", () => {
  const keysFor = (extra: Record<string, string>) => contsPermissions(parseContsAccess(all("none", extra))!);

  it("each takes the Sales order level when a sign-on leaves it out", () => {
    const access = parseContsAccess(all("none", { scSales: "edit" }))!;
    expect([access.scQuotations, access.scPackages, access.scVariationOrders, access.scDeliveryOrders, access.scDeliveryReturns])
      .toEqual(["edit", "edit", "edit", "edit", "edit"]);
  });

  it("gives each box its own engine page, and opens Sales orders at view for the screens that sit on it", () => {
    const pages = contsPageAccess(parseContsAccess(all("none", {
      scSales: "none", scQuotations: "edit", scPackages: "none", scVariationOrders: "full", scDeliveryOrders: "view", scDeliveryReturns: "none",
    }))!);
    expect(pages["scm.sales.quotations"]).toBe("edit");
    expect(pages["scm.sales.packages"]).toBe("none");
    expect(pages["scm.sales.amendments"]).toBe("full");
    expect(pages["scm.sales.delivery"]).toBe("view");
    expect(pages["scm.sales.returns"]).toBe("none");
    expect(pages["scm.sales.orders"]).toBe("view");
  });

  it("keeps Sales orders closed when only Delivery orders is open", () => {
    const pages = contsPageAccess(parseContsAccess(all("none", { scSales: "none", scDeliveryOrders: "edit", scQuotations: "none", scPackages: "none", scVariationOrders: "none" }))!);
    expect(pages["scm.sales.orders"]).toBe("none");
    expect(pages["scm.sales.delivery"]).toBe("edit");
  });

  it("keeps the quote key with Sales orders and moves the VO keys to VO", () => {
    const salesOnly = keysFor({ scSales: "full", scQuotations: "view", scPackages: "view", scVariationOrders: "view" });
    expect(salesOnly).toContain("scm.renovation.quote");
    expect(salesOnly).not.toContain("scm.amendment.create");
    expect(salesOnly).not.toContain("scm.renovation.vo.apply");
    for (const box of ["scQuotations", "scPackages", "scVariationOrders"]) expect(keysFor({ scSales: "view", [box]: "edit" })).toContain("scm.renovation.quote");
    expect(keysFor({ scSales: "view", scVariationOrders: "edit" })).toEqual(expect.arrayContaining(["scm.renovation.vo.apply", "scm.amendment.create"]));
    expect(keysFor({ scSales: "view" })).not.toContain("scm.renovation.quote");
  });

  it("gives Pick another salesperson only when it is ticked at edit or full", () => {
    expect(keysFor({ scSales: "full" })).not.toContain("scm.so.attribute_other");
    expect(keysFor({ scSales: "full", soPickSalesperson: "view" })).not.toContain("scm.so.attribute_other");
    expect(keysFor({ scSales: "edit", soPickSalesperson: "edit" })).toContain("scm.so.attribute_other");
  });

  it("keeps the old Sales and Invoices powers when a sign-on leaves the powers out", () => {
    expect(keysFor({ scSales: "full" })).toEqual(expect.arrayContaining(["scm.renovation.terms", "scm.renovation.bill_own"]));
    expect(keysFor({ scSales: "edit" })).not.toContain("scm.renovation.terms");
    expect(keysFor({ scSales: "view" })).not.toContain("scm.renovation.bill_own");
    expect(keysFor({ scInvoices: "view" })).toContain("scm.so.view_all");
  });

  it("never implies signed-order terms from Sales or payment terms at Full", () => {
    expect(keysFor({ scSales: "full", renoTerms: "full" })).not.toContain("scm.renovation.terms_signed");
  });

  it("lets a ticked power override the old rule", () => {
    expect(keysFor({ scInvoices: "full", soSeeAllOrders: "none" })).not.toContain("scm.so.view_all");
    expect(keysFor({ scSales: "view", soSeeAllOrders: "view" })).toContain("scm.so.view_all");
    expect(keysFor({ scSales: "full", renoTerms: "none" })).not.toContain("scm.renovation.terms");
    expect(keysFor({ scSales: "full", renoBillOwn: "none" })).not.toContain("scm.renovation.bill_own");
  });

  it("needs every box Full for Full everywhere, but not the powers", () => {
    expect(isFullEverywhere(parseContsAccess(all("full", { scQuotations: "edit" }))!)).toBe(false);
    expect(isFullEverywhere(parseContsAccess(all("full", { soPickSalesperson: "none", soSeeAllOrders: "none" }))!)).toBe(true);
  });

  it("gives Edit SKUs only when it is ticked at edit or full", () => {
    expect(keysFor({ scProcurement: "full" })).not.toContain("scm.products.edit_sku");
    expect(keysFor({ scProcurement: "view", skuEdit: "view" })).not.toContain("scm.products.edit_sku");
    expect(keysFor({ scProcurement: "view", skuEdit: "edit" })).toContain("scm.products.edit_sku");
    expect(keysFor({ scProcurement: "view", skuEdit: "edit" })).not.toContain("scm.config.write");
  });

  it("gives Create SKUs only when it is ticked at edit or full", () => {
    expect(keysFor({ scProcurement: "full" })).not.toContain("scm.products.create_sku");
    expect(keysFor({ scProcurement: "view", skuCreate: "view" })).not.toContain("scm.products.create_sku");
    expect(keysFor({ scProcurement: "view", skuCreate: "edit" })).toContain("scm.products.create_sku");
  });

  it("refuses a power with an unknown level", () => {
    expect(parseContsAccess(all("none", { soPickSalesperson: "admin" }))).toBeNull();
  });
});

describe("Conts Hinlim stock status area", () => {
  const HINLIM_STOCK_PAGE = "scm.procurement.hinlim_stock";

  it("is none when a sign-on leaves it out, even with Procurement at Full", () => {
    const access = parseContsAccess(all("none", { scProcurement: "full" }))!;
    expect(access[HINLIM_STOCK_AREA]).toBe("none");
    expect(contsPageAccess(access)[HINLIM_STOCK_PAGE]).toBe("none");
  });

  it("opens the page at view only, whatever level is ticked", () => {
    for (const level of ["view", "edit", "full"]) {
      const pages = contsPageAccess(parseContsAccess(all("none", { [HINLIM_STOCK_AREA]: level }))!);
      expect(pages[HINLIM_STOCK_PAGE]).toBe("view");
      expect(pages["scm.procurement.mrp"]).toBe("none");
    }
  });

  it("alone opens the supply chain and signs the person in", () => {
    const access = parseContsAccess(all("none", { [HINLIM_STOCK_AREA]: "view" }))!;
    expect(contsPermissions(access)).toContain("scm.access");
    expect(hasAnyAccess(access)).toBe(true);
    expect(contsPageAccess(access).scm).toBe("view");
  });

  it("does not count towards Full everywhere", () => {
    expect(isFullEverywhere(parseContsAccess(all("full"))!)).toBe(true);
  });
});

describe("Conts Procurement and Warehouse boxes, and the actions inside them", () => {
  const keysFor = (extra: Record<string, string>) => contsPermissions(parseContsAccess(all("none", extra))!);
  const ACTION_KEYS: Record<string, string> = {
    renoTermsSigned: "scm.renovation.terms_signed",
    soPriceOverride: "scm.so.price_override",
    soRemoveProcessingDate: "scm.so.remove_processing_date",
    productSetupEdit: "scm.config.write",
    poAmendRaise: "scm.po_amendment.create",
    poAmendApprove: "scm.po_amendment.approve",
    stockTakeSupervise: "scm.stock_take.supervise",
  };

  it("each box takes its parent's level when a sign-on leaves it out", () => {
    const access = parseContsAccess(all("none", { scProcurement: "edit", scWarehouse: "view" }))!;
    expect([access.scProducts, access.scSuppliers, access.scGoodsReceipt]).toEqual(["edit", "edit", "edit"]);
    expect([access.scStockAdjustments, access.scStockTransfers, access.scStockTakes]).toEqual(["view", "view", "view"]);
  });

  it("gives each box its own engine page", () => {
    const pages = contsPageAccess(parseContsAccess(all("none", {
      scProcurement: "view", scProducts: "none", scSuppliers: "edit", scGoodsReceipt: "full",
      scWarehouse: "edit", scStockAdjustments: "none", scStockTransfers: "view", scStockTakes: "full",
    }))!);
    expect(pages["scm.procurement.products"]).toBe("none");
    expect(pages["scm.procurement.suppliers"]).toBe("edit");
    expect(pages["scm.procurement.grn"]).toBe("full");
    expect(pages["scm.procurement.po"]).toBe("view");
    expect(pages["scm.warehouse.adjustments"]).toBe("none");
    expect(pages["scm.warehouse.transfers"]).toBe("view");
    expect(pages["scm.warehouse.stock_take"]).toBe("full");
    expect(pages["scm.warehouse.inventory"]).toBe("edit");
  });

  it("opens the supply chain with only one new box", () => {
    expect(keysFor({ scStockTakes: "view" })).toContain("scm.access");
  });

  it("gives no action key from a level alone, even Full on every box", () => {
    const keys = keysFor({ scSales: "full", scProcurement: "full", scWarehouse: "full" });
    for (const key of Object.values(ACTION_KEYS)) expect(keys).not.toContain(key);
  });

  it("gives each action's key only when it is ticked at edit or full", () => {
    for (const [action, key] of Object.entries(ACTION_KEYS)) {
      expect(keysFor({ [action]: "view" })).not.toContain(key);
      expect(keysFor({ [action]: "edit" })).toContain(key);
    }
  });

  it("needs every new box Full for Full everywhere, but not the actions", () => {
    expect(isFullEverywhere(parseContsAccess(all("full", { scStockTakes: "edit" }))!)).toBe(false);
    expect(isFullEverywhere(parseContsAccess(all("full", { renoTermsSigned: "none", soPriceOverride: "none", stockTakeSupervise: "none" }))!)).toBe(true);
  });
});
