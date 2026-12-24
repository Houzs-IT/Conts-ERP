import { useEffect, useRef, useState, type CSSProperties } from 'react';

import { fmtMoneySen } from '../../../vendor/shared/format';
const amountAtRest = (sen: number | null | undefined): string =>
  sen == null || sen === 0 ? '' : (sen / 100).toFixed(2);

export const pctAtRest = (pct: number): string => {
  if (!Number.isFinite(pct) || pct <= 0) return '';
  return Number.isInteger(pct) ? String(pct) : pct.toFixed(2).replace(/\.?0+$/, '');
};

export type DiscountEntry =
  | { kind: 'blank' }
  | { kind: 'amount'; sen: number }
  | { kind: 'percent'; pct: number; sen: number }
  | { kind: 'invalid' };

/**
 * What did the operator mean by what they typed?
 *
 * PURE, exported and tested directly: the decision "amount or percentage" is
 * the whole feature, and a decision that can only be reached through a rendered
 * input is a decision nobody can enumerate the cases of.
 *
 * `baseSen` is qty x unit price — the amount a percentage is taken FROM. A
 * percentage with no base cannot be resolved, so it comes back `invalid`
 * rather than silently committing 0.
 */
export const readDiscountEntry = (raw: string, baseSen: number): DiscountEntry => {
  const t = raw.trim().replace(/,/g, '');
  if (t === '') return { kind: 'blank' };
  const pctMatch = /^(\d+(?:\.\d+)?)\s*%$/.exec(t);
  if (pctMatch) {
    if (!(baseSen > 0)) return { kind: 'invalid' };
    // Clamp to 100: a discount cannot exceed the line. Mirrors the
    // workshop-repair rule (mig 0241 CHECK 0..100) so both surfaces agree.
    const pct = Math.min(100, Number(pctMatch[1]));
    return { kind: 'percent', pct, sen: Math.round((baseSen * pct) / 100) };
  }
  const amtMatch = /^(?:rm|myr|\$)?\s*(\d+(?:\.\d{1,2})?)$/i.exec(t);
  if (!amtMatch) return { kind: 'invalid' };
  return { kind: 'amount', sen: Math.round(Number(amtMatch[1]) * 100) };
};

export const DiscountInput = ({
  valueSen,
  onCommit,
  baseSen,
  bare = false,
  inputClassName,
  selectOnFocus = true,
  disabled = false,
  currency = 'RM',
  className,
  style,
  align = 'right',
}: {
  valueSen: number | null;
  onCommit: (sen: number | null) => void;
  baseSen: number;
  bare?: boolean;
  inputClassName?: string;
  selectOnFocus?: boolean;
  disabled?: boolean;
  currency?: string;
  className?: string;
  style?: CSSProperties;
  align?: 'left' | 'right';
}) => {
  const [draft, setDraft] = useState(amountAtRest(valueSen));
  const focused = useRef(false);
  const [showHint, setShowHint] = useState(false);

  useEffect(() => {
    if (!focused.current) setDraft(amountAtRest(valueSen));
  }, [valueSen]);

  const live = readDiscountEntry(draft, baseSen);
  const hint = (() => {
    if (baseSen <= 0) return 'Set a unit price first';
    if (live.kind === 'percent') return `= ${fmtMoneySen(live.sen, currency)}`;
    if (live.kind === 'amount' && live.sen > 0) {
      const pct = Math.round((live.sen / baseSen) * 10000) / 100;
      return `= ${pctAtRest(Math.min(100, pct)) || '0'}% of ${fmtMoneySen(baseSen, currency)}`;
    }
    if (live.kind === 'invalid') return 'Type an amount (1000) or a percentage (25%)';
    return `${fmtMoneySen(baseSen, currency)} before discount`;
  })();

  const commit = () => {
    const entry = readDiscountEntry(draft, baseSen);
    if (entry.kind === 'invalid') { setDraft(amountAtRest(valueSen)); return; }
    if (entry.kind === 'blank') {
      if (valueSen !== 0 && valueSen != null) onCommit(0);
      setDraft('');
      return;
    }
    if (entry.sen !== valueSen) onCommit(entry.sen);
    setDraft(amountAtRest(entry.sen));
  };

  return (
    <span
      className={className}
      style={{ display: 'block', position: 'relative', width: '100%' }}
    >
      <input
        type="text"
        inputMode="decimal"
        className={bare ? (inputClassName ?? '') : undefined}
        style={bare ? { textAlign: align, ...style } : style}
        value={draft}
        placeholder="0.00 or 25%"
        disabled={disabled}
        aria-label="Discount — type an amount or a percentage"
        title={`${hint} · Enter to save · Esc to cancel`}
        onFocus={(e) => {
          focused.current = true;
          setShowHint(true);
          if (selectOnFocus) {
            const el = e.currentTarget;
            window.setTimeout(() => { el.select(); }, 0);
          }
        }}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => { focused.current = false; setShowHint(false); commit(); }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') { e.preventDefault(); (e.target as HTMLInputElement).blur(); }
          if (e.key === 'Escape') {
            setDraft(amountAtRest(valueSen));
            (e.target as HTMLInputElement).blur();
          }
        }}
      />
      <span
        aria-live="polite"
        style={{
          position: 'absolute',
          top: '100%',
          left: 0,
          right: 0,
          marginTop: 1,
          zIndex: 2,
          pointerEvents: 'none',
          opacity: showHint && !disabled ? 1 : 0,
          transition: 'opacity 80ms linear',
          fontSize: 10.5,
          lineHeight: 1.3,
          whiteSpace: 'nowrap',
          overflow: 'hidden',
          textOverflow: 'ellipsis',
          color: live.kind === 'invalid' ? 'var(--c-danger, #b3321f)' : 'var(--c-muted, #6b7580)',
          background: 'var(--c-surface, #fff)',
          textAlign: align,
        }}
      >
        {disabled ? '' : hint}
      </span>
    </span>
  );
};
