import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import type { RenoProjectRow } from "./renoProjectsQueries";

// Renovation projects on the real table (owner, 21 Dec 2026): the money under three merged headers, Invoice, Cost and
// Margin, one cell each, also for a person whose columns were saved before the headers existed. Made-up projects.
const row = (n: number, more: Partial<RenoProjectRow>): RenoProjectRow => ({
  soDocNo: `SO-${n}`, projectId: n, projectName: `PROJECT ${n}`, projectCode: null, customerCode: `300-X00${n}`, customerName: `CUSTOMER ${n}`,
  salesperson: null, brand: "Brand A", kind: "RENOVATION", status: "RENO_IN_PROGRESS", stage: "CARPENTRY", handoverDate: null, delayed: false, handedOver: false,
  contractSen: 10_000_000, voSen: 0, revisedContractSen: 10_000_000, receivedSen: 4_000_000, outstandingSen: 6_000_000, collectedBp: 4000,
  nextInstalment: null, gapsByInvoiceDays: [null, null, null], gapsByPaymentDays: [null, null, null],
  invoicedSen: 5_000_000, advanceLeftSen: 5_000_000, completionBp: 5000, earnedSen: 5_000_000, differenceSen: 0,
  expectedCostSen: 7_000_000, costSpentSen: 3_500_000, orderedNotBilledSen: 0, remainingCostSen: 3_500_000, owedToSuppliersSen: 0,
  overBudget: false, lossExpected: false, goliveCostMissing: false, expectedGpBp: 3000, gpToDateBp: 3000, workAheadOfMoney: false, closeOut: null, ...more,
});
const ROWS = [
  row(1, {}),
  // Spent more than expected, and more than was invoiced.
  row(2, { expectedCostSen: 2_000_000, costSpentSen: 2_450_050, invoicedSen: 1_000_000, remainingCostSen: 0, overBudget: true, gpToDateBp: -14501 }),
  // Money is spent on it and nothing is invoiced yet.
  row(3, { costSpentSen: 1_200_000, invoicedSen: 0, remainingCostSen: 5_800_000, gpToDateBp: null }),
];

const sheet = vi.hoisted(() => ({ aoa: [] as unknown[][] }));
vi.mock("../lib/xlsx-runtime", () => ({
  utils: {
    aoa_to_sheet: (aoa: unknown[][]) => { sheet.aoa = aoa; return {}; },
    encode_cell: ({ r, c }: { r: number; c: number }) => `${c}:${r}`,
    book_new: () => ({}),
    book_append_sheet: () => {},
  },
  writeFileXLSX: () => {},
}));

vi.mock("./renoProjectsQueries", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./renoProjectsQueries")>()),
  useRenoProjects: (asOf: string) => ({ isLoading: false, isError: false, data: { asOf, rows: ROWS } }),
}));
vi.mock("./projectLimitQueries", () => ({ useProjectLimit: () => ({ isLoading: false, data: { leftSen: -50_000 } }) }));
vi.mock("../components/Layout", () => ({ PageHeader: ({ title }: { title: string }) => <h1>{title}</h1> }));
vi.mock("../auth/AuthContext", () => ({ useAuth: () => ({ can: () => false }) }));
vi.mock("./renoCostReviewQueries", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./renoCostReviewQueries")>()),
  useCostAlerts: () => ({ data: { alerts: [] } }),
}));
vi.mock("./RenoCostReview", () => ({ NeedsReview: () => null, AlertSettingsPanel: () => null, CostChanges: () => null, ExpectedCostDialog: () => null }));

import { RenoProjects } from "./RenoProjects";

const TABLE = "conts-reno-projects";
beforeEach(() => {
  localStorage.clear();
  Object.defineProperty(window, "innerWidth", { configurable: true, value: 1440 });
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    value: vi.fn((query: string) => ({
      matches: false, media: query, onchange: null,
      addEventListener: vi.fn(), removeEventListener: vi.fn(),
      addListener: vi.fn(), removeListener: vi.fn(), dispatchEvent: vi.fn(),
    })),
  });
});
afterEach(cleanup);
const page = () => render(<MemoryRouter><RenoProjects /></MemoryRouter>);

/** Each merged header on screen with the names under it; "" = the columns outside them. */
const headers = () => {
  const [top, names] = [...document.querySelectorAll<HTMLTableRowElement>("thead tr")];
  const labels = [...names.cells].map((c) => c.textContent);
  let at = 0;
  return [...top.cells].map((c) => {
    const under = labels.slice(at, at + c.colSpan);
    at += c.colSpan;
    return [c.textContent, under];
  });
};
const order = () => [...document.querySelectorAll<HTMLElement>("tr[data-rowkey]")].map((r) => r.dataset.rowkey);
const cell = (so: string, key: string) => document.querySelector<HTMLElement>(`tr[data-rowkey="${so}"] [data-col-key="${key}"]`)!;

/* A layout saved before the merged headers: the order the page had then, amounts and facts in between, "Still to
   spend" (since replaced by Cost left) still named in it. */
const ORDER_THEN = ["customer", "project", "so", "salesperson", "brand", "kind", "status", "handover", "contractSen", "voSen", "revisedContractSen", "receivedSen",
  "outstandingSen", "collectedBp", "next", "gapsByInvoiceDays0", "gapsByInvoiceDays1", "gapsByInvoiceDays2", "gapsByPaymentDays0", "gapsByPaymentDays1", "gapsByPaymentDays2",
  "invoicedSen", "differenceSen", "advanceLeftSen", "earnedSen", "expectedCostSen", "costSpentSen", "limit", "completionBp", "orderedNotBilledSen", "remainingCostSen",
  "owedToSuppliersSen", "expectedGpBp", "gpToDateBp", "alerts", "change"];

