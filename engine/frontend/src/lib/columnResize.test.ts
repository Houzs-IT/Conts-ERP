import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installColumnResize, keyOf, shiftWidths } from "./columnResize";

const kept = new Map<string, Record<string, number>>();
vi.mock("./tableLayouts", () => ({
  readMyLineLayout: (key: string) => ({ order: [], widths: kept.get(key) ?? {} }),
  saveMyLineLayout: (key: string, _order: string[], widths: Record<string, number>) => void kept.set(key, widths),
}));

let stop = () => {};
beforeEach(() => { kept.clear(); stop = installColumnResize(); });
afterEach(() => { stop(); document.body.innerHTML = ""; });

/** Three columns of 100 px each. */
function draw(attrs = "", inHead = "") {
  document.body.innerHTML = `<div ${attrs}><table><thead><tr><th style="width: 30px">Item ▲</th><th>Qty${inHead}</th><th>Price</th></tr></thead><tbody><tr><td>a</td><td>1</td><td>2</td></tr></tbody></table></div>`;
  const table = document.querySelector("table")!;
  Object.defineProperty(table.parentElement, "clientWidth", { value: 300, configurable: true });
  const ths = [...table.querySelectorAll("th")];
  ths.forEach((th, i) => { th.getBoundingClientRect = () => ({ left: i * 100, right: (i + 1) * 100, width: 100 }) as DOMRect; });
  return { table, ths };
}
const fire = (el: Element, type: string, clientX: number) => el.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, clientX }));
const settle = () => new Promise((r) => setTimeout(r, 0));

describe("shiftWidths", () => {
  it("takes from the neighbour what it gives, and stops at the least width", () => {
    expect(shiftWidths([100, 100, 100], 1, 30)).toEqual([100, 130, 70]);
    expect(shiftWidths([100, 100, 100], 0, 500)).toEqual([164, 36, 100]);
    expect(shiftWidths([100, 100, 100], 0, -500)).toEqual([36, 164, 100]);
  });
  it("never makes a column that is already narrower than that jump", () => {
    expect(shiftWidths([20, 100], 0, -10)).toEqual([20, 100]);
  });
});

describe("dragging a line between headings", () => {
  it("moves width, does not sort, and the table comes back the same way", async () => {
    const { ths } = draw();
    const sort = vi.fn();
    ths[1].addEventListener("click", sort);
    fire(ths[1], "mousedown", 198);
    fire(document.body, "mousemove", 228);
    fire(document.body, "mouseup", 228);
    fire(ths[1], "click", 228);
    expect(ths.map((t) => t.style.width)).toEqual(["33.333%", "43.333%", "23.333%"]);
    expect(sort).not.toHaveBeenCalled();
    const again = draw().ths;
    await settle();
    expect(again.map((t) => Math.round(parseFloat(t.style.width)))).toEqual([33, 43, 23]);
  });

  it("puts the table's own widths back on a double click", () => {
    const { table, ths } = draw();
    fire(ths[0], "mousedown", 98);
    fire(document.body, "mousemove", 78);
    fire(document.body, "mouseup", 78);
    fire(ths[0], "dblclick", 98);
    expect(ths[0].style.width).toBe("30px");
    expect(table.style.tableLayout).toBe("");
    expect(kept.get(keyOf(ths))).toEqual({});
  });

  it("leaves a click away from the line alone", () => {
    const { ths } = draw();
    const sort = vi.fn();
    ths[1].addEventListener("click", sort);
    fire(ths[1], "mousedown", 150);
    fire(ths[1], "click", 150);
    expect(sort).toHaveBeenCalledOnce();
    expect(kept.size).toBe(0);
  });

  it("leaves printed pages and tables with their own handles alone", () => {
    for (const { ths } of [draw('class="print-area"'), draw("", '<span role="separator"></span>')]) {
      fire(ths[1], "mousedown", 198);
      fire(document.body, "mousemove", 228);
      expect(ths[1].style.width).toBe("");
    }
  });
});
