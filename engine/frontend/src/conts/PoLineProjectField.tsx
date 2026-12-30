// Conts only (not part of Houzs's code): the Project box of a purchase or production order line (chew, 16 Dec 2026: "per item line
// 可能多个project呢？"), the same on New PO and in the PO editor. Left empty, the line is for the PO's project.
import { PO_LINE_CONTROL, PoLineFieldLabel } from "../vendor/scm/components/PoLineCardShell";
import styles from "../pages/scm/SalesOrderDetail.module.css";
import { ProjectPicker } from "./Pickers";
import type { ProjectList } from "./projectLimitQueries";

export function PoLineProjectField({ lineNumber, value, orderProject, orderHint, poProject, list = "purchaseOrders", emptyText, disabled, onChange }: {
  lineNumber: number;
  /** The project chosen on the line; null follows the PO. */
  value: number | null;
  /** The project of the order the line was raised from, which it keeps; null when the line chooses its own. */
  orderProject: string | null;
  /** Where a kept project comes from, said under the box. */
  orderHint?: string;
  /** The PO's project, on a page that does not show it above the lines. */
  poProject?: string | null;
  /** Whose right reads the projects to choose from. */
  list?: ProjectList;
  /** What an empty box says, where the line does not follow a PO. */
  emptyText?: string;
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
        : <ProjectPicker list={list} ariaLabel={name} value={value} onChange={onChange} disabled={disabled} inputClass={control}
            placeholder={emptyText ?? (poProject ? `Same as the PO: ${poProject}` : "Same as the PO")} />}
      {orderProject && orderHint && <span style={{ fontSize: "var(--fs-11)", color: "var(--fg-muted)" }}>{orderHint}</span>}
    </div>
  );
}
