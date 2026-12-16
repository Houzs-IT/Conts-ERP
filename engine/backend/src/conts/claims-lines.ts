// Conts only (not part of Houzs's code): the lines of a staff receipt or payment request, made safe (design
// docs/superpowers/specs/2026-10-28-payment-requests-petty-cash-design.md §4.4).
import { MAX_LINES, lineDepartment } from './petty-cash';
import type { Staff } from './staff-identity';
import { receiptAccountProblem } from './petty-cash-routes';
import { checkProjectsFit, defaultSubDepartment, loadSubDepartments, projectRenoKind, projectSide, RENO_KIND_OF, resolveLineSub, subForStaffDepartment } from './sub-departments';
import { isDepartment } from '../acc/rules';
import { spreadOverProjects, type ProjectShare } from '../scm/lib/po-project';
import { inChunks } from './petty-cash-store';

/* eslint-disable @typescript-eslint/no-explicit-any -- PostgREST client, untyped as in the routes it serves */
export type LineRow = { department: string; unit_id: string | null; maintenance_issue_id: string | null; project_id: number | null; account_code: string | null; amount_sen: number; description: string | null; sort: number; sub_department_id?: string | null };

/** The sub-department each line starts on (SOP 1.1; chew 4 Nov 2026): a maintenance job's line Maintenance; else the
    float's department's when the receipt is paid from one, with or without a unit; else the person's own department's.
    A staff department nobody mapped falls back to the line's department's built-in row. Finance changes it while
    checking. Never refuses: with no list (not set up yet) the lines stay as they were. */
export async function defaultLineSubs(sb: any, companyId: number, lines: LineRow[], from: { staffDepartmentId: string | null; floatId: string | null }): Promise<void> {
  const loaded = await loadSubDepartments(sb, companyId);
  if (!loaded.ok || loaded.list.length === 0) return;
  let floatDept: string | null = null;
  if (from.floatId) {
    const { data } = await sb.from('petty_cash_floats').select('department_id').eq('company_id', companyId).eq('id', from.floatId).maybeSingle();
    floatDept = (data as { department_id?: string } | null)?.department_id ?? null;
  }
  let maintenanceDept: string | null = null;
  if (lines.some((l) => l.maintenance_issue_id)) {
    const { data } = await sb.schema('public').from('conts_departments').select('id').eq('kind', 'maintenance').limit(1);
    maintenanceDept = ((data ?? []) as Array<{ id: unknown }>)[0]?.id != null ? String((data as Array<{ id: unknown }>)[0]!.id) : null;
  }
  /* A line naming a project starts on the project's side and brand (SOP 1.1): the person's or float's own
     sub-department only when it fits, else the brand's (Renovation) or Rental (general). */
  const projectIds = [...new Set(lines.map((l) => l.project_id).filter((p): p is number => p != null))];
  const projects = new Map<number, { funding: string | null; internal_department: string | null }>();
  if (projectIds.length) {
    const { data } = await sb.schema('public').from('projects').select('id, funding, internal_department').eq('company_id', companyId).in('id', projectIds);
    for (const p of (data ?? []) as Array<{ id: number; funding: string | null; internal_department: string | null }>) projects.set(Number(p.id), p);
  }
  const kinds = projectIds.length ? await projectRenoKind(sb, companyId, projectIds) : new Map();
  for (const l of lines) {
    /* Chosen by the person on the line (SOP 1.1 "自动带出部门（可以改）"; buildLines checked it): kept. */
    if (l.sub_department_id) continue;
    const fallback = isDepartment(l.department) ? l.department : 'shared';
    try {
      let s = subForStaffDepartment(loaded.list, l.maintenance_issue_id ? maintenanceDept : floatDept ?? from.staffDepartmentId, l.maintenance_issue_id ? 'rental' : fallback);
      const p = l.project_id != null ? projects.get(Number(l.project_id)) : undefined;
      if (p) {
        const side = projectSide(p);
        const kind = kinds.get(Number(l.project_id));
        const brandOk = side !== 'supply' || !s.fixedKey || !RENO_KIND_OF[s.fixedKey] || RENO_KIND_OF[s.fixedKey] === kind;
        if (s.department !== side || !brandOk || (side === 'supply' && !(s.fixedKey && RENO_KIND_OF[s.fixedKey]))) {
          s = side === 'supply'
            ? loaded.list.find((x) => x.fixedKey === (kind === 'INHOUSE_RENOVATION' ? 'theconts' : 'dreamcrafter')) ?? defaultSubDepartment(loaded.list, 'supply')
            : defaultSubDepartment(loaded.list, 'rental');
        }
      }
      l.sub_department_id = s.id;
      l.department = s.department;
    } catch { /* a list without its built-in rows: leave the line as it was */ }
  }
}

