import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";

/* The merged header on the real table (owner, 21 Dec 2026). The rules themselves are in dataTableHeaderGroups.test.ts;
   here: the row above the names always covers the columns under it exactly, whatever is hidden, moved or frozen, and
   a table without blocks draws what it always drew. */

const sheet = vi.hoisted(() => ({ aoa: [] as unknown[][], ws: {} as Record<string, unknown> }));
vi.mock("../lib/xlsx-runtime", () => ({
  utils: {
    aoa_to_sheet: (aoa: unknown[][]) => {
      sheet.aoa = aoa;
      sheet.ws = {};
      aoa.forEach((row, r) => row.forEach((v, c) => {
        if (v !== null && v !== undefined) sheet.ws[`${c}:${r}`] = { t: typeof v === "number" ? "n" : "s", v };
      }));
      return sheet.ws;
    },
    encode_cell: ({ r, c }: { r: number; c: number }) => `${c}:${r}`,
    book_new: () => ({}),
    book_append_sheet: () => {},
  },
  writeFileXLSX: () => {},
}));

import { DataTable, type Column } from "./DataTable";
import { BLANK_LINE } from "./dataTableHeaderGroups";

type Row = { id: string; n: number };
const rows: Row[] = [{ id: "a", n: 1 }, { id: "b", n: 2 }];
const amount = (key: string, label: string, headerGroup?: string): Column<Row> => ({
  key, label, headerGroup, align: "right", render: (r) => r.n, getValue: (r) => r.n, exportValue: (r) => r.n / 100, exportFormat: "money",
});
const fact = (key: string, label: string): Column<Row> => ({ key, label, render: (r) => r.id, getValue: (r) => r.id });
const COLS: Column<Row>[] = [
  fact("name", "Name"), fact("date", "Date"),
  amount("billed", "Billed", "Money"), amount("paid", "Paid", "Money"),
  amount("budget", "Budget", "Cost"), amount("spent", "Spent", "Cost"), amount("left", "Left", "Cost"),
  fact("flags", "Flags"),
];

const realRect = Element.prototype.getBoundingClientRect;
beforeEach(() => {
  localStorage.clear();
  Object.defineProperty(window, "innerWidth", { configurable: true, value: 1280 });
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    value: vi.fn((query: string) => ({
      matches: false, media: query, onchange: null,
      addEventListener: vi.fn(), removeEventListener: vi.fn(),
      addListener: vi.fn(), removeListener: vi.fn(), dispatchEvent: vi.fn(),
    })),
  });
  // jsdom lays nothing out: every header cell is 100px wide, so the table measures its columns and holds them.
  Element.prototype.getBoundingClientRect = function () {
    return { width: this.tagName === "TH" ? 100 : 0, height: 20, top: 0, left: 0, right: 100, bottom: 20, x: 0, y: 0, toJSON: () => ({}) } as DOMRect;
  };
});
afterEach(() => {
  cleanup();
  Element.prototype.getBoundingClientRect = realRect;
});

const show = (tableId: string, more: Partial<React.ComponentProps<typeof DataTable<Row>>> = {}) =>
  render(<DataTable<Row> tableId={tableId} columns={COLS} rows={rows} getRowKey={(r) => r.id} {...more} />);
const save = (tableId: string, part: string, value: unknown) => localStorage.setItem(`dt:${part}:${tableId}`, JSON.stringify(value));
const stored = (tableId: string, part: string) => JSON.parse(localStorage.getItem(`dt:${part}:${tableId}`) ?? "null") as unknown;

const headRows = () => [...document.querySelectorAll<HTMLTableRowElement>("thead tr")];
const spanOf = (tr: HTMLTableRowElement) => [...tr.cells].reduce((s, c) => s + c.colSpan, 0);
/** The names on screen, in order; with blocks, each with its block. */
const names = () => [...document.querySelectorAll<HTMLElement>("thead th[data-col-key]")].map((th) => th.dataset.colKey!);
/** The merged row as [label or "", columns covered]. It must cover the names row, the cells and the widths exactly. */
const merged = () => {
  const [top, second] = headRows();
  expect(spanOf(top)).toBe(spanOf(second));
  expect(document.querySelectorAll("colgroup col")).toHaveLength(spanOf(second));
  for (const tr of document.querySelectorAll<HTMLTableRowElement>("tr[data-rowkey]")) expect(tr.cells).toHaveLength(spanOf(second));
  return [...top.cells].map((c) => [c.textContent, c.colSpan]);
};
const th = (key: string) => document.querySelector<HTMLElement>(`thead th[data-col-key="${key}"]`)!;
const blockCell = (label: string) => screen.getAllByRole("columnheader", { name: label }).find((c) => c.closest("[data-header-groups]"))!;

