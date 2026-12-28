export type GroupableLine = {
  id: string;
  itemCode: string;
  productName: string | null;
  systemQty: number | null;
  countedQtyInput: string;
};

export type ModelGroup<T extends GroupableLine> = {
  itemCode: string;
  productName: string | null;
  lines: T[];
  /* Sum of system qty across the group; null when ANY line hides it (blind) —
     a partial sum would leak the very number the blind flag withholds. */
  systemTotal: number | null;
  countedTotal: number;
  countedLines: number;
};

const parseCounted = (s: string): number | null => {
  if (s.trim() === '') return null;
  const n = Math.max(0, Math.floor(Number(s)));
  return Number.isFinite(n) ? n : null;
};

export function groupByModel<T extends GroupableLine>(lines: readonly T[]): ModelGroup<T>[] {
  const byCode = new Map<string, ModelGroup<T>>();
  const out: ModelGroup<T>[] = [];
  for (const l of lines) {
    let g = byCode.get(l.itemCode);
    if (!g) {
      g = {
        itemCode: l.itemCode,
        productName: l.productName,
        lines: [],
        systemTotal: 0,
        countedTotal: 0,
        countedLines: 0,
      };
      byCode.set(l.itemCode, g);
      out.push(g);
    }
    g.lines.push(l);
    if (g.productName == null && l.productName != null) g.productName = l.productName;
    if (l.systemQty == null) g.systemTotal = null;
    else if (g.systemTotal != null) g.systemTotal += l.systemQty;
    const counted = parseCounted(l.countedQtyInput);
    if (counted != null) {
      g.countedTotal += counted;
      g.countedLines += 1;
    }
  }
  return out;
}
