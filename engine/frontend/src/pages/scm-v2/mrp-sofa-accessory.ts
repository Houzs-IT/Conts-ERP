import type { MrpSku } from '../../vendor/scm/lib/mrp-queries';

export const SOFA_TAB_CATEGORIES: ReadonlySet<string> = new Set(['FABRIC_ACCESSORY']);

export const isSofaAccessory = (category: string | null | undefined): boolean =>
  SOFA_TAB_CATEGORIES.has((category ?? '').trim().toUpperCase());

export function sofaAccessoryRowsPerSo(skus: readonly MrpSku[]): MrpSku[] {
  const out: MrpSku[] = [];
  for (const s of skus) {
    if (!isSofaAccessory(s.category)) continue;
    const bySo = new Map<string, MrpSku['lines']>();
    for (const l of s.lines) {
      const arr = bySo.get(l.soDocNo) ?? [];
      arr.push(l);
      bySo.set(l.soDocNo, arr);
    }
    for (const [soDocNo, lines] of bySo) {
      const sum = (pick: (l: MrpSku['lines'][number]) => number) => lines.reduce((a, l) => a + pick(l), 0);
      const colour = s.variantLabel && s.variantLabel !== s.itemCode ? s.variantLabel : '';
      out.push({
        ...s,
        variantKey: `${soDocNo}::${s.variantKey}`,
        variantLabel: colour ? `${s.itemCode} · ${colour}` : s.itemCode,
        qtyNeeded: sum((l) => l.qty),
        stock: sum((l) => (l.source === 'stock' ? l.qty : 0)),
        poOutstanding: sum((l) => (l.source === 'po' ? l.qty : 0)),
        shortage: sum((l) => (l.source === 'shortage' ? l.shortageQty : 0)),
        lines,
      });
    }
  }
  return out;
}
