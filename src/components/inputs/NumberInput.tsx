import { type ReactNode } from 'react';
import { NumericInput, type NumericBaseProps } from './NumericInput';

export interface NumberInputProps extends NumericBaseProps {
  value: number | null;
  onChange: (value: number | null) => void;
  min?: number;
  max?: number;
  decimals?: number;
  allowNegative?: boolean;
  step?: number;
  grouping?: boolean;
  suffix?: ReactNode;
}

export function NumberInput({ value, onChange, min, max, decimals = 0, allowNegative, step, grouping = true, suffix, ...rest }: NumberInputProps) {
  const scale = 10 ** decimals;
  const toScaled = (n: number) => Math.round(n * scale);
  const stepUsed = step ?? (decimals === 0 ? 1 : undefined);
  return (
    <NumericInput
      {...rest}
      scaled={value == null ? null : toScaled(value)}
      onScaled={n => onChange(n == null ? null : n / scale)}
      decimals={decimals}
      allowNegative={allowNegative ?? (min != null && min < 0)}
      minScaled={min == null ? undefined : toScaled(min)}
      maxScaled={max == null ? undefined : toScaled(max)}
      describeBound={n => String(n / scale)}
      fixed={false}
      grouping={grouping}
      stepScaled={stepUsed == null ? undefined : toScaled(stepUsed)}
      inputMode={decimals === 0 ? 'numeric' : 'decimal'}
      trailing={suffix ? <span className="text-meta text-muted-ink">{suffix}</span> : undefined}
    />
  );
}
