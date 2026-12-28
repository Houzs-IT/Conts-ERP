// Column widths by hand for line tables drawn as a CSS grid (owner, 24 Dec 2026: "all columns"). Plain tables get them from
// lib/columnResize. The header and every row read one variable, `--cols-<name>`, and fall back to their own columns:
//   grid-template-columns: var(--cols-<name>, <the usual columns>);
import { useLayoutEffect } from "react";
import { dragX } from "../lib/dragX";
import { readMyLineLayout, saveMyLineLayout } from "../lib/tableLayouts";

export interface GridTable {
  name: string;
  /** In order: `px` is the usual width of a column that keeps its size, `least` how narrow it may be dragged.
   *  A column without `px` shares the room that is left; one whose `least` is its `px` never changes. */
  columns: readonly { least: number; px?: number }[];
}

/** The columns for these widths. On a list too narrow for them a widened column falls back to its usual width. */
export function gridTemplate(table: GridTable, widths: readonly number[]): string {
  return table.columns.map((c, i) => {
    if (c.px === undefined) return `minmax(${c.least}px, ${widths[i]}fr)`;
    return c.least === c.px ? `${c.px}px` : `minmax(${Math.min(c.px, widths[i])}px, ${widths[i]}px)`;
  }).join(" ");
}

function show(table: GridTable, widths: readonly number[] | null) {
  const root = document.documentElement.style;
  if (widths) root.setProperty(`--cols-${table.name}`, gridTemplate(table, widths));
  else root.removeProperty(`--cols-${table.name}`);
}

/** Put this person's saved widths on the page. */
export function useGridColumns(table: GridTable) {
  useLayoutEffect(() => {
    const kept = readMyLineLayout(`grid-${table.name}`).widths;
    const widths = table.columns.map((column, columnIndex) => Math.max(kept[`c${columnIndex}`] ? column.least : 0, kept[`c${columnIndex}`] ?? 0));
    show(table, widths.every((w) => w > 0) ? widths : null);
  }, [table]);
}

/** The line at the right end of heading `i`, inside a `relative` heading: drag it to move width between that column and
    the next; double-click it for the usual widths. The headings must be the direct children of `[data-grid-head]`. */
export function GridColumnGrip({ table, i }: { table: GridTable; i: number }) {
  return (
    <span
      title="Drag to change the width"
      className="absolute -bottom-1 -right-1.5 -top-1 z-10 w-2 cursor-col-resize touch-none after:absolute after:inset-y-0 after:left-[3px] after:w-px after:bg-border-strong hover:after:w-1 hover:after:bg-primary"
      onMouseDown={(e) => {
        const head = e.currentTarget.closest("[data-grid-head]");
        if (e.button !== 0 || !head) return;
        e.preventDefault();
        const start = [...head.children].map((c) => Math.round(c.getBoundingClientRect().width));
        const [a, b] = [table.columns[i].least, table.columns[i + 1].least];
        let next: number[] | null = null;
        dragX(e, (dx) => {
          const d = Math.round(Math.max(Math.min(0, a - start[i]), Math.min(Math.max(0, start[i + 1] - b), dx)));
          next = start.map((w, j) => (j === i ? w + d : j === i + 1 ? w - d : w));
          show(table, next);
        }, () => { if (next) saveMyLineLayout(`grid-${table.name}`, [], Object.fromEntries(next.map((w, j) => [`c${j}`, w]))); });
      }}
      onDoubleClick={() => { saveMyLineLayout(`grid-${table.name}`, [], {}); show(table, null); }}
    />
  );
}
