import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type MouseEvent } from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';
import styles from './NumberInput.module.css';

export type NumberSign = 'signed' | 'unsigned';

export const cleanNumericText = (raw: string, sign: NumberSign, decimal: boolean): string => {
  /* A whole-number field stops at the dot: dropping only the dot read "2.5" as 25, ten times the qty (CONTS-0149). */
  let s = (decimal ? raw : raw.split('.')[0]).replace(decimal ? /[^\d.-]/g : /[^\d-]/g, '');
  if (sign === 'signed') {
    const neg = s.startsWith('-');
    s = s.replace(/-/g, '');
    if (neg) s = `-${s}`;
  } else {
    s = s.replace(/-/g, '');
  }
  if (decimal) {
    const dot = s.indexOf('.');
    if (dot !== -1) s = `${s.slice(0, dot + 1)}${s.slice(dot + 1).replace(/\./g, '')}`;
  }
  return s;
};

export const parseNumericText = (text: string): number | null => {
  if (text === '' || text === '-' || text === '.' || text === '-.') return null;
  const n = Number(text);
  return Number.isFinite(n) ? n : null;
};

const fmt = (value: number | null): string => (value == null ? '' : String(value));

export type NumberInputProps = {
  value: number | null;
  onValueChange: (value: number | null) => void;
  sign: NumberSign;
  decimal: boolean;
  className?: string;
  style?: CSSProperties;
  placeholder?: string;
  disabled?: boolean;
  title?: string;
  'aria-label'?: string;
  onKeyDown?: (e: KeyboardEvent<HTMLInputElement>) => void;
  onBlur?: () => void;
  onClick?: (e: MouseEvent<HTMLInputElement>) => void;
  step?: number;
  min?: number;
  /** A whole-number field was given a decimal point; the box keeps the whole part. */
  onDecimalRefused?: () => void;
};

export const NumberInput = ({
  value, onValueChange, sign, decimal,
  className, style, placeholder, disabled, title, 'aria-label': ariaLabel, onKeyDown, onBlur, onClick, step, min, onDecimalRefused,
}: NumberInputProps) => {
  const [draft, setDraft] = useState(() => fmt(value));
  const focused = useRef(false);

  const stepBy = (dir: 1 | -1) => {
    if (!step) return;
    let next = (value ?? 0) + dir * step;
    if (min != null && next < min) next = min;
    setDraft(fmt(next));
    onValueChange(next);
  };

  useEffect(() => {
    if (!focused.current) setDraft(fmt(value));
  }, [value]);

  const input = (
    <input
      type="text"
      inputMode={decimal ? 'decimal' : 'numeric'}
      className={className}
      style={style}
      value={draft}
      placeholder={placeholder}
      disabled={disabled}
      title={title}
      aria-label={ariaLabel}
      onFocus={() => { focused.current = true; }}
      onChange={(e) => {
        if (!decimal && e.target.value.includes('.')) onDecimalRefused?.();
        const text = cleanNumericText(e.target.value, sign, decimal);
        setDraft(text);
        onValueChange(parseNumericText(text));
      }}
      onBlur={() => { focused.current = false; setDraft(fmt(value)); onBlur?.(); }}
      onKeyDown={(e) => {
        if (step && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
          e.preventDefault();
          stepBy(e.key === 'ArrowUp' ? 1 : -1);
        }
        onKeyDown?.(e);
      }}
      onClick={onClick}
    />
  );

  if (!step) return input;
  return (
    <span className={styles.stepWrap}>
      {input}
      <span className={styles.stepBtns}>
        <button type="button" tabIndex={-1} aria-label="Increase" disabled={disabled}
          onMouseDown={(e) => e.preventDefault()} onClick={() => stepBy(1)}>
          <ChevronUp size={10} />
        </button>
        <button type="button" tabIndex={-1} aria-label="Decrease"
          disabled={disabled || (min != null && (value ?? 0) <= min)}
          onMouseDown={(e) => e.preventDefault()} onClick={() => stepBy(-1)}>
          <ChevronDown size={10} />
        </button>
      </span>
    </span>
  );
};