/** The columns with a line down their left, read from the header; the body must agree. */
const lines = (scope: string) => [...document.querySelectorAll<HTMLElement>(`${scope} [data-col-key]`)]
  .filter((c) => c.className.split(" ").includes("border-l-border")).map((c) => c.dataset.colKey);

function dragOnto(source: Element, target: Element): { accepted: boolean; bar: string | null } {
  const dataTransfer = { effectAllowed: "", dropEffect: "", setData: vi.fn(), getData: vi.fn() };
  fireEvent.dragStart(source, { dataTransfer });
  // fireEvent answers false when the page called preventDefault, which is how a header accepts a drop.
  const accepted = !fireEvent.dragOver(target, { dataTransfer });
  const bar = document.querySelector("thead th > span.bg-primary")?.closest<HTMLElement>("th")?.dataset.colKey ?? null;
  fireEvent.drop(target, { dataTransfer });
  fireEvent.dragEnd(source, { dataTransfer });
  return { accepted, bar };
}

describe("DataTable merged header", () => {
  it("a table without blocks keeps its one header row and gets no line", () => {
    show("hg-none", { columns: COLS.map(({ headerGroup: _, ...c }) => c) });
    expect(headRows()).toHaveLength(1);
    expect(document.querySelectorAll(".border-l-border")).toHaveLength(0);
  });

  it("one merged cell over each block, blanks over the rest", () => {
    show("hg-all");
    expect(merged()).toEqual([["", 2], ["Money", 2], ["Cost", 3], ["", 1], ["", 1]]);
    expect(blockCell("Cost").getAttribute("scope")).toBe("colgroup");
    // The widths are measured from the names, so a merged cell must not pass for one.
    expect(document.querySelectorAll("[data-header-groups] [data-col-key]")).toHaveLength(0);
    expect(th("billed").style.width).toBe("100px");
    expect(lines("thead")).toEqual(["billed", "budget", "flags"]);
    expect(lines("tbody tr:first-child")).toEqual(["billed", "budget", "flags"]);
  });

  it("follows what is hidden: a narrower block, no block, no row", () => {
    save("hg-hide", "hidden", ["paid", "budget", "spent", "left", "flags"]);
    show("hg-hide");
    expect(merged()).toEqual([["", 2], ["Money", 1], ["", 1]]);
    // The block is the last thing on screen: the blank after it takes the closing line, in both header rows and the cells.
    // No border there: the blank can be 0 wide, and a border would make the table 1px wider than its frame.
    for (const tr of [...headRows(), document.querySelector<HTMLTableRowElement>("tr[data-rowkey]")!]) {
      const blank = tr.cells[tr.cells.length - 1].className.split(" ");
      expect(blank).toContain(BLANK_LINE);
      expect(blank.filter((c) => c.startsWith("border-l"))).toEqual([]);
    }
    cleanup();
    save("hg-hide", "hidden", ["billed", "paid", "budget", "spent", "left"]);
    show("hg-hide");
    expect(headRows()).toHaveLength(1);
    expect(names()).toEqual(["name", "date", "flags"]);
  });

  it("a layout saved before the blocks still shows each as one merged cell, the new column beside its neighbour", () => {
    // Saved with the amounts mixed up and without "left", which the page added since.
    save("hg-saved", "order", ["date", "name", "budget", "paid", "billed", "spent", "flags"]);
    save("hg-saved", "hidden", ["billed"]);
    show("hg-saved");
    expect(names()).toEqual(["date", "name", "paid", "budget", "spent", "left", "flags"]);
    expect(merged()).toEqual([["", 2], ["Money", 1], ["Cost", 3], ["", 1], ["", 1]]);
  });

  it("freezes with the columns under it, and a block's name stays clear of them", () => {
    save("hg-freeze", "pinned", ["name", "billed"]);
    save("hg-freeze", "pinnedr", ["flags"]);
    show("hg-freeze");
    expect(names()).toEqual(["name", "billed", "date", "paid", "budget", "spent", "left", "flags"]);
    // name | billed ‖ date | paid | budget spent left | (blank) ‖ flags
    expect(merged()).toEqual([["", 1], ["Money", 1], ["", 1], ["Money", 1], ["Cost", 3], ["", 1], ["", 1]]);
    const top = [...headRows()[0].cells];
    expect(top.map((c) => c.style.position)).toEqual(["sticky", "sticky", "", "", "", "", "sticky"]);
    expect(top[0].style.left).toBe(th("name").style.left);
    expect(top[1].style.left).toBe("100px");
    expect(top[1].style.left).toBe(th("billed").style.left);
    expect(top[6].style.right).toBe(th("flags").style.right);
    const name = top[4].querySelector("span")!;
    expect([name.className.includes("sticky"), name.style.left, name.style.right]).toEqual([true, "200px", "100px"]);
    // The freeze lines are drawn already: no block line beside them.
    expect(lines("thead")).toEqual(["billed", "paid", "budget"]);
  });

  it("leaves room for the tick box and the chevron", () => {
    show("hg-gutters", {
      selection: { selectedIds: new Set(), onToggle: () => {}, onToggleAll: () => {} },
      expandable: { render: () => "more" },
    });
    expect(merged()).toEqual([["", 2], ["", 2], ["Money", 2], ["Cost", 3], ["", 1], ["", 1]]);
  });

  it("a column is dragged inside its block, not out of it", () => {
    show("hg-drag");
    expect(dragOnto(th("left"), th("budget"))).toEqual({ accepted: true, bar: "budget" });
    expect(names()).toEqual(["name", "date", "billed", "paid", "left", "budget", "spent", "flags"]);
    expect(dragOnto(th("left"), th("paid"))).toEqual({ accepted: false, bar: null });
    expect(dragOnto(th("left"), th("flags"))).toEqual({ accepted: false, bar: null });
    expect(names()).toEqual(["name", "date", "billed", "paid", "left", "budget", "spent", "flags"]);
  });

  it("a column outside the blocks goes past them all, where the bar shows", () => {
    // The last cost column is hidden: the bar stands on the last one showing, and the column still lands past it.
    save("hg-past", "hidden", ["left"]);
    show("hg-past");
    expect(dragOnto(th("date"), th("billed"))).toEqual({ accepted: true, bar: "spent" });
    expect(names()).toEqual(["name", "billed", "paid", "budget", "spent", "date", "flags"]);
    expect(stored("hg-past", "order")).toEqual(["name", "billed", "paid", "budget", "spent", "left", "date", "flags"]);
    expect(dragOnto(th("flags"), th("spent"))).toEqual({ accepted: true, bar: "billed" });
    expect(names()).toEqual(["name", "flags", "billed", "paid", "budget", "spent", "date"]);
  });

  it("the Columns drawer lists the columns under the same blocks", () => {
    show("hg-drawer");
    fireEvent.click(screen.getByTitle(/^Columns —/));
    const drawer = within(screen.getByRole("dialog"));
    expect(drawer.getByText("Money")).toBeTruthy();
    expect(drawer.getByText("Cost")).toBeTruthy();
  });

  it("a layout picked in the drawer keeps the blocks together and counts as the one on screen", () => {
    show("hg-pick", {
      layoutPresets: [
        { id: "all", label: "Everything", columns: COLS.map((c) => c.key), isDefault: true },
        { id: "mix", label: "Mixed up", columns: ["name", "spent", "billed", "budget", "flags"] },
      ],
    });
    fireEvent.click(screen.getByTitle(/^Columns —/));
    fireEvent.click(screen.getByRole("button", { name: /^Layout/ }));
    fireEvent.click(screen.getByRole("option", { name: /Mixed up/ }));
    expect(names()).toEqual(["name", "billed", "spent", "budget", "flags"]);
    expect(stored("hg-pick", "order")).toEqual(["name", "billed", "paid", "spent", "budget", "left", "flags", "date"]);
    expect(merged()).toEqual([["", 1], ["Money", 1], ["Cost", 2], ["", 1], ["", 1]]);
    expect(screen.getByRole("button", { name: /^Layout/ }).textContent).toContain("Mixed up");
  });

  it("the Excel file gets the merged row above the names; its amounts keep their format", async () => {
    save("hg-xlsx", "hidden", ["date", "paid"]);
    show("hg-xlsx", { exportXlsx: true });
    fireEvent.click(screen.getByRole("button", { name: "Export" }));
    await waitFor(() => expect(sheet.aoa).toHaveLength(4));
    expect(sheet.aoa).toEqual([
      [null, "Money", "Cost", null, null, null],
      ["Name", "Billed", "Budget", "Spent", "Left", "Flags"],
      ["a", 0.01, 0.01, 0.01, 0.01, "a"],
      ["b", 0.02, 0.02, 0.02, 0.02, "b"],
    ]);
    // Cost covers three columns. Money covers one, and Excel refuses a merge of one cell.
    expect(sheet.ws["!merges"]).toEqual([{ s: { r: 0, c: 2 }, e: { r: 0, c: 4 } }]);
    expect([sheet.ws["1:1"], sheet.ws["1:2"], sheet.ws["4:3"]]).toEqual([
      { t: "s", v: "Billed" }, { t: "n", v: 0.01, z: "#,##0.00" }, { t: "n", v: 0.02, z: "#,##0.00" },
    ]);
  });

  it("the Excel file of a table without blocks has no extra row and no merge", async () => {
    sheet.aoa = [];
    show("hg-xlsx-none", { exportXlsx: true, columns: [fact("name", "Name"), amount("billed", "Billed")] });
    fireEvent.click(screen.getByRole("button", { name: "Export" }));
    await waitFor(() => expect(sheet.aoa).toEqual([["Name", "Billed"], ["a", 0.01], ["b", 0.02]]));
    expect(sheet.ws["!merges"]).toBeUndefined();
  });
});
