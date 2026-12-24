export type ShippedProgress = {
  shipped: number;
  deliverable: number;
  state: 'none' | 'partial' | 'full' | 'unknown';
};

export type ShippedProgressFields = {
  shipped_qty?: number | null;
  deliverable_qty?: number | null;
};

export function shippedProgressOf(r: ShippedProgressFields): ShippedProgress {
  const shipped = r.shipped_qty;
  const deliverable = r.deliverable_qty;
  if (typeof shipped !== 'number' || typeof deliverable !== 'number') {
    return { shipped: 0, deliverable: 0, state: 'unknown' };
  }
  if (deliverable <= 0) return { shipped, deliverable, state: 'none' };
  if (shipped <= 0) return { shipped, deliverable, state: 'none' };
  return { shipped, deliverable, state: shipped >= deliverable ? 'full' : 'partial' };
}

export function shippedProgressLabel(p: ShippedProgress): string | null {
  if (p.state === 'unknown') return null;
  if (p.deliverable <= 0) return '—';
  return `${p.shipped} / ${p.deliverable}`;
}

export type ShippedProgressLineFields = {
  delivered_qty?: number | null;
  remaining_qty?: number | null;
};

export function shippedProgressOfLine(l: ShippedProgressLineFields): ShippedProgress {
  const delivered = l.delivered_qty;
  const remaining = l.remaining_qty;
  if (typeof delivered !== 'number' || typeof remaining !== 'number') {
    return { shipped: 0, deliverable: 0, state: 'unknown' };
  }
  return shippedProgressOf({ shipped_qty: delivered, deliverable_qty: delivered + remaining });
}