/** The lines of what pays one PO, as sent, each naming no project put on the PO's. A PO that buys for several (chew, 16 Dec 2026) splits such a
 *  line in proportion, unless it is for a unit or a maintenance job: that is what it was spent on. */
export function linesOnPo(raw: unknown, shares: readonly ProjectShare[], amountSen: number): Array<Record<string, unknown>> {
  const sent = Array.isArray(raw) && raw.length ? (raw as Array<Record<string, unknown>>) : [{}];
  return sent.flatMap((l) => {
    if (l.projectId != null && l.projectId !== '') return [l];
    if (shares.length < 2) return [{ ...l, projectId: shares.at(0)?.projectId ?? null }];
    const sen = l.amountSen == null && sent.length === 1 ? amountSen : Number(l.amountSen);
    if (l.unitId || l.maintenanceIssueId || !(Number.isInteger(sen) && sen > 0)) return [l];
    return spreadOverProjects(sen, shares).map((part) => ({ ...l, amountSen: part.sen, projectId: part.projectId }));
  });
}

/** The lines a person sends, made safe: their own department unless they chose another sub-department on the line (SOP
 *  1.1: 自动带出部门（可以改）; chew 16 Nov 2026), a maintenance job's unit and Rental, no account, and only jobs they may
 *  name. Returns a message when something is wrong. */
export async function buildLines(sb: any, staff: Staff, raw: unknown, amountSen: number, companyId: number): Promise<{ ok: true; lines: LineRow[] } | { ok: false; message: string }> {
  const list = Array.isArray(raw) && raw.length ? (raw as Array<Record<string, unknown>>) : [{ amountSen }];
  if (list.length > MAX_LINES) return { ok: false, message: `${MAX_LINES} lines at most.` };
  const jobIds = [...new Set(list.map(l => l.maintenanceIssueId).filter(Boolean).map(String))];
  const jobs = new Map<string, { unit_id: string; assignee_user_id: string | null; state: string }>();
  if (jobIds.length) {
    const { data } = await sb.schema('public').from('conts_maintenance_jobs').select('id, unit_id, assignee_user_id, state').in('id', jobIds);
    for (const j of (data ?? []) as Array<{ id: string; unit_id: string; assignee_user_id: string | null; state: string }>) jobs.set(String(j.id), j);
  }
  const out: LineRow[] = [];
  for (const [i, l] of list.entries()) {
    const amount = l.amountSen == null && list.length === 1 ? amountSen : Number(l.amountSen);
    if (!(Number.isInteger(amount) && amount > 0)) return { ok: false, message: 'Every line needs an amount.' };
    const jobId = l.maintenanceIssueId ? String(l.maintenanceIssueId) : null;
    const job = jobId ? jobs.get(jobId) : undefined;
    if (jobId && !job) return { ok: false, message: 'That maintenance job was not found.' };
    if (job && staff.field && (job.assignee_user_id !== staff.userId || job.state === 'resolved')) return { ok: false, message: 'Put the receipt on one of your own open jobs.' };
    /* The person's department, whatever is sent (chew, 2 Nov 2026: the department follows the user); a job is Rental.
       Finance corrects it while checking when a cost belongs elsewhere. */
    const dept = job ? 'rental' : lineDepartment(staff.side);
    const project = l.projectId == null || l.projectId === '' ? null : Number(l.projectId);
    if (project != null && !(Number.isInteger(project) && project > 0)) return { ok: false, message: 'Pick the project again.' };
    out.push({
      department: dept, unit_id: job ? job.unit_id : l.unitId ? String(l.unitId) : null, maintenance_issue_id: jobId, project_id: project,
      /* Nobody who hands in chooses the account (chew, 2 Nov 2026): finance sets it while checking. */
      account_code: null,
      amount_sen: amount, description: l.description ? String(l.description).slice(0, 300) : null, sort: i,
    });
    /* The sub-department the person chose (a job's line stays Maintenance, as the job decides it). */
    if (!job && l.subDepartmentId != null && String(l.subDepartmentId).trim() !== '') out[i]!.sub_department_id = String(l.subDepartmentId).trim();
  }
  const chosen = out.filter(l => l.sub_department_id);
  if (chosen.length) {
    const loaded = await loadSubDepartments(sb, companyId);
    if (!loaded.ok) return { ok: false, message: 'The departments could not be read. Try again.' };
    for (const [i, l] of out.entries()) {
      if (!l.sub_department_id) continue;
      const r = resolveLineSub(loaded.list, { subDepartmentId: l.sub_department_id });
      if (!r.ok) return { ok: false, message: out.length > 1 ? `Line ${i + 1}: ${r.message}` : r.message };
      l.department = r.department;
    }
    /* A project the line names must fit the chosen department: its side and brand (SOP 1.1). */
    const fit = await checkProjectsFit(sb, companyId, loaded.list, out.map(l => ({ subDepartmentId: l.sub_department_id ?? null, department: l.department, projectId: l.project_id })));
    if (fit) return { ok: false, message: out.length > 1 ? fit : fit.replace(/^Line 1: /, '') };
  }
  if (out.reduce((n, l) => n + l.amount_sen, 0) !== amountSen) return { ok: false, message: 'The lines must add up to the amount.' };
  /* A project must be one of the company's; an account must be one a cost can go to (never money or a control). */
  const projectIds = [...new Set(out.map(l => l.project_id).filter((p): p is number => p != null))];
  if (projectIds.length) {
    const { data, error } = await sb.schema('public').from('projects').select('id').eq('company_id', companyId).in('id', projectIds);
    if (error) return { ok: false, message: 'The projects could not be read. Try again.' };
    const found = new Set(((data ?? []) as Array<{ id: number }>).map(p => Number(p.id)));
    if (projectIds.some(p => !found.has(p))) return { ok: false, message: 'Pick the project again.' };
  }
  const bad = await receiptAccountProblem(sb, companyId, out.map(l => l.account_code).filter((a): a is string => !!a));
  if (bad) return { ok: false, message: bad };
  return { ok: true, lines: out };
}


