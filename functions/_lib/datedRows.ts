export const inForce = <T extends { effective_from: string }>(rows: T[] | undefined, day: string): T | null => rows?.find(r => r.effective_from <= day) ?? null;

export function heldContract<T extends { id: string; starts_on: string | null }>(current: T | null, rows: T[], today: string): T | null {
  if (!current?.starts_on || current.starts_on.slice(0, 10) <= today) return null;
  return rows.filter(r => r.id !== current.id && r.starts_on && r.starts_on.slice(0, 10) <= today)
    .sort((a, b) => String(b.starts_on).localeCompare(String(a.starts_on)))[0] ?? null;
}
