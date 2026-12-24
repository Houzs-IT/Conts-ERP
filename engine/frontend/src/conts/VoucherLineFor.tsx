import { useCallback, useMemo, type CSSProperties } from "react";
import type { Department } from "./department";
import { ProjectPicker, UnitPicker } from "./Pickers";
import { useProjectOptions, type ProjectOption } from "./projectLimitQueries";
import { TAG, departmentOf, lineForOf, nextLine, switchLine, type LineFor, type ProjectSide } from "./voucherPurpose";
import type { SubDepartment } from "./subDepartmentQueries";
import css from "./VoucherLine.module.css";

export { css as voucherLineCss };

/** What a saved line held, kept until the line is changed: an untouched line is sent back exactly as it was, so opening
    and saving an older voucher (one project stamped on every line, a Rental line with no unit) changes nothing. */
export type SavedPurpose = { department: Department; unitId: string | null; projectId: number | null; subDepartmentId?: string | null };
export type PurposeDraft = {
  lineFor: LineFor; unitId: string | null; projectId: number | null; department: Department; subDepartmentId: string | null; saved?: SavedPurpose;
  legacy?: boolean;
};
export type SideOf = (projectId: number | null) => ProjectSide | null;

const BRAND_KIND: Partial<Record<NonNullable<SubDepartment["fixedKey"]>, string>> = { dreamcrafter: "RENOVATION", theconts: "INHOUSE_RENOVATION" };

export function useProjectSides(): SideOf {
  const q = useProjectOptions();
  const byId = useMemo(() => new Map((q.data?.projects ?? []).map((p) => [
    p.id, { funding: p.funding ?? null, internalDepartment: p.internal_department ?? null, renoKind: p.reno_kind ?? null } as ProjectSide,
  ])), [q.data]);
  return useCallback((id: number | null) => (id == null ? null : byId.get(id) ?? null), [byId]);
}

export function projectFits(sub: SubDepartment, side: ProjectSide | null): boolean {
  if (sub.department === "shared") return false;
  if (!side) return true;
  if (departmentOf("project", side) !== sub.department) return false;
  const want = sub.fixedKey ? BRAND_KIND[sub.fixedKey] : undefined;
  return !want || !side.renoKind || side.renoKind === want;
}

export function lineDepartment(l: Omit<PurposeDraft, "department" | "subDepartmentId"> & { department: Department | ""; subDepartmentId?: string | null }, side: ProjectSide | null): Department {
  if (l.saved) return l.saved.department;
  if (l.subDepartmentId && l.department) return l.department;
  if (l.lineFor !== "project") return departmentOf(l.lineFor);
  if (side) return departmentOf("project", side);
  return l.department === "rental" ? "rental" : "supply";
}

const forOfDepartment = (d: Department, projectId: number | null): LineFor =>
  d === "shared" ? "company" : d === "supply" ? "project" : projectId != null ? "project" : "unit";

export function repurpose<T extends PurposeDraft>(
  l: T, patch: Partial<Pick<PurposeDraft, "lineFor" | "unitId" | "projectId" | "subDepartmentId">>, sideOf: SideOf, subs: readonly SubDepartment[] = [],
): T {
  const merged = { ...l, ...patch, saved: undefined };
  const sub = merged.subDepartmentId ? subs.find((s) => s.id === merged.subDepartmentId) : undefined;
  if (!sub) {
    const cleaned = switchLine(merged, merged.lineFor);
    return { ...cleaned, department: lineDepartment(cleaned, sideOf(cleaned.projectId)) };
  }
  merged.legacy = undefined;
  let { unitId, projectId } = merged;
  if (sub.department !== "rental") unitId = null;
  if (projectId != null && !projectFits(sub, sideOf(projectId))) projectId = null;
  if (sub.department === "rental" && unitId && projectId != null) {
    if (patch.projectId != null) unitId = null; else projectId = null;
  }
  return { ...merged, unitId, projectId, department: sub.department, lineFor: forOfDepartment(sub.department, projectId) };
}

