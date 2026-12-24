import { type Env, all, one, run, audit, nowIso } from './db';
import { type Session, hasColumn } from './auth';
import { can } from './access';
import { technicianFor } from './notify';

export const hasTechnicianList = (env: Env): Promise<boolean> => hasColumn(env, 'maintenance_issues', 'technician_id');

export const TECH_LOGIN_ROLES = ['technician', 'housekeeper', 'operations_staff'];

export interface Assignee { name: string; kind: 'in_house' | 'contractor'; userId: string | null | undefined; technicianId: string | null | undefined }

export async function pickAssignee(env: Env, session: Session, raw: string): Promise<Assignee | string> {
  const name = raw.trim().slice(0, 80);
  if (!(await hasTechnicianList(env))) {
    return { name, kind: await assigneeKindFor(env, name), userId: await assigneeUserId(env, name), technicianId: undefined };
  }
  const found = await all<{ id: string; full_name: string; employment_type: string; user_id: string | null; is_active: number; active_login: string | null }>(env, `
    SELECT t.id, t.full_name, t.employment_type, t.user_id, t.is_active, u.id AS active_login
    FROM technicians t LEFT JOIN users u ON u.id = t.user_id AND u.is_active = 1
    WHERE lower(trim(t.full_name)) = lower(?) ORDER BY t.is_active DESC`, name);
  const active = found.filter(t => t.is_active);
  if (active.length > 1) return `Two people on the technician list are called ${name}. Rename one under HR > Employees.`;
  const [t] = active;
  if (t) return { name: t.full_name, kind: t.employment_type === 'internal' ? 'in_house' : 'contractor', userId: t.active_login, technicianId: t.id };
  if (found.length) return `${found[0]?.full_name ?? name} is switched off under HR > Employees. Switch them back on to give them jobs.`;

  const id = crypto.randomUUID(), now = nowIso();
  await run(env, `INSERT INTO technicians (id, full_name, employment_type, is_active, created_at, updated_at) VALUES (?, ?, 'outsourced', 1, ?, ?)`, id, name, now, now);
  await audit(env, { actorId: session.userId, actorLabel: session.fullName, action: 'maintenance.technician_create', entityTable: 'technicians', entityId: id, after: { name, employment: 'outsourced', reason: 'new contractor typed on a job' } });
  return { name, kind: 'contractor', userId: null, technicianId: id };
}

export async function assigneeUserId(env: Env, name: string | null): Promise<string | null | undefined> {
  if (!(await hasColumn(env, 'maintenance_issues', 'assignee_user_id'))) return undefined;
  const ids = name ? await technicianFor(env, name) : [];
  return ids.length === 1 ? ids[0] : null;
}

export async function selfAssignee(env: Env, session: Session): Promise<Assignee> {
  const [byId, listed] = await Promise.all([hasColumn(env, 'maintenance_issues', 'assignee_user_id'), hasTechnicianList(env)]);
  const t = listed ? await one<{ id: string }>(env, 'SELECT id FROM technicians WHERE user_id = ? ORDER BY is_active DESC, created_at LIMIT 1', session.userId) : null;
  return { name: session.fullName, kind: 'in_house', userId: byId ? session.userId : undefined, technicianId: listed ? t?.id ?? null : undefined };
}

export const CATEGORIES = ['plumbing', 'electrical', 'aircon', 'furniture', 'appliance', 'other'] as const;
export const URGENCIES = ['normal', 'urgent'] as const;
export const SOURCES = ['guest', 'cleaner', 'inspection', 'staff'] as const;
export const ASSIGNEE_KINDS = ['in_house', 'contractor'] as const;
export const CHARGE_TO = ['owner', 'the_conts', 'guest_deposit', 'warranty'] as const;

export function toInstant(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(v)) return `${v}:00+08:00`;
  const t = Date.parse(v);
  return Number.isNaN(t) ? null : `${new Date(t + 8 * 3600e3).toISOString().slice(0, 16)}:00+08:00`;
}

export const hasBilling = (env: Env) => hasColumn(env, 'maintenance_issues', 'billing_date');

export const hasBuildingJobs = (env: Env): Promise<boolean> => hasColumn(env, 'maintenance_issues', 'property_id');

export const BUILDING_JOB_LABEL = 'Building (no unit)';

export async function jobPlaceJoin(env: Env): Promise<string> {
  return (await hasBuildingJobs(env))
    ? 'LEFT JOIN units u ON u.id = m.unit_id JOIN properties p ON p.id = COALESCE(u.property_id, m.property_id)'
    : 'LEFT JOIN units u ON u.id = m.unit_id JOIN properties p ON p.id = u.property_id';
}

export const DAY = /^\d{4}-\d{2}-\d{2}$/;

export async function assigneeKindFor(env: Env, name: string): Promise<'in_house' | 'contractor'> {
  return (await technicianFor(env, name)).length ? 'in_house' : 'contractor';
}

