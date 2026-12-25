/**
 * A form of named groups (one per saved section) meeting a newer answer of what it was filled from: every field still
 * as it was filled takes the newer value, a field being edited keeps what was typed. So a save never sends back an
 * older value the person did not choose.
 */
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export function rebaseForm<T extends object>(form: T, filledFrom: T, newer: T): T {
  const out: Record<string, unknown> = {};
  for (const [group, value] of Object.entries(newer as Record<string, unknown>)) {
    const typed = (form as Record<string, unknown>)[group] as Record<string, unknown> | undefined;
    const before = (filledFrom as Record<string, unknown>)[group] as Record<string, unknown> | undefined;
    if (!typed || !before || typeof value !== 'object' || value === null) {
      out[group] = same(typed, before) ? value : typed;
      continue;
    }
    out[group] = Object.fromEntries(Object.entries(value as Record<string, unknown>)
      .map(([field, next]) => [field, same(typed[field], before[field]) ? next : typed[field]]));
  }
  return out as T;
}

/** Why a settings form may not be saved yet, or null: its values have to be here, and the last read of them good. */
export function saveBlocked(data: unknown, error: string | null): string | null {
  if (error) return 'The latest settings could not be read. Press Retry first.';
  return data == null ? 'Still loading the settings.' : null;
}
