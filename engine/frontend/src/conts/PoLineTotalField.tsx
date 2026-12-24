import { useRef } from "react";
import { MoneyInput } from "../vendor/scm/components/MoneyInput";
import { PO_LINE_CONTROL, PoLineFieldLabel } from "../vendor/scm/components/PoLineCardShell";
import { fmtMoneySen } from "../vendor/shared/format";
import styles from "../pages/scm-v2/SalesOrderDetail.module.css";
import { keptTotalSen, lineAmountSen, roundingOf, type PricedLine } from "./poLineTotal";

const senOf = (text: string): number | null => {
  const t = text.trim().replace(/,/g, "");
  const sen = t === "" || t === "." ? NaN : Math.round(Number(t) * 100);
  return Number.isFinite(sen) && sen >= 0 ? sen : null;
};

export function PoLineTotalField({ lineNumber, line, currency, disabled, onTotal }: {
  lineNumber: number;
  line: PricedLine;
  currency: string;
  disabled?: boolean;
  onTotal: (totalSen: number) => void;
}) {
  const rounding = roundingOf(line);
  const typed = useRef(false);
  return (
    <div className="flex min-w-0 flex-col gap-1 lg:col-span-2">
      <label className="flex min-w-0 flex-col gap-1"
        onFocus={() => { typed.current = false; }}
        onInput={() => { typed.current = true; }}
        onBlur={(e) => {
          if (!typed.current) return;
          typed.current = false;
          const sen = e.target instanceof HTMLInputElement ? senOf(e.target.value) : null;
          if (sen != null && sen === lineAmountSen(line) && keptTotalSen(line) !== sen) onTotal(sen);
        }}>
        <PoLineFieldLabel>{`Total (${currency})`}</PoLineFieldLabel>
        <MoneyInput
          bare
          aria-label={`Total of line ${lineNumber}`}
          title="Type the line's total: the unit price is worked out from the qty"
          valueSen={lineAmountSen(line)}
          disabled={disabled}
          onCommit={(sen) => onTotal(sen ?? 0)}
          inputClassName={`${styles.fieldInput} ${PO_LINE_CONTROL} tabular-nums`}
          selectOnFocus
        />
      </label>
      {rounding > 0 && (
        <span className="whitespace-nowrap text-[length:var(--fs-11)] leading-tight text-ink-muted"
          title={`The unit price is rounded up to the sen, and the discount takes ${fmtMoneySen(rounding, currency)} back, so the line comes to the total typed.`}>
          Rounding {fmtMoneySen(rounding, currency)} in discount
        </span>
      )}
    </div>
  );
}
