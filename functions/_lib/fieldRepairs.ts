import { type Env, all } from './db';
import { windowsFor } from './cleaning';
import { hasJobType, fieldOrderSql, hasSupportRequest, jobPlaceJoin, hasJobKind, hasPhoneOutcomes } from './maintenance';

/** One repair job as the field app shows it: where, what, how urgent, who reported it, when the technician may go in,
 *  and how far the work is. Never any amount: quotes, final cost, billing and what the technician is owed stay office-only. */
export interface FieldRepair {
  id: string; unitId: string | null; unitNumber: string | null; propertyName: string; buildingId: string; addressLine: string;
  title: string; detail: string | null; category: string; urgency: string; jobType: string; dueOn: string | null; state: string; source: string;
  reportedAt: string; reporter: string | null; assigneeName: string | null;
  startedAt: string | null; endedAt: string | null; resolvedAt: string | null; blocksUnit: boolean;
  waitingForOwner: boolean; supportRequestedAt: string | null; supportNote: string | null; beforeCount: number; afterCount: number; documentCount: number;
  /** Its kind on Maintenance > Job list (0461), flags only: Done / Need outsource, and a helper named at Done (stage 5). */
  kind: { id: string; name: string; asksOutsource: boolean; withHelper: boolean } | null;
  /** The technician who helped on a "Big item + helper" job (0465). */
  helperName: string | null;
  windows: { id: string; startsAt: string; endsAt: string; note: string | null; guestStaying: boolean }[];
}

/** Repair jobs on alias `m` matching `where` (with `args`): Urgent, Pass key, then Normal by due date. */
export async function fieldRepairs(env: Env, where: string, args: unknown[], limit = 200): Promise<FieldRepair[]> {
  const cols = await hasJobType(env);
  const support = await hasSupportRequest(env);
  const placeJoin = await jobPlaceJoin(env);
  const [kinds, outcomes] = await Promise.all([hasJobKind(env), hasPhoneOutcomes(env)]);
  const rows = await all<any>(env, `
    SELECT m.id, m.unit_id, m.title, m.detail, m.state, m.category, m.urgency, m.source, m.reported_at, m.vendor_name,
           m.started_at, m.ended_at, m.resolved_at, m.blocks_unit, m.owner_approval_required, m.owner_approved_at, m.charge_to,${cols ? ' m.job_type, m.due_on,' : ''}${support ? ' m.support_requested_at, m.support_note,' : ''}
           COALESCE(NULLIF(u.unit_code, ''), u.unit_number) AS unit_number, p.id AS property_id, p.name AS property_name, p.address_line, COALESCE(r.full_name, '') AS reporter,
           (SELECT COUNT(*)::int FROM documents d WHERE d.maintenance_id = m.id AND d.kind IN ('photo','video') AND d.file_name NOT LIKE 'after-%') AS before_count,
           (SELECT COUNT(*)::int FROM documents d WHERE d.maintenance_id = m.id AND d.kind IN ('photo','video') AND d.file_name LIKE 'after-%') AS after_count,
           (SELECT COUNT(*)::int FROM documents d WHERE d.maintenance_id = m.id AND d.kind NOT IN ('photo','video')) AS document_count${kinds ? `,
           m.task_type_id, jk.name AS kind_name, jk.asks_outsource AS kind_asks_outsource, jk.with_helper AS kind_with_helper` : ''}${outcomes ? ', hl.full_name AS helper_name' : ''}
    FROM maintenance_issues m
    ${placeJoin}
    LEFT JOIN users r ON r.id = m.reported_by${kinds ? `
    LEFT JOIN maintenance_task_types jk ON jk.id = m.task_type_id` : ''}${outcomes ? `
    LEFT JOIN technicians hl ON hl.id = m.helper_technician_id` : ''}
    WHERE ${where}
    ORDER BY ${fieldOrderSql(cols)}
    LIMIT ${Math.trunc(limit)}`, ...args);
  const windows = await windowsFor(env, rows.map(r => r.id));
  return rows.map(r => ({
    id: r.id, unitId: r.unit_id, unitNumber: r.unit_number, propertyName: r.property_name, buildingId: r.property_id,
    addressLine: String(r.address_line ?? '').replace(/[\s,]+$/, ''),
    title: r.title, detail: r.detail ?? null, category: r.category ?? 'other', urgency: r.urgency ?? 'normal', jobType: r.job_type ?? (r.urgency === 'urgent' ? 'urgent' : 'normal'), dueOn: r.due_on ?? null, state: r.state, source: r.source ?? 'staff',
    reportedAt: r.reported_at, reporter: r.reporter || null, assigneeName: r.vendor_name ?? null,
    startedAt: r.started_at ?? null, endedAt: r.ended_at ?? null, resolvedAt: r.resolved_at ?? null, blocksUnit: !!r.blocks_unit,
    waitingForOwner: !!r.owner_approval_required && !r.owner_approved_at && r.charge_to === 'owner',
    supportRequestedAt: r.support_requested_at ?? null, supportNote: r.support_note ?? null,
    beforeCount: Number(r.before_count), afterCount: Number(r.after_count), documentCount: Number(r.document_count),
    kind: r.task_type_id && r.kind_name ? { id: r.task_type_id, name: r.kind_name, asksOutsource: !!r.kind_asks_outsource, withHelper: !!r.kind_with_helper } : null,
    helperName: r.helper_name ?? null,
    // Who is staying is the office's business; the technician only needs to know someone is.
    windows: (windows.get(r.id) ?? []).map(w => ({ id: w.id, startsAt: w.startsAt, endsAt: w.endsAt, note: w.note, guestStaying: w.overlaps.length > 0 })),
  }));
}
