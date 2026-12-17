// Conts only (not part of Houzs's code): the Total box of a purchase order line, the same on New PO and in the PO
// editor. Type the qty and the total and the unit price is worked out (chew, 17 Dec 2026; conts/poLineTotal.ts); type
// the unit price and the total follows, as before.
import { useRef } from "react";
import { MoneyInput } from "../vendor/scm/components/MoneyInput";
import { PO_LINE_CONTROL, PoLineFieldLabel } from "../vendor/scm/components/PoLineCardShell";
import { fmtMoneySen } from "../vendor/shared/format";
import styles from "../pages/scm-v2/SalesOrderDetail.module.css";
import { keptTotalSen, lineAmountSen, roundingOf, type PricedLine } from "./poLineTotal";

/** What a money box holds, in sen, read as the box reads it; null when it holds no amount. */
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
  /** The total typed, for the parent to price the line from (withTotal). */
  onTotal: (totalSen: number) => void;
}) {
  const rounding = roundingOf(line);
  const typed = useRef(false);
  return (
    /* A div, not a label: the note under the box is not part of the box's name. */
    <div className="flex min-w-0 flex-col gap-1 lg:col-span-2">
      {/* The box saves only an amount that differs from the line's. A total typed that is the line's own (a line of
          1 for RM 420.00 that is 25 pieces for RM 420.00) is kept too, so the qty typed next works the price out. */}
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
        /* One line, which may run on under the next box: that space is empty on this row. */
        <span className="whitespace-nowrap text-[length:var(--fs-11)] leading-tight text-ink-muted"
          title={`The unit price is rounded up to the sen, and the discount takes ${fmtMoneySen(rounding, currency)} back, so the line comes to the total typed.`}>
          Rounding {fmtMoneySen(rounding, currency)} in discount
        </span>
      )}
    </div>
  );
}
