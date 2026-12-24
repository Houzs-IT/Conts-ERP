import type { CSSProperties } from "react";

export type Department = "rental" | "supply" | "shared";

export const DEPARTMENT_OPTIONS: ReadonlyArray<{ value: Department; label: string }> = [
  { value: "rental", label: "Rental" },
  { value: "supply", label: "Renovation" },
  { value: "shared", label: "Shared" },
];

export const departmentOf = (d: unknown): Department | "" => (DEPARTMENT_OPTIONS.some((o) => o.value === d) ? (d as Department) : "");

export const departmentLabel = (d: string | null | undefined): string =>
  DEPARTMENT_OPTIONS.find((o) => o.value === d)?.label ?? "Renovation";

export function nextLineDepartment(lines: ReadonlyArray<{ department: Department | "" }>): Department | "" {
  for (let i = lines.length - 1; i >= 0; i -= 1) if (lines[i].department) return lines[i].department;
  return "";
}

export function DepartmentSelect({ value, onChange, label, blank, style, className }: {
  value: Department | ""; onChange: (d: Department | "") => void; label: string; blank?: string; style?: CSSProperties; className?: string;
}) {
  return (
    <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value as Department | "")} style={style} className={className}>
      {blank !== undefined && <option value="">{blank}</option>}
      {DEPARTMENT_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
    </select>
  );
}
