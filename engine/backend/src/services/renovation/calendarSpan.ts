import type { Db } from "./load";
import { stepSlaReady } from "./stepSla";

const SLA_TOTAL = `(SELECT sum(CASE WHEN s.sla_source IS NOT NULL THEN s.sla_days ELSE fs.sla_days END)
     FROM project_flow_steps fs LEFT JOIN project_step_sla s ON s.project_id = p.id AND s.step_key = fs.step_key
    WHERE fs.company_id = p.company_id AND fs.active AND fs.step_key <> 'closed')`;

export const RENO_ESTIMATE_DAYS = 45;
export type EndBasis = "completed" | "planned_handover" | "handed_over" | "sla" | "estimate";
export interface CalendarSpan { start: string; end: string; endBasis: EndBasis; endEstimated: boolean }

const DAY = 86_400_000;
const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);

function mytDay(x: string | null): string | null {
  if (!x) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(x)) return x;
  const ms = Date.parse(x);
  return Number.isNaN(ms) ? null : isoDay(ms + 8 * 3600e3);
}

export function renovationCalendarSpan(r: {
  createdAt: string | null; plannedHandover: string | null; handedOverAt: string | null; slaDays: number | null;
  startDate?: string | null; endDate?: string | null;
}): CalendarSpan | null {
  const start = mytDay(r.startDate?.slice(0, 10) || null) ?? mytDay(r.createdAt);
  if (!start) return null;
  const startMs = Date.parse(`${start}T00:00:00Z`);
  const completed = mytDay(r.endDate?.slice(0, 10) || null);
  const planned = mytDay(r.plannedHandover?.slice(0, 10) ?? null);
  const handed = mytDay(r.handedOverAt);
  let end: string;
  let endBasis: EndBasis;
  if (completed) { end = completed; endBasis = "completed"; }
  else if (planned) { end = planned; endBasis = "planned_handover"; }
  else if (handed) { end = handed; endBasis = "handed_over"; }
  else if (r.slaDays && r.slaDays > 0) { end = isoDay(startMs + r.slaDays * DAY); endBasis = "sla"; }
  else { end = isoDay(startMs + RENO_ESTIMATE_DAYS * DAY); endBasis = "estimate"; }
  if (end < start) end = start;
  return { start, end, endBasis, endEstimated: endBasis === "estimate" };
}

export function spanOverlaps(s: { start: string; end: string }, from: string, to: string): boolean {
  return s.start <= to.slice(0, 10) && s.end >= from.slice(0, 10);
}

export async function renovationCalendarRows(db: Db, from: string, to: string, scopeWhere: string, scopeBinds: unknown[], coSql: string) {
  const sla = (await stepSlaReady(db)) ? SLA_TOTAL : "NULL";
  const res = await db.prepare(
    `SELECT p.id, p.code, p.name, p.stage, p.status, p.brand, p.organizer, p.venue, p.state, NULL AS event_type_name,
            p.created_at::text AS created_at, p.planned_handover_date::text AS planned_handover_date, p.handed_over_at::text AS handed_over_at,
            ${sla}::text AS sla_days, p.start_date AS start_date_stored, p.end_date AS end_date_stored
       FROM projects p
      WHERE p.archived_at IS NULL
        AND coalesce(to_jsonb(p)->>'project_kind', 'exhibition') = 'renovation'
        AND substr(coalesce(nullif(p.start_date, ''), p.created_at::text), 1, 10) <= substr(?, 1, 10)${scopeWhere}${coSql}`,
  ).bind(to, ...scopeBinds).all<{
    id: number; code: string; name: string; stage: string; status: string | null; brand: string | null; organizer: string | null;
    venue: string | null; state: string | null; event_type_name: null; created_at: string | null; planned_handover_date: string | null;
    handed_over_at: string | null; sla_days: string | null; start_date_stored: string | null; end_date_stored: string | null;
  }>();
  const out = [];
  for (const r of res.results ?? []) {
    const span = renovationCalendarSpan({
      createdAt: r.created_at, plannedHandover: r.planned_handover_date, handedOverAt: r.handed_over_at, slaDays: r.sla_days == null ? null : Number(r.sla_days),
      startDate: r.start_date_stored, endDate: r.end_date_stored,
    });
    if (!span || !spanOverlaps(span, from, to)) continue;
    const { created_at: _c, planned_handover_date: _p, handed_over_at: _h, sla_days: _s, start_date_stored: _sd, end_date_stored: _ed, ...rest } = r;
    out.push({ ...rest, start_date: span.start, end_date: span.end, end_basis: span.endBasis, end_estimated: span.endEstimated, active_section_name: null, sections_total: 0 });
  }
  return out;
}
