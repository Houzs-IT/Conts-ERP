import type { Department } from "./department";

export type LineFor = "unit" | "project" | "company";
export const LINE_FOR: ReadonlyArray<{ value: LineFor; label: string }> = [
  { value: "unit", label: "Unit" },
  { value: "project", label: "Project" },
  { value: "company", label: "Company" },
];
export const TAG: Record<Department, string> = { rental: "Rental", supply: "Renovation", shared: "Company" };

export type ProjectSide = { funding: string | null; internalDepartment: string | null; renoKind?: string | null };
type PurposeLine = { department: Department | ""; unitId: string | null; projectId: number | null };

/** A line's department: a unit is Rental, the company is Company; a project is Renovation unless it is the company's own
    project made for a unit to rent out. */
export function departmentOf(f: LineFor, project?: ProjectSide | null): Department {
  if (f === "unit") return "rental";
  if (f === "company") return "shared";
  return project?.funding === "internal" && project.internalDepartment === "rental" ? "rental" : "supply";
}

export function lineForOf(l: PurposeLine): LineFor {
  if (l.unitId) return "unit";
  if (l.department === "shared") return "company";
  if (l.projectId != null) return "project";
  if (l.department === "rental") return "unit";
  if (l.department === "supply") return "project";
  return "company";
}

export function switchLine<T extends { unitId: string | null; projectId: number | null }>(l: T, f: LineFor): T {
  return { ...l, unitId: f === "unit" ? l.unitId : null, projectId: f === "project" ? l.projectId : null };
}

export function nextLine(lines: ReadonlyArray<PurposeLine>): { for: LineFor; unitId: string | null; projectId: number | null } {
  const above = lines[lines.length - 1];
  if (!above) return { for: "company", unitId: null, projectId: null };
  const f = lineForOf(above);
  return { for: f, unitId: f === "unit" ? above.unitId : null, projectId: f === "project" ? above.projectId : null };
}
