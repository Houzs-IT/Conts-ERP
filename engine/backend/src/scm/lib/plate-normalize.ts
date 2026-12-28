export function normalizePlate(raw: string | null | undefined): string {
  if (raw == null) return '';
  return String(raw).replace(/[^A-Za-z0-9]/g, '').toUpperCase();
}

export interface PlateRow {
  id: string;
  plate: string;
  refs?: number;
  active?: boolean;
  createdAt?: string | null;
}

export interface DuplicateGroup {
  canonical: string;
  survivor: PlateRow;
  losers: PlateRow[];
}

export function pickSurvivor(rows: readonly PlateRow[]): PlateRow {
  return [...rows].sort((a, b) => {
    const refs = (b.refs ?? 0) - (a.refs ?? 0);
    if (refs !== 0) return refs;
    const act = Number(b.active !== false) - Number(a.active !== false);
    if (act !== 0) return act;
    const ca = a.createdAt ?? '';
    const cb = b.createdAt ?? '';
    if (ca !== cb) return ca < cb ? -1 : 1;
    return a.id < b.id ? -1 : 1;
  })[0];
}

export function findDuplicateGroups(rows: readonly PlateRow[]): DuplicateGroup[] {
  const byCanonical = new Map<string, PlateRow[]>();
  for (const r of rows) {
    const c = normalizePlate(r.plate);
    if (!c) continue;
    const list = byCanonical.get(c) ?? [];
    list.push(r);
    byCanonical.set(c, list);
  }

  const groups: DuplicateGroup[] = [];
  for (const [canonical, list] of byCanonical) {
    if (list.length < 2) continue;
    const survivor = pickSurvivor(list);
    groups.push({ canonical, survivor, losers: list.filter((r) => r.id !== survivor.id) });
  }
  return groups.sort((a, b) => (a.canonical < b.canonical ? -1 : 1));
}

export function findRenames(rows: readonly PlateRow[]): Array<{ id: string; from: string; to: string }> {
  const counts = new Map<string, number>();
  for (const r of rows) {
    const c = normalizePlate(r.plate);
    if (c) counts.set(c, (counts.get(c) ?? 0) + 1);
  }
  const out: Array<{ id: string; from: string; to: string }> = [];
  for (const r of rows) {
    const c = normalizePlate(r.plate);
    if (!c || c === r.plate) continue;
    if ((counts.get(c) ?? 0) > 1) continue;
    out.push({ id: r.id, from: r.plate, to: c });
  }
  return out.sort((a, b) => (a.to < b.to ? -1 : 1));
}
