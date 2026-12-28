// Drag a line between two column headers to move width from one column to the other, on every plain
// <table> of the app (owner, 24 Dec 2026: "all columns"). A table that draws its own handles is left to them, and so is
// a page made to be printed. The widths are kept per set of headings, where the app says (Store). Property OS uses this file too.
// The table keeps its total width, so nothing is pushed off the screen.

import { dragX } from "./dragX";

const EDGE_PX = 6;
const MIN_PX = 36;
/** Widths are kept as parts of this, not pixels: the server keeps 40 to 2,000 (routes/tableLayouts.ts). */
const PARTS = 2000;

type Widths = Record<string, number>;
export interface WidthStore { read: (key: string) => Widths; save: (key: string, widths: Widths) => void }

/** Two neighbours after `dx` moves from the right one to the left one; neither gets narrower than the minimum, or than it already was. */
export function shiftWidths(widths: number[], i: number, dx: number): number[] {
  const min = (w: number) => Math.min(w, MIN_PX);
  const d = Math.max(min(widths[i]) - widths[i], Math.min(widths[i + 1] - min(widths[i + 1]), dx));
  return widths.map((w, j) => (j === i ? w + d : j === i + 1 ? w - d : w));
}

function headerCells(table: HTMLTableElement): HTMLTableCellElement[] | null {
  if (table.closest(".print-area") || table.tHead?.querySelector("[role=separator]")) return null;
  const cells = [...(table.tHead?.rows[0]?.cells ?? [])];
  return cells.length > 1 && cells.every((c) => c.colSpan === 1) ? cells : null;
}

/** The headings, without sort arrows so that sorting does not lose the widths, as a short key. */
export function keyOf(cells: HTMLTableCellElement[]): string {
  const text = cells.map((c) => c.textContent.replace(/[^\p{L}\p{N}%]+/gu, " ").trim()).join("|");
  let h = 5381;
  for (const ch of text) h = (Math.imul(h, 33) ^ (ch.codePointAt(0) ?? 0)) >>> 0;
  return `cols-${cells.length}-${h.toString(36)}`;
}

function sizers(table: HTMLTableElement, cells: HTMLElement[]): HTMLElement[] {
  const cols = [...table.querySelectorAll<HTMLElement>(":scope > colgroup > col")];
  return cols.length === cells.length ? cols : cells;
}

function clear(table: HTMLTableElement) {
  if (!table.dataset.resized) return;
  delete table.dataset.resized;
  table.style.tableLayout = "";
  table.querySelectorAll<HTMLElement>("[data-width-before]").forEach((el) => {
    el.style.width = el.dataset.widthBefore ?? "";
    delete el.dataset.widthBefore;
  });
}

function apply(table: HTMLTableElement, cells: HTMLTableCellElement[], key: string, shares: number[]) {
  if (table.dataset.resized !== key) clear(table);
  table.dataset.resized = key;
  table.style.tableLayout = "fixed";
  sizers(table, cells).forEach((el, i) => {
    el.dataset.widthBefore ??= el.style.width;
    el.style.width = `${(shares[i] * 100).toFixed(3)}%`;
  });
}

function restore(table: HTMLTableElement, store: WidthStore) {
  const cells = headerCells(table);
  const key = cells && keyOf(cells);
  // "at" is the table's width when they were set.
  const kept = key ? store.read(key) : {};
  const parts = cells?.map((_, i) => kept[`c${i}`] ?? 0) ?? [];
  const sum = parts.reduce((a, b) => a + b, 0);
  // On a much narrower screen the shares would squeeze the small columns: the table's own widths are better there.
  if (!cells || !key || parts.some((x) => x <= 0) || (table.parentElement?.clientWidth ?? 0) < kept.at * 0.8) clear(table);
  else apply(table, cells, key, parts.map((x) => x / sum));
}

