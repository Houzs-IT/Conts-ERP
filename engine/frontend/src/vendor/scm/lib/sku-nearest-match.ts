export type NearestSkuCandidate = { code: string; name: string; category: string };

export type SkuMatchSource = 'exact' | 'normalised' | 'prefix' | 'distance';

export type NearestSkuResult<T extends NearestSkuCandidate> =
  | { sku: T; source: SkuMatchSource }
  | { sku: null; source: null };

const NO_MATCH = { sku: null, source: null } as const;

export function normaliseSkuCode(code: string): string {
  return code.toUpperCase().replace(/[^A-Z0-9]/g, '');
}

function boundedDistance(a: string, b: string, max: number): number {
  if (a === b) return 0;
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    let rowMin = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      const v = Math.min(row[j - 1] + 1, prev[j] + 1, prev[j - 1] + cost);
      row.push(v);
      if (v < rowMin) rowMin = v;
    }
    if (rowMin > max) return max + 1;
    prev = row;
  }
  return prev[b.length];
}

function distanceBudget(len: number): number {
  if (len <= 4) return 0;
  if (len <= 8) return 1;
  return 2;
}

export function findNearestSku<T extends NearestSkuCandidate>(
  candidate: string,
  skus: readonly T[],
): NearestSkuResult<T> {
  const raw = (candidate ?? '').trim();
  if (!raw || skus.length === 0) return NO_MATCH;

  const upper = raw.toUpperCase();
  const exact = skus.filter((s) => s.code.toUpperCase() === upper);
  if (exact.length === 1) return { sku: exact[0], source: 'exact' };
  if (exact.length > 1) return NO_MATCH;

  const target = normaliseSkuCode(raw);
  if (!target) return NO_MATCH;
  const normalised = skus.map((s) => ({ s, n: normaliseSkuCode(s.code) }));

  const normHits = normalised.filter((x) => x.n === target);
  if (normHits.length === 1) return { sku: normHits[0].s, source: 'normalised' };
  if (normHits.length > 1) return NO_MATCH;

  if (target.length >= 4) {
    const prefixHits = normalised.filter((x) => x.n.startsWith(target));
    if (prefixHits.length === 1) return { sku: prefixHits[0].s, source: 'prefix' };
    if (prefixHits.length > 1) return NO_MATCH;
  }

  const budget = distanceBudget(target.length);
  if (budget === 0) return NO_MATCH;
  let best: { s: T; d: number } | null = null;
  let runnerUp = Infinity;
  for (const { s, n } of normalised) {
    const d = boundedDistance(target, n, budget);
    if (d > budget) continue;
    if (!best || d < best.d) {
      if (best) runnerUp = best.d;
      best = { s, d };
    } else if (d < runnerUp) {
      runnerUp = d;
    }
  }
  if (!best || runnerUp === best.d) return NO_MATCH;
  return { sku: best.s, source: 'distance' };
}
