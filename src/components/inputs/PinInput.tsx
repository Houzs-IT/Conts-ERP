import { useId, useState, type ReactNode } from 'react';
import { cx } from '../../lib/design-tokens';
import { InputShell } from './InputShell';

const FIELD_APP_PIN_LENGTH = 6;
const INVISIBLE_INPUT_OVER_BOXES_WITHOUT_IOS_ZOOM = 'absolute inset-0 w-full h-full m-0 p-0 border-0 opacity-0 text-[16px] cursor-text disabled:cursor-default';

export interface PinInputProps {
  value: string;
  onChange: (digits: string) => void;
  label?: string;
  length?: number;
  autoComplete?: 'current-password' | 'new-password';
  help?: ReactNode;
  error?: string;
  autoFocus?: boolean;
  disabled?: boolean;
  required?: boolean;
}

const keepCaretAtEnd = (input: HTMLInputElement) => {
  if (input.selectionStart !== input.value.length) input.setSelectionRange(input.value.length, input.value.length);
};

export function PinInput({ value, onChange, length = FIELD_APP_PIN_LENGTH, label = 'PIN', autoComplete = 'current-password', help, error, ...rest }: PinInputProps) {
  const id = useId();
  const [isFocused, setIsFocused] = useState(false);
  const nextDigitBoxIndex = Math.min(value.length, length - 1);
  const keepDigitsTrimmedToLength = (typed: string) => typed.replace(/\D/g, '').slice(0, length);

  return (
    <InputShell id={id} label={label} help={help} error={error}>
      <div className="relative min-w-0 grid gap-2" style={{ gridTemplateColumns: `repeat(${length}, minmax(0, 1fr))` }}>
        {Array.from({ length }, (_, boxIndex) => {
          const digit = value[boxIndex];
          const isCaretBox = isFocused && boxIndex === nextDigitBoxIndex;
          return (
            <div key={boxIndex} aria-hidden
              className={cx(
                'h-12 grid place-items-center rounded-control border border-solid bg-card text-title font-semibold tabular-nums text-ink transition-[border-color,box-shadow] duration-[var(--motion-fast)]',
                error ? 'border-danger-line'
                  : isCaretBox ? 'border-[var(--color-border-focus)] [box-shadow:0_0_0_3px_color-mix(in_srgb,var(--color-border-focus)_45%,transparent)]'
                  : digit ? 'border-ink' : 'border-[var(--color-line-input)]',
                rest.disabled && 'opacity-50',
              )}>
              {digit ? <span className="w-2.5 h-2.5 rounded-full bg-ink" />
                : isCaretBox && <span className="w-0.5 h-6 rounded-full bg-ink motion-safe:animate-pulse" />}
            </div>
          );
        })}
        <input
          {...rest}
          id={id}
          type="password"
          inputMode="numeric"
          pattern="[0-9]*"
          autoComplete={autoComplete}
          spellCheck={false}
          value={value}
          aria-invalid={!!error || undefined}
          aria-describedby={error || help ? `${id}-help` : undefined}
          onChange={event => onChange(keepDigitsTrimmedToLength(event.target.value))}
          onFocus={event => { setIsFocused(true); keepCaretAtEnd(event.currentTarget); }}
          onBlur={() => setIsFocused(false)}
          onSelect={event => keepCaretAtEnd(event.currentTarget)}
          className={INVISIBLE_INPUT_OVER_BOXES_WITHOUT_IOS_ZOOM}
        />
      </div>
    </InputShell>
  );
}
