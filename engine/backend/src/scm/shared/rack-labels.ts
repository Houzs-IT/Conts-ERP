export type SeedRackSpec = {
  prefix?: string | null;
  series?: string | null;
  count: number;
  levels?: number | null;
};

export const MAX_SEED_RACKS = 200;

export function buildSeedRackLabels(spec: SeedRackSpec): string[] {
  const prefix = String(spec.prefix ?? '').trim();
  const series = String(spec.series ?? '').trim();
  const count = Math.floor(Number(spec.count));
  const rawLevels = Math.floor(Number(spec.levels ?? 1));
  const levels = Number.isFinite(rawLevels) && rawLevels > 0 ? rawLevels : 1;
  if (!Number.isFinite(count) || count < 1) return [];

  const head = prefix ? `${prefix} ` : '';
  const out: string[] = [];
  for (let aisle = 1; aisle <= count; aisle++) {
    for (let level = 1; level <= levels; level++) {
      out.push(levels === 1 ? `${head}${series}${aisle}` : `${head}${series}${aisle}.${level}`);
      if (out.length >= MAX_SEED_RACKS) return out;
    }
  }
  return out;
}
