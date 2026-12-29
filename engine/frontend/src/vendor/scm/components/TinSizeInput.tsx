import type { ComponentPropsWithoutRef } from 'react';
import { cleanNumericText } from './NumberInput';

type TinSizeInputProps = Omit<ComponentPropsWithoutRef<'input'>, 'value' | 'onChange' | 'type' | 'inputMode'> & {
  litres: string;
  onLitresChange: (litres: string) => void;
};

export function TinSizeInput({ litres, onLitresChange, className = '', ...inputProps }: TinSizeInputProps) {
  return (
    <span className="relative block w-full">
      <input
        maxLength={6}
        placeholder="5"
        {...inputProps}
        type="text"
        inputMode="decimal"
        className={`w-full ${className} !pr-8`}
        value={litres}
        onChange={(event) => onLitresChange(cleanNumericText(event.target.value.replace(',', '.'), 'unsigned', true))}
      />
      <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-[13px] font-semibold text-ink-secondary">L</span>
    </span>
  );
}
