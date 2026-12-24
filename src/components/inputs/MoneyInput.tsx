import { rm } from '../../lib/format';
import { NumericInput, type NumericBaseProps } from './NumericInput';

export interface MoneyInputProps extends NumericBaseProps {
  valueSen: number | null;
  onChangeSen: (sen: number | null) => void;
  minSen?: number;
  maxSen?: number;
  allowNegative?: boolean;
  prefix?: boolean;
}

export function MoneyInput({ valueSen, onChangeSen, minSen, maxSen, allowNegative = false, prefix = false, placeholder, ...rest }: MoneyInputProps) {
  return (
    <NumericInput
      {...rest}
      placeholder={placeholder ?? '0.00'}
      scaled={valueSen}
      onScaled={onChangeSen}
      decimals={2}
      allowNegative={allowNegative}
      minScaled={minSen ?? (allowNegative ? undefined : 0)}
      maxScaled={maxSen}
      describeBound={rm}
      fixed
      grouping
      inputMode="decimal"
      leading={prefix ? <span className="text-meta text-muted-ink">RM</span> : undefined}
    />
  );
}