export function purposeOfSaved(saved: { department: Department | ""; unitId: string | null; projectId: number | null; subDepartmentId?: string | null }): PurposeDraft {
  const lineFor = lineForOf(saved);
  const department = saved.department || lineDepartment({ lineFor, unitId: null, projectId: null, department: "" }, null);
  return {
    lineFor,
    unitId: lineFor === "unit" ? saved.unitId : null,
    projectId: lineFor === "project" ? saved.projectId : null,
    department,
    subDepartmentId: saved.subDepartmentId ?? null,
    ...(saved.subDepartmentId ? {} : { legacy: true }),
    saved: { department, unitId: saved.unitId, projectId: saved.projectId, subDepartmentId: saved.subDepartmentId ?? null },
  };
}

export function purposeOfNew(lines: ReadonlyArray<PurposeDraft>): PurposeDraft {
  const n = nextLine(lines);
  const above = lines[lines.length - 1];
  if (above?.subDepartmentId) {
    return { lineFor: above.lineFor, unitId: above.unitId, projectId: above.projectId, department: above.department, subDepartmentId: above.subDepartmentId };
  }
  return {
    lineFor: n.for, unitId: n.unitId, projectId: n.projectId, subDepartmentId: null,
    department: n.for === "project" && above ? above.department : departmentOf(n.for),
  };
}

export function purposePayload(l: PurposeDraft, side: ProjectSide | null): { department: Department; unitId: string | null; projectId: number | null; subDepartmentId?: string } {
  if (l.saved) {
    const { subDepartmentId, ...rest } = l.saved;
    return subDepartmentId ? { department: rest.department, subDepartmentId, unitId: rest.unitId, projectId: rest.projectId } : rest;
  }
  const out = {
    department: lineDepartment(l, side),
    unitId: l.lineFor === "unit" ? l.unitId : null,
    projectId: l.lineFor === "project" ? l.projectId : null,
  };
  return l.subDepartmentId ? { department: out.department, subDepartmentId: l.subDepartmentId, unitId: out.unitId, projectId: out.projectId } : out;
}

export function missingTarget(lines: ReadonlyArray<PurposeDraft & { n: number }>): { title: string; body: string } | null {
  for (const l of lines) {
    if (l.saved || l.legacy) continue;
    if (!l.subDepartmentId) return { title: "Pick the department", body: `Line ${l.n}: pick its department.` };
  }
  return null;
}

const GROUP_LABEL: Record<Department, string> = { rental: "Rental", supply: "Renovation", shared: "Company" };