interface LineTargetIds { unitId: string | null; maintenanceIssueId: string | null; projectId: number | null }
type LabelledLine<L> = L & { targetLabel: string | null };

const distinctIds = (ids: Array<string | number | null>): string[] => [...new Set(ids.filter((id) => id != null).map(String))];

export async function withTargetLabels<L extends LineTargetIds, T extends { lines: L[] }>(sb: any, companyId: number, items: T[]): Promise<Array<Omit<T, 'lines'> & { lines: Array<LabelledLine<L>> }>> {
  const lines = items.flatMap((item) => item.lines);
  const [units, jobs, projects] = await Promise.all([
    inChunks<{ id: string; building: string; unit_number: string; unit_code: string | null }>(distinctIds(lines.map((l) => l.unitId)),
      (part, from, to) => sb.schema('public').from('conts_units').select('id, building, unit_number, unit_code').in('id', part).order('id').range(from, to)),
    inChunks<{ id: string; title: string }>(distinctIds(lines.map((l) => l.maintenanceIssueId)),
      (part, from, to) => sb.schema('public').from('conts_maintenance_jobs').select('id, title').in('id', part).order('id').range(from, to)),
    inChunks<{ id: number; code: string | null; name: string }>(distinctIds(lines.map((l) => l.projectId)),
      (part, from, to) => sb.schema('public').from('projects').select('id, code, name').eq('company_id', companyId).in('id', part).order('id').range(from, to)),
  ]);
  /* The code the unit is shown by in Property OS ("A-12-01"), else the number it was imported with (0350). */
  const unitNames = new Map(units.map((u) => [String(u.id), `${u.building} ${u.unit_code || u.unit_number}`]));
  const jobTitles = new Map(jobs.map((j) => [String(j.id), j.title]));
  const projectNames = new Map(projects.map((p) => [String(p.id), [p.code, p.name].filter(Boolean).join(' ')]));
  const labelOf = (line: L): string | null => {
    if (line.maintenanceIssueId) return jobTitles.get(line.maintenanceIssueId) ?? null;
    if (line.unitId) return unitNames.get(line.unitId) ?? null;
    if (line.projectId != null) return projectNames.get(String(line.projectId)) ?? null;
    return null;
  };
  return items.map((item) => ({ ...item, lines: item.lines.map((line) => ({ ...line, targetLabel: labelOf(line) })) }));
}
