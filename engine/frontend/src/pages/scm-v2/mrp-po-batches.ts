export const MAX_POS_PER_REQUEST = 3;

export type PoPick = { soItemId: string; qty: number; supplierId: string | null };

export function poRequestBatches<P extends PoPick>(
  picks: readonly P[],
  soDocOf: (soItemId: string) => string | undefined,
  mode: 'combined' | 'per-so',
  maxPos: number = MAX_POS_PER_REQUEST,
): P[][] {
  const byPo = new Map<string, P[]>();
  for (const p of picks) {
    const k = mode === 'per-so' ? `${p.supplierId ?? ''}|${soDocOf(p.soItemId) ?? ''}` : p.supplierId ?? '';
    const arr = byPo.get(k);
    if (arr) arr.push(p); else byPo.set(k, [p]);
  }
  const pos = [...byPo.values()];
  const batches: P[][] = [];
  for (let i = 0; i < pos.length; i += maxPos) batches.push(pos.slice(i, i + maxPos).flat());
  return batches;
}