describe("Renovation projects, the merged headers", () => {
  it("opens with the money under Invoice, Cost and Margin, and Cost left beside Cost spent", () => {
    page();
    expect(headers()).toEqual([
      ["", ["Project", "Customer", "Status", "Completion %"]],
      ["Invoice", ["Revised Contract", "Received", "Collected %", "Invoiced", "Earned", "Difference"]],
      ["Cost", ["Expected Cost", "Cost Spent", "Cost Left"]],
      ["Margin", ["Expected GP", "GP to Date", "GP to Date %"]],
      ["", ["Alerts"]],
    ]);
  });

  it("a layout saved before keeps its columns, each block in one piece", () => {
    localStorage.setItem(`dt:order:${TABLE}`, JSON.stringify(ORDER_THEN));
    localStorage.setItem(`dt:hidden:${TABLE}`, JSON.stringify(["status", "gpToDateBp", "contractSen", "voSen", "change", "orderedNotBilledSen", "alerts", "differenceSen"]));
    localStorage.setItem(`dt:shown:${TABLE}`, JSON.stringify(["brand", "advanceLeftSen", "limit"]));
    page();
    expect(headers()).toEqual([
      ["", ["Customer", "Project", "Brand"]],
      ["Invoice", ["Revised Contract", "Received", "Collected %", "Invoiced", "Not Yet Invoiced", "Earned"]],
      ["Cost", ["Expected Cost", "Cost Spent", "Cost Left", "Limit Left"]],
      ["Margin", ["Expected GP", "GP to Date"]],
      ["", ["Completion %"]],
    ]);
  });

  it("Reset to a default saved before shows the new columns too", () => {
    localStorage.setItem(`dt:mydefault:${TABLE}`, JSON.stringify({
      order: ORDER_THEN, hidden: ["status", "salesperson", "so", "kind", "handover", "contractSen", "voSen", "outstandingSen", "next", "differenceSen", "limit",
        "orderedNotBilledSen", "remainingCostSen", "owedToSuppliersSen", "expectedGpBp", "gpToDateBp", "alerts", "change"],
      shown: ["brand", "advanceLeftSen"], widths: {}, pinned: [], pinnedRight: [], groupBy: [],
    }));
    localStorage.setItem(`dt:hidden:${TABLE}`, JSON.stringify(["costLeftSen", "expectedGpSen", "gpToDateSen"]));
    page();
    fireEvent.click(screen.getByTitle(/^Columns —/));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: /^Reset/ }));
    expect(headers().slice(1, 4)).toEqual([
      ["Invoice", ["Revised Contract", "Received", "Collected %", "Invoiced", "Not Yet Invoiced", "Earned"]],
      ["Cost", ["Expected Cost", "Cost Spent", "Cost Left"]],
      ["Margin", ["Expected GP", "GP to Date"]],
    ]);
  });

  it("Cost left is expected less spent: red and in brackets once more is spent than expected", () => {
    page();
    expect(cell("SO-1", "costLeftSen").textContent).toBe("35,000.00");
    expect(cell("SO-1", "costLeftSen").querySelector("span")!.style.color).toBe("");
    expect(cell("SO-2", "costLeftSen").textContent).toBe("(4,500.50)");
    expect(cell("SO-2", "costLeftSen").querySelector("span")!.style.color).toContain("--c-error");
    // The margins in RM: contract less expected cost, invoiced less spent.
    expect([cell("SO-1", "expectedGpSen").textContent, cell("SO-1", "gpToDateSen").textContent]).toEqual(["30,000.00", "15,000.00"]);
    expect(cell("SO-2", "gpToDateSen").textContent).toBe("(14,500.50)");
  });

  it("Cost left sorts by its amount, the overspent project first", () => {
    page();
    fireEvent.click(document.querySelector('thead [data-col-key="costLeftSen"]')!);
    expect(order()).toEqual(["SO-2", "SO-1", "SO-3"]);
  });

  it("before anything is invoiced there is no margin to date: a dash, not the cost as a loss", async () => {
    page();
    expect(cell("SO-3", "gpToDateSen").textContent).toBe("—");
    expect(cell("SO-3", "gpToDateSen").querySelector("span")!.style.color).toBe("");
    expect(cell("SO-3", "gpToDateBp").textContent).toBe("—");
    expect(cell("SO-3", "expectedGpSen").textContent).toBe("30,000.00");
    // It sorts as the percentage beside it does: below the losses.
    const lowestFirst = ["SO-3", "SO-2", "SO-1"];
    for (const key of ["gpToDateSen", "gpToDateBp"]) {
      fireEvent.click(document.querySelector(`thead [data-col-key="${key}"]`)!);
      expect(order()).toEqual(lowestFirst);
    }
    fireEvent.click(screen.getByRole("button", { name: "Export" }));
    await waitFor(() => expect(sheet.aoa).toHaveLength(5));
    const [, names, ...lines] = sheet.aoa;
    expect(lines.map((l) => l[names.indexOf("GP to date")])).toEqual([null, -14_500.5, 15_000]);
  });

  it("says in words how Limit left is worked out", () => {
    page();
    expect(screen.getByText(/^Limit left = 70% of what the customer paid in this system and finance confirmed/)).toBeTruthy();
  });
});