export function LineSubSelect({ n, line, subs, onChange, disabled, className }: {
  n: number; line: PurposeDraft; subs: readonly SubDepartment[]; onChange: (id: string | null) => void; disabled?: boolean; className?: string;
}) {
  const shown = subs.filter((s) => s.active || s.id === line.subDepartmentId);
  return (
    <select aria-label={`Line ${n} department`} className={className} value={line.subDepartmentId ?? ""} disabled={disabled}
      onChange={(e) => onChange(e.target.value || null)}>
      {!line.subDepartmentId && <option value="">{line.saved ? TAG[line.department] : "Choose…"}</option>}
      {(["rental", "supply", "shared"] as const).map((d) => (
        <optgroup key={d} label={GROUP_LABEL[d]}>
          {shown.filter((s) => s.department === d).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </optgroup>
      ))}
    </select>
  );
}

export function LineTarget({ n, line, onUnit, onProject, inputClass, subs = [] }: {
  n: number; line: PurposeDraft; onUnit: (id: string | null) => void; onProject: (id: number | null) => void; inputClass?: string; subs?: readonly SubDepartment[];
}) {
  const sub = line.subDepartmentId ? subs.find((s) => s.id === line.subDepartmentId) : undefined;
  const sideOfOption = (p: ProjectOption): ProjectSide => ({ funding: p.funding ?? null, internalDepartment: p.internal_department ?? null, renoKind: p.reno_kind ?? null });
  if (sub) {
    const fits = (p: ProjectOption) => projectFits(sub, sideOfOption(p));
    if (sub.department === "shared") return <span className={css.none}>Whole company</span>;
    if (sub.department === "supply") {
      return <ProjectPicker value={line.projectId} onChange={onProject} inputClass={inputClass} ariaLabel={`Line ${n} project`} filter={fits}
        placeholder={`No project: ${sub.name}'s own cost`} />;
    }
    return (
      <span style={{ display: "flex", gap: 4, minWidth: 0 }}>
        <UnitPicker value={line.unitId} onChange={onUnit} inputClass={inputClass} ariaLabel={`Line ${n} unit`} />
        <ProjectPicker value={line.projectId} onChange={onProject} inputClass={inputClass} ariaLabel={`Line ${n} project`} filter={fits} placeholder="Or its project" />
      </span>
    );
  }
  if (line.lineFor === "unit") return <UnitPicker value={line.unitId} onChange={onUnit} inputClass={inputClass} ariaLabel={`Line ${n} unit`} />;
  if (line.lineFor === "project") {
    return <ProjectPicker value={line.projectId} onChange={onProject} inputClass={inputClass} ariaLabel={`Line ${n} project`} placeholder="Pick the project" />;
  }
  return <span className={css.none}>Whole company</span>;
}

export type LinePays = { no: string; paymentRequestId: string | null; staffReceiptId: string | null };
type Paying = { pays?: LinePays };
const paysKey = (p: LinePays): string => p.paymentRequestId ?? p.staffReceiptId ?? "";

export const paidByLines = (pays: ReadonlyArray<LinePays | undefined>): LinePays[] =>
  [...new Map(pays.flatMap((p) => (p ? [[paysKey(p), p] as const] : []))).values()];

export function paysOfSaved(lines: ReadonlyArray<Record<string, unknown>>, numbers: Record<string, string> = {}): Array<LinePays | undefined> {
  const named = lines.map((l): LinePays | undefined => (l.payment_request_id || l.staff_receipt_id ? {
    no: numbers[String(l.id)] ?? "", paymentRequestId: l.payment_request_id ? String(l.payment_request_id) : null, staffReceiptId: l.staff_receipt_id ? String(l.staff_receipt_id) : null,
  } : undefined));
  let above = named.find(Boolean);
  return named.map((p) => (above = p ?? above));
}

export const claimLinksOf = (lines: ReadonlyArray<Paying>): { claimLinks?: Array<{ paymentRequestId: string | null; staffReceiptId: string | null }> } =>
  (lines.some((l) => l.pays) ? { claimLinks: lines.map((l) => ({ paymentRequestId: l.pays?.paymentRequestId ?? null, staffReceiptId: l.pays?.staffReceiptId ?? null })) } : {});

/** A line paying a request or a claim is paid only with its account: none is left out of the save by mistake. */
export const missingAccount = (lines: ReadonlyArray<Paying & { amountSen: number; debitAccountCode: string }>): { title: string; body: string } | null =>
  (lines.some((l) => l.pays && l.amountSen > 0 && !l.debitAccountCode)
    ? { title: "Choose each line's account", body: "Every line paying a request or a claim needs its account." } : null);

export function LinePaysSelect({ n, pays, from, onChange }: { n: number; pays?: LinePays; from: readonly LinePays[]; onChange: (p: LinePays) => void }) {
  if (from.length < 2 || !pays || from.some((p) => !p.no)) return null;
  return (
    <select aria-label={`Line ${n} pays`} title="The request or claim this line pays" className={css.pays} value={paysKey(pays)}
      onChange={(e) => { const p = from.find((x) => paysKey(x) === e.target.value); if (p) onChange(p); }}>
      {from.map((p) => <option key={paysKey(p)} value={paysKey(p)}>{`Pays ${p.no}`}</option>)}
    </select>
  );
}

const TAG_STYLE: CSSProperties = { whiteSpace: "nowrap" };

export function DepartmentTag({ department, n }: { department: Department; n?: number }) {
  return (
    <span className={css.tag} data-department={department} style={TAG_STYLE} aria-label={n != null ? `Line ${n} department tag` : undefined}>
      {TAG[department]}
    </span>
  );
}
