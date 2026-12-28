import type { CSSProperties } from "react";
import { DEPARTMENT_OPTIONS, type Department } from "./department";
import { useSubDepartments } from "./subDepartmentQueries";

export type LineSub = { department: Department | ""; subDepartmentId: string | null };

const GROUPS: ReadonlyArray<{ department: Department; label: string }> = [
  { department: "rental", label: "Rental" },
  { department: "supply", label: "Renovation" },
  { department: "shared", label: "Company" },
];

const DEPT_LABEL: Record<Department, string> = { rental: "Rental", supply: "Renovation", shared: "Company" };

export function useLineDepartmentLabel(): (l: { department: string; subDepartmentId?: string | null; unitId?: string | null }) => string {
  const list = useSubDepartments().data?.subDepartments ?? [];
  return (l) => {
    const s = l.subDepartmentId ? list.find((x) => x.id === l.subDepartmentId) : undefined;
    if (!s) return DEPT_LABEL[l.department as Department] ?? l.department;
    return s.department === "rental" && !s.fixedKey && !l.unitId ? `${s.name} · No unit` : s.name;
  };
}

export function nextLineSub(lines: ReadonlyArray<LineSub>): LineSub {
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    if (lines[i]!.department) return { department: lines[i]!.department, subDepartmentId: lines[i]!.subDepartmentId ?? null };
  }
  return { department: "", subDepartmentId: null };
}

export function SubDepartmentSelect({ value, onChange, label, blank = "Choose…", className, style, disabled }: {
  value: LineSub; onChange: (v: { department: Department; subDepartmentId: string }) => void; label: string; blank?: string;
  className?: string; style?: CSSProperties; disabled?: boolean;
}) {
  const list = useSubDepartments().data?.subDepartments ?? [];
  const shown = list.filter((s) => s.active || s.id === value.subDepartmentId);
  const placeholder = value.subDepartmentId ? null : value.department ? DEPARTMENT_OPTIONS.find((o) => o.value === value.department)?.label ?? blank : blank;
  return (
    <select aria-label={label} value={value.subDepartmentId ?? ""} className={className} style={style} disabled={disabled}
      onChange={(e) => {
        const s = list.find((x) => x.id === e.target.value);
        if (s) onChange({ department: s.department, subDepartmentId: s.id });
      }}>
      {placeholder != null && <option value="">{placeholder}</option>}
      {GROUPS.map((g) => (
        <optgroup key={g.department} label={g.label}>
          {shown.filter((s) => s.department === g.department).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </optgroup>
      ))}
    </select>
  );
}
