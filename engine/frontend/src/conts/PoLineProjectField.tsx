import { PO_LINE_CONTROL, PoLineFieldLabel } from "../vendor/scm/components/PoLineCardShell";
import styles from "../pages/scm-v2/SalesOrderDetail.module.css";
import { ProjectPicker } from "./Pickers";

export function PoLineProjectField({ lineNumber, value, orderProject, poProject, disabled, onChange }: {
  lineNumber: number;
  value: number | null;
  orderProject: string | null;
  poProject?: string | null;
  disabled?: boolean;
  onChange: (projectId: number | null) => void;
}) {
  const control = `${styles.fieldInput} ${PO_LINE_CONTROL}`;
  const name = `Project of line ${lineNumber}`;
  return (
    <div className="col-span-2 flex min-w-0 flex-col gap-1 lg:col-span-5">
      <PoLineFieldLabel>Project</PoLineFieldLabel>
      {orderProject
        ? <input type="text" readOnly aria-label={name} title={orderProject} value={orderProject} className={control} />
        : <ProjectPicker list="purchaseOrders" ariaLabel={name} value={value} onChange={onChange} disabled={disabled} inputClass={control}
            placeholder={poProject ? `Same as the PO: ${poProject}` : "Same as the PO"} />}
    </div>
  );
}
