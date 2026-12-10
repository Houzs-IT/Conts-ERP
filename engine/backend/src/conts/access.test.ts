import { describe, expect, it } from "vitest";
import { CONTS_AREAS, MAIL_AREA, contsPageAccess, contsPermissions, hasAnyAccess, isFullEverywhere, parseContsAccess } from "./access";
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

  it("Sales at view or edit keeps a salesperson to their own orders", () => {
    for (const scSales of ["view", "edit"]) {
      expect(keys({ scSales })).not.toContain("scm.so.view_all");
      expect(seesEveryOrder(keys({ scSales }))).toBe(false);
    }
  });

  it("Sales at full sees every salesperson's documents, once", () => {
    expect(seesEveryOrder(keys({ scSales: "full" }))).toBe(true);
    expect(keys({ scSales: "full", scInvoices: "full" }).filter((key) => key === "scm.so.view_all")).toHaveLength(1);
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
