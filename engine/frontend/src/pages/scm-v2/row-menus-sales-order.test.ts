import { describe, expect, test, vi } from "vitest";
import type { RowMenuItem } from "../../lib/rowMenu";
import { salesOrderRowMenu } from "./row-menus";

type Row = {
  status?: string | null;
  on_hold?: boolean | null;
  doc_no: string;
  do_refs?: Array<{ id: string; docNo: string }> | null;
  si_refs?: Array<{ id: string; docNo: string }> | null;
};
const labels = (m: RowMenuItem[]) => m.map((x) => (x.divider ? "—" : x.label));
const R = (o: { status?: string | null; on_hold?: boolean | null; migrated_readonly?: boolean } = {}): Row =>
  ({ doc_no: "SO-0001", ...o });
const noop = () => {};

const soMenu = (over: Partial<Parameters<typeof salesOrderRowMenu<Row>>[0]> = {}) =>
  salesOrderRowMenu<Row>({
    open: noop, edit: noop, copyAsNew: noop, print: noop, confirm: noop, transferToDo: noop,
    setStatus: noop, close: noop, setHold: noop, cancel: noop, reopen: noop, canDeliver: true,
    ...over,
  });

describe("Close remaining", () => {
  test.each(["CONFIRMED", "IN_PRODUCTION", "READY_TO_SHIP", "DELIVERED", "INVOICED", "ON_HOLD"])(
    "is offered on a live order (%s)",
    (status) => {
      expect(labels(soMenu()(R({ status })))).toContain("Close remaining");
    },
  );

  test.each(["DRAFT", "CANCELLED", "CLOSED"])("is NOT offered on %s", (status) => {
    expect(labels(soMenu()(R({ status })))).not.toContain("Close remaining");
  });

  test("is never labelled just 'Close'", () => {
    expect(labels(soMenu()(R({ status: "CONFIRMED" })))).not.toContain("Close");
  });

  test("calls its own handler, not a hand-written status write", () => {
    const close = vi.fn();
    const setStatus = vi.fn();
    const item = soMenu({ close, setStatus })(R({ status: "DELIVERED" }))
      .find((i) => i.label === "Close remaining");
    item!.onClick();
    expect(close).toHaveBeenCalledTimes(1);
    expect(setStatus).not.toHaveBeenCalled();
  });
});

describe("a closed order is terminal on this menu", () => {
  test("offers no Transfer to Delivery Order", () => {
    expect(labels(soMenu()(R({ status: "CLOSED" }))).join("|")).not.toMatch(/Delivery Order/);
  });

  test("still offers the hold marker, which says nothing about the status", () => {
    expect(labels(soMenu()(R({ status: "CLOSED" })))).toContain("Put On Hold");
  });

  test("a held order is still offered Close remaining", () => {
    expect(labels(soMenu()(R({ status: "CONFIRMED", on_hold: true })))).toContain("Close remaining");
  });

  test("still offers Cancel, alone, last and red", () => {
    const m = soMenu()(R({ status: "CLOSED" }));
    const last = m[m.length - 1]!;
    expect(last.label).toBe("Cancel order");
    expect(last.danger).toBe(true);
    expect(m[m.length - 2]!.divider).toBe(true);
  });
});

describe("Print, for the whole chain", () => {
  const withChain = (over: Partial<Row> = {}): Row => ({
    doc_no: "HC-SO-2608-001",
    status: "CONFIRMED",
    do_refs: [
      { id: "do-uuid-1", docNo: "HC-DO-2608-003" },
      { id: "do-uuid-2", docNo: "HC-DO-2608-004" },
    ],
    si_refs: [{ id: "si-uuid-1", docNo: "HC-SI-2608-007" }],
    ...over,
  });

  test("every chain document is offered, in the first group, before the separator", () => {
    const items = labels(soMenu()(withChain()));
    expect(items.slice(0, items.indexOf("—"))).toEqual([
      "Open", "Edit", "Copy as new", "Print",
      "Print Delivery Order HC-DO-2608-003",
      "Print Delivery Order HC-DO-2608-004",
      "Print Sales Invoice HC-SI-2608-007",
    ]);
  });

  test("clicking a chain entry asks for THAT document, not the row's own", () => {
    const print = vi.fn();
    const menu = soMenu({ print })(withChain());
    menu.find((i) => i.label === "Print Delivery Order HC-DO-2608-004")?.onClick();
    expect(print).toHaveBeenCalledWith({ doc: "do", docNo: "HC-DO-2608-004", key: "do-uuid-2" });
  });

  test("plain Print still asks for the row's own document, addressed by its number", () => {
    const print = vi.fn();
    soMenu({ print })(withChain()).find((i) => i.label === "Print")?.onClick();
    expect(print).toHaveBeenCalledWith({ doc: "so", docNo: "HC-SO-2608-001", key: "HC-SO-2608-001" });
  });

  test("an order with nothing downstream offers Print and nothing else", () => {
    const items = labels(soMenu()(withChain({ do_refs: [], si_refs: [] })));
    expect(items.slice(0, items.indexOf("—"))).toEqual(["Open", "Edit", "Copy as new", "Print"]);
    expect(items.some((l) => l.startsWith("Print "))).toBe(false);
  });

  test("the groups after Print are untouched", () => {
    const items = labels(soMenu()(withChain({ status: "DRAFT", do_refs: [], si_refs: [] })));
    expect(items).toEqual([
      "Open", "Edit", "Copy as new", "Print", "—", "Confirm", "Put On Hold", "—", "Cancel order",
    ]);
  });
});

describe("Copy as new", () => {
  test.each(["DRAFT", "CONFIRMED", "CANCELLED", "CLOSED"])("is offered on %s", (status) => {
    expect(labels(soMenu()(R({ status })))).toContain("Copy as new");
  });

  test("is offered on an order carried over from AutoCount", () => {
    expect(labels(soMenu()(R({ status: "CONFIRMED", migrated_readonly: true })))).toContain("Copy as new");
  });
});
