import { describe, expect, it } from "vitest";
import { blockEdges, dropPlace, headerRuns, orderColumns } from "./dataTableHeaderGroups";

/* The merged header's rules (owner, 21 Dec 2026: "我要分大 header … header 可以 merge"): whatever order a person saved,
   each block of columns stays one piece, and a table without blocks behaves as it always did. */

type C = { key: string; headerGroup?: string };
const col = (key: string, headerGroup?: string): C => ({ key, headerGroup });
/** Two facts, the Money block, the Cost block, a last fact. */
const COLS = [col("name"), col("date"), col("billed", "Money"), col("paid", "Money"), col("budget", "Cost"), col("spent", "Cost"), col("left", "Cost"), col("flags")];
const keys = (cs: readonly C[]) => cs.map((c) => c.key);
const order = (saved: string[], cols: C[] = COLS) => keys(orderColumns(cols, saved));

describe("orderColumns", () => {
  it("without blocks: the saved order, then what it has never seen", () => {
    const plain = ["a", "b", "c", "d"].map((k) => col(k));
    expect(order([], plain)).toEqual(["a", "b", "c", "d"]);
    expect(order(["d", "gone", "b"], plain)).toEqual(["d", "b", "a", "c"]);
  });

  it("with nothing saved it is the page's own order", () => {
    expect(order([])).toEqual(keys(COLS));
  });

  it("puts each block together over a layout saved before the blocks, in the person's order inside the block", () => {
    expect(order(["date", "name", "paid", "billed", "spent", "flags", "budget", "left"]))
      .toEqual(["date", "name", "paid", "billed", "spent", "budget", "left", "flags"]);
    // The two blocks saved the other way round: the page says which comes first.
    expect(order(["name", "date", "budget", "billed", "spent", "paid", "left", "flags"]))
      .toEqual(["name", "date", "billed", "paid", "budget", "spent", "left", "flags"]);
  });

  it("an amount saved in front of the facts does not send the facts behind the blocks", () => {
    expect(order(["paid", "name", "date", "billed", "budget", "spent", "left", "flags"]))
      .toEqual(["name", "date", "paid", "billed", "budget", "spent", "left", "flags"]);
  });

  it("a column the layout has never seen stands beside its neighbour in the block", () => {
    // After the one before it…
    expect(order(["name", "date", "billed", "paid", "spent", "budget", "flags"]))
      .toEqual(["name", "date", "billed", "paid", "spent", "left", "budget", "flags"]);
    // …or before the one after it, when it is the block's first.
    expect(order(["name", "date", "paid", "budget", "spent", "left", "flags"]))
      .toEqual(["name", "date", "billed", "paid", "budget", "spent", "left", "flags"]);
  });

  it("a block the layout has never seen still comes in its place, not after the last fact", () => {
    expect(order(["name", "date", "billed", "paid", "flags"]))
      .toEqual(["name", "date", "billed", "paid", "budget", "spent", "left", "flags"]);
  });

  it("gives back the same columns, each once", () => {
    const saved = ["left", "flags", "left", "paid", "nobody", "name"];
    expect([...order(saved)].sort()).toEqual([...keys(COLS)].sort());
  });
});

describe("headerRuns", () => {
  it("is empty when no column on screen stands in a block", () => {
    expect(headerRuns([col("a"), col("b")], 0, 0)).toEqual([]);
    expect(headerRuns([], 0, 0)).toEqual([]);
  });

  it("gives one merged cell per block and one blank per stretch outside them", () => {
    expect(headerRuns(COLS, 0, 0)).toEqual([
      { label: null, from: 0, to: 1 },
      { label: "Money", from: 2, to: 3 },
      { label: "Cost", from: 4, to: 6 },
      { label: null, from: 7, to: 7 },
    ]);
  });

  it("parts a run where the frozen columns end, on either side", () => {
    expect(headerRuns(COLS.slice(0, 7), 3, 1)).toEqual([
      { label: null, from: 0, to: 1 },
      { label: "Money", from: 2, to: 2 },
      { label: "Money", from: 3, to: 3 },
      { label: "Cost", from: 4, to: 5 },
      { label: "Cost", from: 6, to: 6 },
    ]);
  });
});

describe("blockEdges", () => {
  it("no block, no line", () => {
    expect(blockEdges([col("a"), col("b")], 0, 0)).toEqual({ at: new Set(), blank: false });
    expect(blockEdges([], 0, 0)).toEqual({ at: new Set(), blank: false });
  });

  it("marks where each block begins and where the last one ends", () => {
    expect(blockEdges(COLS, 0, 0)).toEqual({ at: new Set([2, 4, 7]), blank: false });
    // The block is the last thing on screen: the blank column after it takes the line.
    expect(blockEdges(COLS.slice(0, 7), 0, 0)).toEqual({ at: new Set([2, 4]), blank: true });
  });

  it("draws none beside a freeze line", () => {
    // Frozen: name, date | billed … left | flags.
    expect(blockEdges(COLS, 2, 1)).toEqual({ at: new Set([4]), blank: true });
    // Everything frozen on the left: the freeze line closes the last block.
    expect(blockEdges(COLS.slice(0, 7), 7, 0)).toEqual({ at: new Set([2, 4]), blank: false });
  });
});

describe("dropPlace", () => {
  it("without blocks a column lands where it is dropped", () => {
    const plain = [col("a"), col("b"), col("c")];
    expect(dropPlace(plain, "a", "c")).toBe("c");
    expect(dropPlace(plain, "c", "a")).toBe("a");
    expect(dropPlace(plain, "a", "nobody")).toBeNull();
  });

  it("a column moves inside its own block and never out of it", () => {
    expect(dropPlace(COLS, "left", "budget")).toBe("budget");
    expect(dropPlace(COLS, "left", "paid")).toBeNull();
    expect(dropPlace(COLS, "left", "flags")).toBeNull();
  });

  it("a column outside the blocks goes past them all, to the far side", () => {
    expect(dropPlace(COLS, "date", "billed")).toBe("left");
    expect(dropPlace(COLS, "flags", "spent")).toBe("billed");
    expect(dropPlace(COLS, "flags", "name")).toBe("name");
  });
});