function edgeAt(e: MouseEvent): { table: HTMLTableElement; cells: HTMLTableCellElement[]; i: number } | null {
  const th = e.target instanceof Element ? e.target.closest<HTMLTableCellElement>("thead th, thead td") : null;
  const table = th?.closest("table");
  if (!th || !table) return null;
  const cells = headerCells(table);
  const at = cells?.indexOf(th) ?? -1;
  if (!cells || at < 0) return null;
  const r = th.getBoundingClientRect();
  if (r.right - e.clientX <= EDGE_PX && at < cells.length - 1) return { table, cells, i: at };
  if (e.clientX - r.left <= EDGE_PX && at > 0) return { table, cells, i: at - 1 };
  return null;
}

export function installColumnResize(store: WidthStore): () => void {
  let marked: HTMLElement | null = null;
  let dragging = false;
  let swallowClick = false;
  const mark = (th: HTMLElement | null) => {
    if (th === marked) return;
    marked?.removeAttribute("data-col-edge");
    th?.setAttribute("data-col-edge", "");
    document.documentElement.toggleAttribute("data-col-resizing", !!th);
    marked = th;
  };

  const onMove = (e: MouseEvent) => {
    if (dragging) return;
    const edge = edgeAt(e);
    mark(edge ? edge.cells[edge.i] : null);
  };

  const onDown = (e: MouseEvent) => {
    swallowClick = false;
    if (e.button !== 0) return;
    const edge = edgeAt(e);
    if (!edge) return;
    e.preventDefault();
    e.stopPropagation();
    const { table, cells, i } = edge;
    const key = keyOf(cells);
    const widths = cells.map((c) => c.getBoundingClientRect().width);
    const total = widths.reduce((a, b) => a + b, 0);
    if (total <= 0) return;
    dragging = true;
    swallowClick = true;
    let shares: number[] | null = null;
    dragX(e, (dx) => {
      shares = shiftWidths(widths, i, dx).map((w) => w / total);
      apply(table, cells, key, shares);
    }, () => {
      dragging = false;
      mark(null);
      if (!shares) return;
      const kept = Object.fromEntries(shares.map((x, j) => [`c${j}`, Math.round(x * PARTS)]));
      store.save(key, { ...kept, at: Math.round(Math.min(total, table.parentElement?.clientWidth ?? total)) });
    });
  };

  // The press on the line must not also sort the column.
  const onClick = (e: MouseEvent) => {
    if (!swallowClick) return;
    swallowClick = false;
    e.preventDefault();
    e.stopPropagation();
  };

  const onDouble = (e: MouseEvent) => {
    const edge = edgeAt(e);
    if (!edge) return;
    e.preventDefault();
    e.stopPropagation();
    store.save(keyOf(edge.cells), {});
    clear(edge.table);
  };

  const restoreAll = () => document.querySelectorAll("table").forEach((t) => restore(t, store));
  const HEAD = "table, thead, thead *";
  const seen = new MutationObserver((records) => {
    if (dragging) return;
    const touched = records.some((r) => [...r.addedNodes, ...r.removedNodes].some((n) => n instanceof Element && (n.matches(HEAD) || n.querySelector("table") !== null))
      || (r.removedNodes.length > 0 && r.target instanceof Element && r.target.matches("thead tr")));
    if (touched) restoreAll();
  });

  document.addEventListener("mousemove", onMove, { passive: true });
  document.addEventListener("mousedown", onDown, true);
  document.addEventListener("click", onClick, true);
  document.addEventListener("dblclick", onDouble, true);
  window.addEventListener("resize", restoreAll);
  seen.observe(document.body, { childList: true, subtree: true });
  restoreAll();
  return () => {
    document.removeEventListener("mousemove", onMove);
    document.removeEventListener("mousedown", onDown, true);
    document.removeEventListener("click", onClick, true);
    document.removeEventListener("dblclick", onDouble, true);
    window.removeEventListener("resize", restoreAll);
    seen.disconnect();
    mark(null);
  };
}
