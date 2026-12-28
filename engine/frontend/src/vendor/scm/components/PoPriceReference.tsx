import { comparePiLinePrice } from '../lib/pi-po-price-rule';

export function PoPriceReference({ poUnitPriceSen, piUnitPriceSen, fmt, align = 'left' }: {
  poUnitPriceSen: number | null | undefined;
  piUnitPriceSen: number;
  fmt: (sen: number) => string;
  align?: 'left' | 'right';
}) {
  const box = { display: 'inline-flex', flexDirection: 'column' as const, alignItems: align === 'right' ? 'flex-end' : 'flex-start', gap: 1 };
  const muted = { fontSize: 11.5, color: 'var(--fg-muted, #767b6e)' };
  if (poUnitPriceSen == null) {
    return <span style={muted} title="This line has no purchase order behind it">no PO link</span>;
  }
  if (poUnitPriceSen === 0) {
    return <span style={muted} title="The purchase order did not name a price for this line">PO had no price</span>;
  }
  const cmp = comparePiLinePrice(piUnitPriceSen, poUnitPriceSen);
  return (
    <span style={box}>
      <span style={{ ...muted, fontVariantNumeric: 'tabular-nums' }}>PO {fmt(poUnitPriceSen)}</span>
      {cmp.differs && cmp.diffSen != null && (
        <span
          style={{ fontSize: 11, fontWeight: 600, color: '#a16a2e', fontVariantNumeric: 'tabular-nums' }}
          title="The invoice price is different from the purchase order's price. For reference only."
        >
          {cmp.diffSen > 0 ? '+' : '−'}{fmt(Math.abs(cmp.diffSen))} vs PO
        </span>
      )}
    </span>
  );
}
