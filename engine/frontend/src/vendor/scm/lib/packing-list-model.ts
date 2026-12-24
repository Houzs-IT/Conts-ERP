import type { PackingStop } from './packing-list-queries';

export type LoadingSection<S> = {
  load_no: number;
  stop: S;
};

export function loadingOrder<S extends { stop_no: number }>(stops: readonly S[]): LoadingSection<S>[] {
  const byDelivery = [...stops].sort((a, b) => a.stop_no - b.stop_no);
  const out: LoadingSection<S>[] = [];
  for (let i = byDelivery.length - 1; i >= 0; i -= 1) {
    out.push({ load_no: out.length + 1, stop: byDelivery[i] });
  }
  return out;
}

export const DO_RUNG: ReadonlyMap<string, { rung: number; label: string }> = new Map([
  ['DRAFT', { rung: 0, label: 'Draft' }],
  ['LOADED', { rung: 1, label: 'Confirmed' }],
  ['DISPATCHED', { rung: 2, label: 'Loaded' }],
  ['IN_TRANSIT', { rung: 3, label: 'In Transit' }],
  ['SIGNED', { rung: 4, label: 'Delivered' }],
  ['DELIVERED', { rung: 4, label: 'Delivered' }],
  ['INVOICED', { rung: 4, label: 'Delivered' }],
]);

export type StatusRollup = {
  label: string;
  reached: number;
  total: number;
  cancelled: number;
};

/**
 * Null when there is nothing to roll up — no readable delivery order at all, or
 * every one of them cancelled. The caller renders a dash: an empty bucket must
 * never print a confident zero, because a company predicate that matched
 * nothing and a lorry that is genuinely empty are the same shape here.
 */
export function rollupDeliveryStatus(
  stops: readonly Pick<PackingStop, 'do_id' | 'do_status'>[],
): StatusRollup | null {
  const byDo = new Map<string, string>();
  for (const s of stops) {
    if (!s.do_id || !s.do_status) continue;
    byDo.set(s.do_id, String(s.do_status).toUpperCase());
  }
  let cancelled = 0;
  const rungs: number[] = [];
  for (const status of byDo.values()) {
    if (status === 'CANCELLED') { cancelled += 1; continue; }
    const hit = DO_RUNG.get(status);
    if (hit) rungs.push(hit.rung);
  }
  if (rungs.length === 0) return null;

  const top = Math.max(...rungs);
  const label = [...DO_RUNG.values()].find((r) => r.rung === top)?.label ?? 'Draft';
  return {
    label,
    reached: rungs.filter((r) => r >= top).length,
    total: rungs.length,
    cancelled,
  };
}

export function rollupLabel(rollup: StatusRollup | null): string | null {
  return rollup ? `${rollup.label} ${rollup.reached}/${rollup.total}` : null;
}

const rackNum = (s: string): number => {
  const m = s.match(/\d+/);
  return m ? Number(m[0]) : Number.POSITIVE_INFINITY;
};

export function compareRackLabels(a: string, b: string): number {
  return rackNum(a) - rackNum(b) || a.localeCompare(b);
}

export function formatRacksCompact(labels: readonly (string | null | undefined)[]): string {
  const seen = new Set<string>();
  for (const raw of labels) {
    const v = (raw ?? '').trim();
    if (v) seen.add(v);
  }
  if (seen.size === 0) return '';
  const sorted = [...seen].sort(compareRackLabels);
  const stripped = sorted.map((s) => s.replace(/^rack\s*/i, '').trim() || s);
  return `Rack ${stripped.join(', ')}`;
}

export function fmtM3(m3Milli: number | null | undefined): string | null {
  if (m3Milli == null) return null;
  return `${(m3Milli / 1000).toFixed(2)} m³`;
}

