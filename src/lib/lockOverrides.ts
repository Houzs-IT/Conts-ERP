export interface ShownLock { by: string; at: string }
export type Overrides = Record<string, Partial<Record<string, ShownLock | null>>>;

export const cellKey = (unitId: string, stage: string): string => `${unitId}:${stage}`;

export function startClick(busy: Set<string>, key: string): boolean {
  if (busy.has(key)) return false;
  busy.add(key);
  return true;
}

export function settleOverrides(over: Overrides, busy: Set<string>): Overrides {
  let dropped = false;
  const next: Overrides = {};
  for (const [unitId, cells] of Object.entries(over)) {
    const left = Object.fromEntries(Object.entries(cells).filter(([stage]) => busy.has(cellKey(unitId, stage))));
    if (Object.keys(left).length !== Object.keys(cells).length) dropped = true;
    if (Object.keys(left).length) next[unitId] = left;
  }
  return dropped ? next : over;
}