export function mineSql(byId: boolean) {
  const named = 'lower(trim(m.vendor_name)) = (SELECT lower(trim(full_name)) FROM users WHERE id = ?)';
  return byId ? `(m.assignee_user_id = ? OR (m.assignee_user_id IS NULL AND ${named}))` : named;
}

export const hasAssigneeUser = (env: Env) => hasColumn(env, 'maintenance_issues', 'assignee_user_id');

export const hasSupportRequest = (env: Env): Promise<boolean> => hasColumn(env, 'maintenance_issues', 'support_requested_at');

export async function isAssignee(env: Env, id: string, userId: string): Promise<boolean> {
  const byId = await hasAssigneeUser(env);
  const visible = fieldVisibleSql(await hasJobType(env));
  return !!(await one(env, `SELECT 1 AS x FROM maintenance_issues m WHERE m.id = ? AND ${mineSql(byId)} AND ${visible}`, id, ...(byId ? [userId, userId] : [userId])));
}

export const UNASSIGNED_SQL = "(m.vendor_name IS NULL OR trim(m.vendor_name) = '')";

export const hasJobKind = (env: Env) => hasColumn(env, 'maintenance_issues', 'task_type_id');

export const OFFICE_REASONS = ['damage_report', 'need_outsource', 'hand_over'] as const;
export type OfficeReason = typeof OFFICE_REASONS[number];
export const hasOfficeReason = (env: Env) => hasColumn(env, 'maintenance_issues', 'office_reason');

export const hasPhoneOutcomes = (env: Env) => hasColumn(env, 'maintenance_issues', 'handed_over_by');
export const phoneOutcomesReady = async (env: Env): Promise<boolean> =>
  (await Promise.all([hasJobKind(env), hasOfficeReason(env), hasPhoneOutcomes(env)])).every(Boolean);

/** A kind from Maintenance > Job list as the phone shows it: never its prices (the technicians do not see their pay,
 *  chew 9 Dec 2026 "只有办公室看"). */
export interface PhoneKind { id: string; code: string | null; category: string; name: string; needsCheckTarget: boolean; needsFreeText: boolean; asksOutsource: boolean; withHelper: boolean }
const PHONE_KIND_SQL = "tt.active = 1 AND COALESCE(tt.code, '') <> 'pass_key' AND tt.direct_outsource = 0";
const phoneKindOf = (r: any): PhoneKind => ({ id: r.id, code: r.code ?? null, category: r.category, name: r.name, needsCheckTarget: !!r.needs_check_target,
  needsFreeText: !!r.needs_free_text, asksOutsource: !!r.asks_outsource, withHelper: !!r.with_helper });
export async function phoneKinds(env: Env): Promise<PhoneKind[]> {
  return (await all<any>(env, `SELECT tt.* FROM maintenance_task_types tt WHERE ${PHONE_KIND_SQL} ORDER BY tt.sort_order, tt.name`)).map(phoneKindOf);
}
export async function phoneKind(env: Env, id: unknown): Promise<PhoneKind | null> {
  if (typeof id !== 'string' || !id) return null;
  const r = await one<any>(env, `SELECT tt.* FROM maintenance_task_types tt WHERE tt.id = ? AND ${PHONE_KIND_SQL}`, id);
  return r ? phoneKindOf(r) : null;
}
export async function kindFlags(env: Env, taskTypeId: string | null | undefined): Promise<PhoneKind | null> {
  if (!taskTypeId) return null;
  const r = await one<any>(env, 'SELECT tt.* FROM maintenance_task_types tt WHERE tt.id = ?', taskTypeId);
  return r ? phoneKindOf(r) : null;
}
export const CHECK_ITEM_CODE = 'check_item';

/** A contractor job (stage 4 of the task flow, chew 10 Dec 2026): what we pay the contractor (contractor_amount), the quote
 *  (what goes on the unit's costs, which may be more) and who pays are set by management only, or by whoever is given
 *  "Contractor jobs: price and who pays" one by one; the rest of the office names the contractor and the visit. */
export const OUTSOURCE_AREA = 'maintenanceOutsource';
export const mayPriceOutsource = (session: Parameters<typeof can>[0]): boolean => can(session, OUTSOURCE_AREA, 'edit');
export const OUTSOURCE_MONEY_ONLY = "Only management sets the contractor's price, the quote and who pays on a contractor job.";

export async function isContractorJob(env: Env, job: { vendor_name?: string | null; assignee_kind?: string | null; task_type_id?: string | null; office_reason?: string | null }): Promise<boolean> {
  if (job.vendor_name?.trim()) return job.assignee_kind === 'contractor';
  if (job.office_reason === 'need_outsource') return true;
  return !!job.task_type_id && !!(await one(env, 'SELECT 1 AS x FROM maintenance_task_types WHERE id = ? AND direct_outsource = 1', job.task_type_id));
}

