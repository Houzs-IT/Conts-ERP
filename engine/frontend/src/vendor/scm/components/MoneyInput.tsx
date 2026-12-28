import { useEffect, useRef, useState, type CSSProperties } from 'react';
import styles from './MoneyInput.module.css';

export const fmtMoneyAtRest = (sen: number | null | undefined): string =>
  sen == null ? '' : (sen / 100).toLocaleString('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const plain = (sen: number | null | undefined): string =>
  sen == null ? '' : (sen / 100).toFixed(2);

export const MoneyInput = ({
  valueSen,
  onCommit,
  currency = 'RM',
  allowBlank = false,
  placeholder = '—',
  className,
  title,
  bare = false,
  inputClassName,
  style,
  align = 'right',
  selectOnFocus = true,
  disabled = false,
  'aria-label': ariaLabel,
  onKeyDown,
}: {
  valueSen: number | null;
  onCommit: (sen: number | null) => void;
  currency?: string;
  allowBlank?: boolean;
  placeholder?: string;
  className?: string;
  title?: string;
  bare?: boolean;
  inputClassName?: string;
  style?: CSSProperties;
  align?: 'left' | 'right';
  selectOnFocus?: boolean;
  disabled?: boolean;
  'aria-label'?: string;
  onKeyDown?: (e: React.KeyboardEvent<HTMLInputElement>) => void;
}) => {
  const [draft, setDraft] = useState(() => fmtMoneyAtRest(valueSen));
  const focused = useRef(false);

  useEffect(() => {
    if (!focused.current) setDraft(fmtMoneyAtRest(valueSen));
  }, [valueSen]);

  const commit = () => {
    const t = draft.trim().replace(/,/g, '');
    if (t === '' || t === '.') {
      if (allowBlank) { if (valueSen != null) onCommit(null); }
      else setDraft(fmtMoneyAtRest(valueSen));
      return;
    }
    const next = Math.round(Number(t) * 100);
    if (!Number.isFinite(next) || next < 0) { setDraft(fmtMoneyAtRest(valueSen)); return; }
    if (next !== valueSen) onCommit(next);
    setDraft(fmtMoneyAtRest(next));
  };

  const inputEl = (
    <input
      type="text"
      inputMode="decimal"
      className={bare ? (inputClassName ?? styles.input) : styles.input}
      style={bare ? { textAlign: align, ...style } : style}
      value={draft}
      placeholder={placeholder}
      disabled={disabled}
      aria-label={ariaLabel}
      title={title ?? 'Click to edit · Enter to save · Esc to cancel'}
      onFocus={(e) => {
        focused.current = true;
        setDraft(plain(valueSen));
        if (selectOnFocus) {
          const el = e.currentTarget;
          window.setTimeout(() => { el.select(); }, 0);
        }
      }}
      onChange={(e) => {
        const v = e.target.value.replace(/,/g, '');
        if (v === '' || /^\d*\.?\d{0,2}$/.test(v)) setDraft(v);
      }}
      onBlur={() => { focused.current = false; commit(); }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') { e.preventDefault(); (e.target as HTMLInputElement).blur(); }
        if (e.key === 'Escape') { setDraft(plain(valueSen)); (e.target as HTMLInputElement).blur(); }
        onKeyDown?.(e);
      }}
    />
  );

  if (bare) return inputEl;

  return (
    <span className={`${styles.wrap} ${className ?? ''}`}>
      {currency && <span className={styles.currency}>{currency}</span>}
      {inputEl}
    </span>
  );
};
