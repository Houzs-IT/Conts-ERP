import { isFlowStepKey, type FlowStepKey } from "../../scm/shared/renovation-stages";
import { todayMyt } from "../../scm/lib/my-time";
import { BOARD_CHECKLIST_KEYS, loadProjectRows, loadRenovationFacts, type Db } from "./load";
import { computeProjectView } from "./view";
import { syncProjectDates } from "./projectDates";
import { syncStepSla } from "./stepSla";
import { renovationCalendarSpan, spanOverlaps } from "./calendarSpan";

export interface ListScopeRow {
  id: number;
  step: string;
  createdAt: string | null;
  plannedHandover: string | null;
  handedOverAt: string | null;
  startDate?: string | null;
  endDate?: string | null;
  slaDays?: number | null;
  overdue?: boolean;
}

export interface ListScopeQuery {
  steps: FlowStepKey[];
  hideClosed: boolean;
  overdue?: boolean;
  from: string;
  to: string;
}

export interface ListScope {
  onlyIds?: number[];
  exceptIds?: number[];
  rangeIds?: number[];
}

const ISO = /^\d{4}-\d{2}-\d{2}$/;

export function listScopeQuery(q: { reno?: string; reno_step?: string; reno_hide_closed?: string; reno_overdue?: string; from?: string; to?: string }): ListScopeQuery | null {
  if (q.reno !== "1") return null;
  const steps = String(q.reno_step ?? "").split(",").map((s) => s.trim()).filter(isFlowStepKey);
  const from = ISO.test(q.from ?? "") ? q.from! : "";
  const to = ISO.test(q.to ?? "") ? q.to! : "";
  const hideClosed = q.reno_hide_closed === "1";
  const overdue = q.reno_overdue === "1";
  if (steps.length === 0 && !hideClosed && !overdue && !from && !to) return null;
  return { steps, hideClosed, ...(overdue ? { overdue } : {}), from, to };
}

export function renovationListScope(rows: readonly ListScopeRow[], q: ListScopeQuery): ListScope {
  const out: ListScope = {};
  if (q.steps.length > 0 || q.overdue) {
    out.onlyIds = rows
      .filter((r) => (q.steps.length === 0 || (q.steps as string[]).includes(r.step)) && (!q.overdue || r.overdue === true))
      .map((r) => r.id);
  }
  if (q.hideClosed) out.exceptIds = rows.filter((r) => r.step === "closed").map((r) => r.id);
  if (q.from || q.to) {
    const from = q.from || "0000-01-01";
    const to = q.to || "9999-12-31";
    out.rangeIds = rows
      .filter((r) => {
        const span = renovationCalendarSpan({ createdAt: r.createdAt, plannedHandover: r.plannedHandover, handedOverAt: r.handedOverAt, slaDays: r.slaDays ?? null, startDate: r.startDate, endDate: r.endDate });
        return !!span && spanOverlaps(span, from, to);
      })
      .map((r) => r.id);
  }
  return out;
}

export async function loadListScopeRows(db: Db, companySql: string, includeArchived: boolean): Promise<ListScopeRow[]> {
  const projects = await loadProjectRows(db, companySql, { includeArchived });
  const facts = await loadRenovationFacts(db, projects, { checklistKeys: BOARD_CHECKLIST_KEYS });
  const today = todayMyt();
  const iso = (x: unknown): string | null => (x == null ? null : x instanceof Date ? x.toISOString() : String(x));
  const out: ListScopeRow[] = [];
  const list = projects.map((p) => { const f = facts.get(p.id)!; return { p, f, v: computeProjectView(f, today) }; });
  await syncStepSla(db, list, today);
  for (const { p, f, v } of list) {
    const dates = await syncProjectDates(db, f, v, today);
    out.push({
      id: p.id,
      step: v.flow.current,
      createdAt: iso(p.created_at),
      plannedHandover: iso(p.planned_handover_date)?.slice(0, 10) ?? null,
      handedOverAt: iso(p.handed_over_at),
      startDate: dates.startDate,
      endDate: dates.endDate,
      slaDays: f.stepSla?.totalDays ?? null,
      overdue: f.stepSla?.overdueBy != null,
    });
  }
  return out;
}
