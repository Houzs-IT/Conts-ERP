import { useState, useRef, useEffect, type CSSProperties } from 'react';
import { DateField } from './DateField';

export type DateTimeFieldProps = {
  value: string;
  onChange: (value: string) => void;
  className?: string;
  style?: CSSProperties;
  disabled?: boolean;
  fullWidth?: boolean;
  title?: string;
  'aria-label'?: string;
};

export function splitDateTimeLocal(value: string | null | undefined): { date: string; time: string } {
  const m = /^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}:\d{2}))?/.exec(String(value ?? ''));
  return { date: m?.[1] ?? '', time: m?.[2] ?? '' };
}

export function joinDateTimeLocal(date: string, time: string): string {
  return date && time ? `${date}T${time}` : '';
}

export function DateTimeField({
  value,
  onChange,
  className,
  style,
  disabled = false,
  fullWidth = false,
  title,
  'aria-label': ariaLabel,
}: DateTimeFieldProps) {
  const [parts, setParts] = useState(() => splitDateTimeLocal(value));
  const lastEmitted = useRef(value);

  useEffect(() => {
    if (value === lastEmitted.current) return;
    lastEmitted.current = value;
    setParts(splitDateTimeLocal(value));
  }, [value]);

  const incomplete = !!parts.date !== !!parts.time;
  const flagDate = incomplete && !parts.date;
  const flagTime = incomplete && !parts.time;
  const INCOMPLETE_HINT = 'Date and time are both needed — nothing is saved until both are filled in.';

  const push = (next: { date: string; time: string }) => {
    setParts(next);
    const joined = joinDateTimeLocal(next.date, next.time);
    lastEmitted.current = joined;
    onChange(joined);
  };

  return (
    <span
      style={{
        display: fullWidth ? 'flex' : 'inline-flex',
        alignItems: 'center',
        gap: 6,
        width: fullWidth ? '100%' : undefined,
      }}
    >
      <DateField
        fullWidth
        value={parts.date}
        onChange={(iso) => push({ date: iso, time: parts.time })}
        disabled={disabled}
        className={className}
        style={{ ...style, flex: '1 1 auto', minWidth: 0, width: 'auto' }}
        title={flagDate ? INCOMPLETE_HINT : title}
        invalid={flagDate}
        aria-label={ariaLabel ? `${ariaLabel} date` : undefined}
      />
      <input
        type="time"
        value={parts.time}
        disabled={disabled}
        className={className}
        style={
          flagTime
            ? { ...style, flex: '0 0 auto', width: 'auto', borderColor: 'var(--c-festive-b, #B8331F)' }
            : { ...style, flex: '0 0 auto', width: 'auto' }
        }
        title={flagTime ? INCOMPLETE_HINT : title}
        aria-invalid={flagTime || undefined}
        aria-label={ariaLabel ? `${ariaLabel} time` : undefined}
        onChange={(e) => push({ date: parts.date, time: e.target.value })}
      />
    </span>
  );
}
