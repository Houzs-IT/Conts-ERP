import { StatusWithHold, type HoldFields } from "../../vendor/scm/components/HoldChip";
import { soStatusDisplay } from "../../vendor/scm/lib/so-status";
import { soRowStatus, type SoRowStatusFields } from "./so-list-status";

export const soRowStatusOf = (row: SoRowStatusFields) => soRowStatus(row, soStatusDisplay);

export function SoListStatusCell({ row }: { row: SoRowStatusFields & HoldFields }) {
  const st = soRowStatus(row, soStatusDisplay);
  return (
    <span className="inline-flex items-center gap-1">
      <StatusWithHold tone={st.tone} label={st.label} row={row} />
      {st.storedLabel && (
        <span
          title={`This order's own delivery records say ${st.label}, but its stored status is still ${st.storedLabel} — which is the tab it is counted under. The stored status is only rewritten when a delivery order changes through the app, so an imported or scripted delivery leaves it behind.`}
          className="rounded border border-warning-text/40 bg-warning-bg px-1 text-[10px] font-semibold text-warning-text"
        >
          {st.storedLabel}
        </span>
      )}
    </span>
  );
}
