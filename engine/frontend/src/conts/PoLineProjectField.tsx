// Conts only (not part of Houzs's code): the Project box of a purchase order line (chew, 16 Dec 2026: "per item line
// 可能多个project呢？"), the same on New PO and in the PO editor. Left empty, the line is for the PO's project.
import { PO_LINE_CONTROL, PoLineFieldLabel } from "../vendor/scm/components/PoLineCardShell";
import styles from "../pages/scm-v2/SalesOrderDetail.module.css";
import { ProjectPicker } from "./Pickers";

export function PoLineProjectField({ lineNumber, value, orderProject, poProject, disabled, onChange }: {
  lineNumber: number;
  /** The project chosen on the line; null follows the PO. */
  value: number | null;
  /** The project of the order the line was raised from, which it keeps; null when the line chooses its own. */
  orderProject: string | null;
  /** The PO's project, on a page that does not show it above the lines. */
  poProject?: string | null;
  disabled?: boolean;
  onChange: (projectId: number | null) => void;
}) {
  const control = `${styles.fieldInput} ${PO_LINE_CONTROL}`;
  const name = `Project of line ${lineNumber}`;
  return (
    /* Not a label like the boxes beside it: one around the picker would send every click in its list back to the field. */
    <div className="col-span-2 flex min-w-0 flex-col gap-1 lg:col-span-5">
      <PoLineFieldLabel>Project</PoLineFieldLabel>
      {orderProject
        ? <input type="text" readOnly aria-label={name} title={orderProject} value={orderProject} className={control} />
        : <ProjectPicker list="purchaseOrders" ariaLabel={name} value={value} onChange={onChange} disabled={disabled} inputClass={control}
            placeholder={poProject ? `Same as the PO: ${poProject}` : "Same as the PO"} />}
    </div>
  );
}
