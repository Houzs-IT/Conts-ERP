import { useState, useRef, useId, useEffect, type CSSProperties } from 'react';
import { Calendar } from 'lucide-react';
import styles from './DateField.module.css';

export type DateFieldProps = {
  value: string;
  onChange: (iso: string) => void;
  className?: string;
  id?: string;
  name?: string;
  min?: string;
  max?: string;
  disabled?: boolean;
  fullWidth?: boolean;
  placeholder?: string;
  title?: string;
  'aria-label'?: string;
  invalid?: boolean;
  highlight?: boolean;
  style?: CSSProperties;
  onBlur?: () => void;
  onInvalid?: (text: string) => void;
  required?: boolean;
};

export function maskDmy(digits: string): string {
  const d = digits.slice(0, 8);
  if (d.length <= 2) return d;
  if (d.length <= 4) return `${d.slice(0, 2)}/${d.slice(2)}`;
  return `${d.slice(0, 2)}/${d.slice(2, 4)}/${d.slice(4)}`;
}

export function separatorsAreMaskOwn(raw: string): boolean {
  for (let i = 0; i < raw.length; i++) {
    if (raw[i] === '/' && i !== 2 && i !== 5) return false;
  }
  return true;
}

export function isCoarsePointer(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  try {
    return window.matchMedia('(pointer: coarse)').matches;
  } catch {
    return false;
  }
}

function useCoarsePointer(): boolean {
  const [coarse, setCoarse] = useState(isCoarsePointer);
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    let mql: MediaQueryList;
    try {
      mql = window.matchMedia('(pointer: coarse)');
    } catch {
      return;
    }
    const onChange = () => setCoarse(isCoarsePointer());
    onChange();
    if (typeof mql.addEventListener !== 'function') return;
    mql.addEventListener('change', onChange);
    return () => mql.removeEventListener('change', onChange);
  }, []);
  return coarse;
}

export function isoToDmy(iso: string | null | undefined): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso ?? ''));
  return m ? `${m[3]}/${m[2]}/${m[1]}` : '';
}

export function parseDmy(text: string): string | null {
  const t = text.trim();
  const compact = /^(\d{2})(\d{2})(\d{4})$/.exec(t);
  const dayFirst = compact ?? /^(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{4})$/.exec(t);
  const yearFirst = dayFirst ? null : /^(\d{4})[/\-.](\d{1,2})[/\-.](\d{1,2})$/.exec(t);
  const m = yearFirst ?? (dayFirst && [dayFirst[0], dayFirst[3], dayFirst[2], dayFirst[1]]);
  if (!m) return null;
  const yyyy = Number(m[1]);
  const mm = Number(m[2]);
  const dd = Number(m[3]);
  if (mm < 1 || mm > 12 || dd < 1 || dd > 31) return null;
  const dt = new Date(Date.UTC(yyyy, mm - 1, dd));
  if (dt.getUTCFullYear() !== yyyy || dt.getUTCMonth() !== mm - 1 || dt.getUTCDate() !== dd) return null;
  return `${yyyy}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`;
}

export function DateField({
  value,
  onChange,
  className,
  id,
  name,
  min,
  max,
  disabled = false,
  fullWidth = false,
  placeholder = 'dd/mm/yyyy',
  title,
  'aria-label': ariaLabel,
  invalid = false,
  highlight = false,
  style,
  onBlur,
  onInvalid,
  required = false,
}: DateFieldProps) {
  const onBlurRef = useRef(onBlur);
  onBlurRef.current = onBlur;
  const [editing, setEditing] = useState<string | null>(null);
  const [draftInvalid, setDraftInvalid] = useState(false);
  const focusValueRef = useRef(value);
  const nativeRef = useRef<HTMLInputElement>(null);
  const fallbackId = useId();
  const inputId = id ?? fallbackId;
  const coarse = useCoarsePointer();

  const display = editing ?? isoToDmy(value);
  const showInvalid = invalid || draftInvalid;
  const errorId = `${inputId}-date-error`;

  const openPicker = () => {
    const el = nativeRef.current;
    if (!el || disabled) return;
    if (typeof el.showPicker === 'function') {
      try { el.showPicker(); return; } catch { /* not allowed in this context */ }
    }
    el.focus();
    el.click();
  };

  return (
    <span
      className={`${styles.wrap} ${fullWidth ? styles.fullWidth : ''} ${disabled ? styles.disabled : ''} ${className ?? ''}`}
      style={
        showInvalid
          ? { ...style, borderColor: 'var(--c-festive-b, #B8331F)' }
          : highlight
            ? { ...style, borderColor: 'var(--c-orange)', background: 'var(--c-cream)' }
            : style
      }
    >
      <input
        id={inputId}
        name={name}
        className={styles.textInput}
        type="text"
        inputMode="numeric"
        autoComplete="off"
        placeholder={placeholder}
        title={title}
        aria-label={ariaLabel}
        aria-invalid={showInvalid || undefined}
        aria-describedby={draftInvalid ? errorId : undefined}
        disabled={disabled}
        required={required}
        value={display}
        onFocus={(e) => { focusValueRef.current = value; setEditing(isoToDmy(value)); setDraftInvalid(false); e.currentTarget.select(); }}
        onChange={(e) => {
          const raw = e.target.value;
          const digits = raw.replace(/\D/g, '');
          const maskable = /^[\d/]*$/.test(raw) && digits.length <= 8 && separatorsAreMaskOwn(raw);
          const t = maskable ? maskDmy(digits) : raw;
          setEditing(t);
          setDraftInvalid(false);
          const trimmed = t.trim();
          if (trimmed === '') { onChange(''); return; }
          const iso = parseDmy(trimmed);
          if (iso) onChange(iso);
        }}
        onBlur={() => {
          const text = (editing ?? '').trim();
          if (text !== '' && parseDmy(text) === null) {
            if (value !== focusValueRef.current) onChange(focusValueRef.current);
            if (onInvalid) {
              setEditing(null);
              onInvalid(text);
            } else {
              setDraftInvalid(true);
            }
            return;
          }
          setEditing(null);
          setDraftInvalid(false);
          onBlur?.();
        }}
      />
      {draftInvalid && (
        <span id={errorId} className={styles.draftError} role="alert">
          Not a date — use dd/mm/yyyy
        </span>
      )}
      <button
        type="button"
        className={styles.iconBtn}
        onClick={openPicker}
        disabled={disabled}
        tabIndex={-1}
        aria-label="Open calendar"
        title="Open calendar"
      >
        <Calendar size={14} strokeWidth={1.75} aria-hidden />
      </button>
      <input
        ref={nativeRef}
        className={coarse ? styles.nativeIconTarget : styles.nativeHidden}
        data-touch-target={coarse ? 'true' : undefined}
        type="date"
        tabIndex={-1}
        {...(coarse
          ? { 'aria-label': 'Choose date' }
          : { 'aria-hidden': true })}
        disabled={disabled}
        value={value || ''}
        min={min}
        max={max}
        onChange={(e) => {
          onChange(e.target.value);
          setTimeout(() => onBlurRef.current?.(), 0);
        }}
      />
    </span>
  );
}
