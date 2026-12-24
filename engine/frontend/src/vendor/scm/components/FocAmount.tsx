import type { ReactNode } from 'react';
import { Badge } from '../../../components/Badge';
import { isFocLine, type FocLineInput } from '../lib/foc-line';

export type FocAmountProps = {
  line: FocLineInput;
  amount: ReactNode;
  sub?: ReactNode;
};

export function FocAmount({ line, amount, sub }: FocAmountProps) {
  if (isFocLine(line)) {
    return (
      <Badge tone="warning" size="xs">
        FOC
      </Badge>
    );
  }
  if (sub) {
    return (
      <span className="inline-flex flex-col items-end">
        <span className="font-money text-[13px] font-semibold text-ink">{amount}</span>
        {sub}
      </span>
    );
  }
  return <span className="font-money text-[13px] font-semibold text-ink">{amount}</span>;
}
