export function tickedOrAll<T>(
  rows: readonly T[],
  selectedIds: ReadonlySet<string> | undefined,
  getRowKey: (row: T) => string | number,
): { rows: T[]; picked: boolean } {
  if (selectedIds && selectedIds.size > 0) {
    const picked = rows.filter((r) => selectedIds.has(String(getRowKey(r))));
    if (picked.length > 0) return { rows: picked, picked: true };
  }
  return { rows: [...rows], picked: false };
}