const CONTRACTOR_ONLY_SQL = 'EXISTS (SELECT 1 FROM maintenance_task_types tt WHERE tt.id = m.task_type_id AND tt.direct_outsource = 1)';

export const pickableSql = (withKinds: boolean, withOffice = false): string => {
  const parts = [UNASSIGNED_SQL, ...(withKinds ? [`NOT ${CONTRACTOR_ONLY_SQL}`] : []), ...(withOffice ? ['m.office_reason IS NULL'] : [])];
  return parts.length > 1 ? `(${parts.join(' AND ')})` : UNASSIGNED_SQL;
};
export const pickableFor = async (env: Env): Promise<string> => pickableSql(await hasJobKind(env), await hasOfficeReason(env));

export async function officeWaitingSql(env: Env): Promise<string> {
  const [kinds, office, support] = await Promise.all([hasJobKind(env), hasOfficeReason(env), hasSupportRequest(env)]);
  const why = [
    ...(office ? ['m.office_reason IS NOT NULL'] : []),
    ...(kinds ? [`(${UNASSIGNED_SQL} AND ${CONTRACTOR_ONLY_SQL})`] : []),
    ...(support ? ['(m.support_requested_at IS NOT NULL AND m.ended_at IS NULL)'] : []),
  ];
  return why.length ? `(m.state != 'resolved' AND (${why.join(' OR ')}))` : 'FALSE';
}

export const noOpenBlockerSql = (unitCol: string) =>
  `NOT EXISTS (SELECT 1 FROM maintenance_issues mb WHERE mb.unit_id = ${unitCol} AND mb.blocks_unit = 1 AND mb.state != 'resolved')`;

export const JOB_TYPES = ['urgent', 'pass_key', 'normal'] as const;
export const SEVERITIES = ['minor', 'major'] as const;
export const urgencyOf = (jobType: string) => (jobType === 'urgent' ? 'urgent' : 'normal');

export const hasJobType = (env: Env) => hasColumn(env, 'maintenance_issues', 'job_type');

/** Management's rule per problem category for when the owner must approve a job before work starts
 *  (Maintenance > Approval rules, owner 17 Oct 2026): never, always, only Major jobs, or when the quote is over an amount. */
export type ApprovalMode = 'never' | 'always' | 'major' | 'over';
export interface ApprovalRule { mode: ApprovalMode; amount?: number }
export const APPROVAL_MODES: ApprovalMode[] = ['never', 'always', 'major', 'over'];
export const RULES_KEY = 'maintenance.approvalRules';

export async function approvalRules(env: Env): Promise<Record<string, ApprovalRule>> {
  const row = await one<{ value: string }>(env, 'SELECT value FROM settings WHERE key = ?', RULES_KEY).catch(() => null);
  let raw: any = {};
  try { raw = row?.value ? JSON.parse(row.value) : {}; } catch { raw = {}; }
  return Object.fromEntries(CATEGORIES.map(c => {
    const r = raw?.[c];
    const mode: ApprovalMode = APPROVAL_MODES.includes(r?.mode) ? r.mode : 'never';
    return [c, mode === 'over' ? { mode, amount: Number.isInteger(r?.amount) && r.amount >= 0 ? r.amount : 0 } : { mode }];
  }));
}

/** Whether the rules say this job waits for the owner. A quote not yet known never trips an amount rule. */
export function ruleNeedsApproval(rules: Record<string, ApprovalRule>, category: string, severity: string, quote: number | null): boolean {
  const r = rules[category] ?? { mode: 'never' };
  if (r.mode === 'always') return true;
  if (r.mode === 'major') return severity === 'major';
  if (r.mode === 'over') return quote != null && quote > (r.amount ?? 0);
  return false;
}

export const fieldVisibleSql = (cols: boolean) => cols
  ? `NOT (m.owner_approval_required = 1 AND m.charge_to = 'owner' AND (m.owner_approved_at IS NULL OR (m.needs_parts = 1 AND m.parts_arrived_at IS NULL)))`
  : `NOT (m.owner_approval_required = 1 AND m.charge_to = 'owner' AND m.owner_approved_at IS NULL)`;

export const MYT_DAY = (offsetDays: number): string =>
  `to_char((now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date + ${Math.trunc(offsetDays)}, 'YYYY-MM-DD')`;

export const passKeyShownSql = (cols: boolean): string => cols
  ? `(m.job_type IS DISTINCT FROM 'pass_key' OR m.due_on IS NULL OR m.due_on <= ${MYT_DAY(1)} OR m.urgency = 'urgent')`
  : 'TRUE';

export const fieldOrderSql = (cols: boolean) => cols
  ? `CASE m.job_type WHEN 'urgent' THEN 0 WHEN 'pass_key' THEN 1 ELSE 2 END, COALESCE(m.due_on, substr(m.reported_at, 1, 10)), m.reported_at`
  : `(m.urgency = 'urgent') DESC, m.reported_at`;
