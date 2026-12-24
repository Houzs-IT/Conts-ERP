type Grouped = { key: string; headerGroup?: string };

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

export type HeaderRun = { label: string | null; from: number; to: number };

export function headerRuns(columns: readonly Grouped[], frozenLeft: number, frozenRight: number): HeaderRun[] {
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

export type BlockEdges = { at: ReadonlySet<number>; blank: boolean };

export const BLOCK_LINE = "border-l border-l-border";
export const BLANK_LINE = "shadow-[inset_1px_0_0_theme(colors.border.DEFAULT)]";

export function blockEdges(columns: readonly Grouped[], frozenLeft: number, frozenRight: number): BlockEdges {
  const at = new Set<number>();
  const blankAt = columns.length - frozenRight;
  columns.forEach((c, i) => {
    if (i > 0 && i !== frozenLeft && i !== blankAt && columns[i - 1].headerGroup !== c.headerGroup) at.add(i);
  });
  return { at, blank: blankAt > 0 && blankAt !== frozenLeft && !!columns[blankAt - 1].headerGroup };
}

export function dropPlace(columns: readonly Grouped[], key: string, target: string): string | null {
  const from = columns.findIndex((c) => c.key === key);
  const to = columns.findIndex((c) => c.key === target);
  if (from < 0 || to < 0) return null;
  if (columns[from].headerGroup === columns[to].headerGroup) return target;
  if (columns[from].headerGroup) return null;
  const inBlocks = columns.filter((c) => c.headerGroup);
  return inBlocks[from < to ? inBlocks.length - 1 : 0].key;
}
