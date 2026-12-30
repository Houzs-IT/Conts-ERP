/* DataTable's merged header (owner, 21 Dec 2026: "我要分大 header，invoice 的一块，cost 一块，margin 一块").
 *
 * A column joins a block with `Column.headerGroup`; the table draws a row above the column names with one merged cell
 * per block. The page decides which block a column is in and which block comes first. The person keeps everything
 * else: the order inside a block, what is hidden, the widths, what is frozen. So a block is always ONE merged cell,
 * also over a layout saved before the blocks existed.
 *
 * A table without `headerGroup` gets back from every function here exactly what it had before. */

type Grouped = { key: string; headerGroup?: string };

/** The columns in the order saved for this table, with every block in one piece.
 *
 *  A column the saved order has never seen goes last, or, in a block, beside its neighbour of the page's own order
 *  ("Cost left" lands after "Cost spent", not after the last column). The blocks stand side by side in the page's
 *  order; a column outside them keeps its side: in front, unless most of the blocks' columns were saved before it. */
export function orderColumns<C extends Grouped>(columns: readonly C[], saved: readonly string[]): C[] {
  const left = new Map(columns.map((c) => [c.key, c]));
  const ordered: C[] = [];
  for (const key of saved) {
    const c = left.get(key);
    if (!c) continue;
    ordered.push(c);
    left.delete(key);
  }
  for (const c of columns) {
    if (left.has(c.key)) ordered.splice(placeOfNew(columns, ordered, c), 0, c);
  }
  return keepBlocks(columns, ordered);
}

/** Where a column missing from the saved order goes: after the nearest column before it in its own block, else before
 *  the nearest one after it. The first of a new block goes after the other blocks, and all else at the end. */
function placeOfNew<C extends Grouped>(columns: readonly C[], ordered: readonly C[], c: C): number {
  if (!c.headerGroup) return ordered.length;
  const block = columns.filter((x) => x.headerGroup === c.headerGroup);
  const own = block.indexOf(c);
  const placed = (x: C) => ordered.includes(x);
  const before = block.slice(0, own).reverse().find(placed);
  if (before) return ordered.indexOf(before) + 1;
  const after = block.slice(own + 1).find(placed);
  if (after) return ordered.indexOf(after);
  const lastInBlocks = ordered.map((x) => !!x.headerGroup).lastIndexOf(true);
  return lastInBlocks < 0 ? ordered.length : lastInBlocks + 1;
}

function keepBlocks<C extends Grouped>(columns: readonly C[], ordered: C[]): C[] {
  const labels = [...new Set(columns.flatMap((c) => c.headerGroup ?? []))];
  if (labels.length === 0) return ordered;
  const inBlocks = ordered.filter((c) => c.headerGroup).length;
  const front: C[] = [];
  const back: C[] = [];
  let passed = 0;
  for (const c of ordered) {
    if (c.headerGroup) passed += 1;
    else (passed * 2 > inBlocks ? back : front).push(c);
  }
  return [...front, ...labels.flatMap((g) => ordered.filter((c) => c.headerGroup === g)), ...back];
}

/** One cell of the row above the names: a block's merged cell, or the blank over columns outside the blocks. */
export type HeaderRun = { label: string | null; from: number; to: number };

/** The cells of the row above the names, left to right; none when no block has a column on screen. A merged cell cannot
 *  be half frozen and half scrolling, so a run also ends where the frozen columns do. */
export function headerRuns(columns: ReadonlyArray<Pick<Grouped, "headerGroup">>, frozenLeft: number, frozenRight: number): HeaderRun[] {
  if (!columns.some((c) => c.headerGroup)) return [];
  const runs: HeaderRun[] = [];
  columns.forEach((c, i) => {
    const label = c.headerGroup ?? null;
    const last = runs.at(-1);
    const freezeLine = i === frozenLeft || i === columns.length - frozenRight;
    if (last?.label === label && !freezeLine) last.to = i;
    else runs.push({ label, from: i, to: i });
  });
  return runs;
}

/** Where a block begins or ends on screen, for the line drawn down the table there: the positions of the columns with
 *  that line on their left, and whether the blank column that takes the slack (before the right-frozen ones) has it. */
export type BlockEdges = { at: ReadonlySet<number>; blank: boolean };

/** The line itself. It colours the left side only, so the cell's own bottom border keeps its colour. */
export const BLOCK_LINE = "border-l border-l-border";
/** The same line in the blank column, drawn as an inner shadow: that column can be 0 wide, and a border would then push
 *  the table 1px past its frame, which brings up a scroll bar. */
export const BLANK_LINE = "shadow-[inset_1px_0_0_theme(colors.border.DEFAULT)]";

/** Beside a freeze line there is no edge: that line is drawn already. */
export function blockEdges(columns: readonly Grouped[], frozenLeft: number, frozenRight: number): BlockEdges {
  const at = new Set<number>();
  const blankAt = columns.length - frozenRight;
  columns.forEach((c, i) => {
    if (i > 0 && i !== frozenLeft && i !== blankAt && columns[i - 1].headerGroup !== c.headerGroup) at.add(i);
  });
  return { at, blank: blankAt > 0 && blankAt !== frozenLeft && !!columns[blankAt - 1].headerGroup };
}

/** Where a column carried onto `target` lands: that column's place, in its own block or outside the blocks. A column
 *  outside the blocks cannot go into one, so over a block it goes past them all, to the far side. Null = it stays:
 *  which block a column belongs to is the page's to say. */
export function dropPlace(columns: readonly Grouped[], key: string, target: string): string | null {
  const from = columns.findIndex((c) => c.key === key);
  const to = columns.findIndex((c) => c.key === target);
  if (from < 0 || to < 0) return null;
  if (columns[from].headerGroup === columns[to].headerGroup) return target;
  if (columns[from].headerGroup) return null;
  const inBlocks = columns.filter((c) => c.headerGroup);
  return inBlocks[from < to ? inBlocks.length - 1 : 0].key;
}
