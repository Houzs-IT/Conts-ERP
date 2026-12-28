import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GridColumnGrip, gridTemplate, useGridColumns, type GridTable } from "./GridColumnGrip";

const save = vi.hoisted(() => vi.fn());
const kept = vi.hoisted(() => ({ widths: {} as Record<string, number> }));
vi.mock("../lib/tableLayouts", () => ({ readMyLineLayout: () => ({ order: [], widths: kept.widths }), saveMyLineLayout: save }));

const TABLE: GridTable = { name: "t", columns: [{ least: 22, px: 22 }, { least: 100 }, { least: 60, px: 80 }] };
const shown = () => document.documentElement.style.getPropertyValue("--cols-t");

function Head() {
  useGridColumns(TABLE);
  return (
    <div data-grid-head="">
      <span /><span>Item<GridColumnGrip table={TABLE} i={1} /></span><span>Qty</span>
    </div>
  );
}
function draw() {
  render(<Head />);
  [22, 300, 80].forEach((width, i) => {
    document.querySelector("[data-grid-head]")!.children[i].getBoundingClientRect = () => ({ width }) as DOMRect;
  });
  return screen.getByTitle("Drag to change the width");
}

afterEach(() => { cleanup(); save.mockClear(); kept.widths = {}; document.documentElement.removeAttribute("style"); });

describe("grid column widths", () => {
  it("keeps a fixed column, shares the room that is left, and lets a widened one fall back", () => {
    expect(gridTemplate(TABLE, [40, 250, 130])).toBe("22px minmax(100px, 250fr) minmax(80px, 130px)");
  });

  it("moves width between two columns, stops at the least width, and saves once at the end", () => {
    const grip = draw();
    fireEvent.mouseDown(grip, { clientX: 300 });
    fireEvent.mouseMove(window, { clientX: 260 });
    expect(shown()).toBe("22px minmax(100px, 260fr) minmax(80px, 120px)");
    fireEvent.mouseMove(window, { clientX: 700 });
    expect(shown()).toBe("22px minmax(100px, 320fr) minmax(60px, 60px)");
    expect(save).not.toHaveBeenCalled();
    fireEvent.mouseUp(window);
    expect(save).toHaveBeenCalledExactlyOnceWith("grid-t", [], { c0: 22, c1: 320, c2: 60 });
  });

  it("widens a saved column that is narrower than its least width", () => {
    kept.widths = { c0: 22, c1: 320, c2: 40 };
    draw();
    expect(shown()).toBe("22px minmax(100px, 320fr) minmax(60px, 60px)");
  });

  it("shows the saved widths, and a double click brings the usual ones back", () => {
    kept.widths = { c0: 40, c1: 320, c2: 60 };
    const grip = draw();
    expect(shown()).toBe("22px minmax(100px, 320fr) minmax(60px, 60px)");
    fireEvent.doubleClick(grip);
    expect(shown()).toBe("");
    expect(save).toHaveBeenCalledWith("grid-t", [], {});
  });
});
