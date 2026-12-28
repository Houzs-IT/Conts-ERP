import { cx } from '../lib/design-tokens';
import { rm, rmDeduction } from '../lib/format';

export interface MoneyLine { label: string; sen: number; kind?: 'neg' | 'sub' | 'total' }

export function MoneyLines({ lines, className }: { lines: readonly MoneyLine[]; className?: string }) {
  return (
    <div className={cx('ds-money', className)}>
      {lines.map((l, i) => (
        <div key={`${l.label}-${i}`} className={cx(l.kind === 'neg' && 'is-neg', l.kind === 'sub' && 'is-sub', l.kind === 'total' && 'is-total', !l.kind && !l.sen && 'is-zero')}>
          <span>{l.label}</span>
          <span>{l.kind === 'neg' && l.sen ? rmDeduction(l.sen) : rm(l.kind === 'neg' ? Math.abs(l.sen) : l.sen)}</span>
        </div>
      ))}
    </div>
  );
}
