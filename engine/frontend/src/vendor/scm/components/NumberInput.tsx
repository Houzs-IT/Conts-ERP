// ----------------------------------------------------------------------------
// NumberInput — a controlled numeric <input> that keeps its DISPLAYED text apart
// from the numeric value.
//
// The bug it removes (owner 2026-09-18, 全套系统): a plain
// `<input type="number" value={someNumber}>` re-derives its text from the parsed
// number, so React skips the DOM write whenever the parse is unchanged. Typing
// "0" in front of "100" leaves "0100" on screen (parse 100 === state 100), and a
// lone "-" parses to NaN and is wiped before a digit can follow. Binding the box
// to its own raw draft, parsed into the numeric value, fixes both.
//
// This is the non-money twin of MoneyInput (money keeps using MoneyInput, which
// already does the same thing with RM formatting). Use it for quantities,
// counts, digits, sort orders, rates, percentages — anything a user TYPES.
//
// `sign` is REQUIRED so each call site declares whether a minus may be typed:
// only Stock Adjustment qty is 'signed' (negative = decrease); every other field
// is 'unsigned' (positive-only). `decimal` is REQUIRED so each site declares
// whether a decimal point is allowed (rates/prices) or the field is an integer.
// ----------------------------------------------------------------------------

import { useEffect, useId, useRef, useState, type CSSProperties, type KeyboardEvent, type MouseEvent } from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';
import styles from './NumberInput.module.css';

export type NumberSign = 'signed' | 'unsigned';

/** Keep only the characters the field allows: digits, an optional single leading
 *  minus (signed only), and an optional single dot (decimal only). */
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

/** "" and an in-progress "-", "." or "-." are not yet a number → null. */
export const parseNumericText = (text: string): number | null => {
  if (text === '' || text === '-' || text === '.' || text === '-.') return null;
  const n = Number(text);
  return Number.isFinite(n) ? n : null;
};

export const hasFraction = (text: string): boolean => /\.\d*[1-9]/.test(text);

const fmt = (value: number | null): string => (value == null ? '' : String(value));

export type NumberInputProps = {
  /** The numeric source of truth (null = empty box). */
  value: number | null;
  /** Parsed number, or null while the box is empty / mid-type ("-", "."). */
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
  // For a cell/list editor that must not let a click bubble to the row.
  onClick?: (e: MouseEvent<HTMLInputElement>) => void;
  /** Opt-in up/down stepper (buttons + ArrowUp/ArrowDown) for small counts like
   *  a line qty, where clicking is quicker than typing (DEV-62). */
  step?: number;
  /** Lowest value the stepper goes down to. */
  min?: number;
  unit?: string;
  /** A whole-number field was given a decimal point; the box keeps the whole part. */
  onDecimalRefused?: () => void;
};

export const NumberInput = ({
  value, onValueChange, sign, decimal,
  className, style, placeholder, disabled, title, 'aria-label': ariaLabel, onKeyDown, onBlur, onClick, step, min, unit, onDecimalRefused,
}: NumberInputProps) => {
  const [draft, setDraft] = useState(() => fmt(value));
  const focused = useRef(false);
  const unitId = useId();
  const wholeOnlyId = useId();
  const [wasDecimalTyped, setWasDecimalTyped] = useState(false);
  const hasUnit = unit !== undefined;
  const shouldShowWholeOnly = wasDecimalTyped && !decimal && !onDecimalRefused;
  const describedBy = [unit ? unitId : '', shouldShowWholeOnly ? wholeOnlyId : ''].filter(Boolean).join(' ') || undefined;
  const fieldStyle = shouldShowWholeOnly ? { ...style, borderColor: 'var(--c-festive-b)' } : style;

  // Sets the draft too: while focused the value -> draft sync is paused.
  const stepBy = (dir: 1 | -1) => {
    if (!step) return;
    let next = (value ?? 0) + dir * step;
    if (min != null && next < min) next = min;
    setDraft(fmt(next));
    setWasDecimalTyped(false);
    onValueChange(next);
  };

  // Re-sync from the value ONLY when the box is not being edited — so a typed
  // leading zero survives while focused, and an external change (e.g. a lot pick
  // capping a decrease) still updates the box when it is not.
  useEffect(() => {
    if (focused.current) return;
    setDraft(fmt(value));
    setWasDecimalTyped(false);
  }, [value]);

  const input = (
    <input
      type="text"
      inputMode={decimal ? 'decimal' : 'numeric'}
      className={hasUnit ? styles.unitField : className}
      style={hasUnit ? undefined : fieldStyle}
      aria-describedby={describedBy}
      aria-invalid={shouldShowWholeOnly || undefined}
      value={draft}
      placeholder={placeholder}
      disabled={disabled}
      title={title}
      aria-label={ariaLabel}
      onFocus={() => { focused.current = true; }}
      onChange={(e) => {
        const typedText = cleanNumericText(e.target.value, sign, true);
        const isDecimalTyped = !decimal && hasFraction(typedText);
        if (isDecimalTyped && !wasDecimalTyped) onDecimalRefused?.();
        setWasDecimalTyped(isDecimalTyped);
        setDraft(typedText);
        onValueChange(parseNumericText(decimal ? typedText : cleanNumericText(typedText, sign, false)));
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

  const wholeOnlyNote = shouldShowWholeOnly && (
    <span id={wholeOnlyId} role="alert" className={styles.wholeOnly}>
      Whole numbers only.{value != null && ` Using ${value}.`}
    </span>
  );

  if (hasUnit) {
    return (
      <>
      <label className={className ? `${styles.unitBox} ${className}` : styles.unitBox} style={fieldStyle} data-unit-box="">
        {input}
        <span id={unitId} className={styles.unitText} title={unit}>{unit}</span>
      </label>
      {wholeOnlyNote}
      </>
    );
  }
  if (!step) return <>{input}{wholeOnlyNote}</>;
  return (
    <>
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
    {wholeOnlyNote}
    </>
  );
};
