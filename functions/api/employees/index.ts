import { can, mayWork } from '../../_lib/access';
import { type Env, one, run, json, fail, audit, nowIso, mytToday } from '../../_lib/db';
import { requireSession, isFieldRole, type Session } from '../../_lib/auth';
import { hasEmployees, listEmployees, findEmployee, hasRenovationDepartment, hasRenovatorBrand, isActiveRenovationBrand, saveRenovationPerson, moveIntoRenovation, isInRenovation, deleteEmployee, type DeleteRefusal } from '../../_lib/hr';
import { employeeInput, renovationPersonInput, type Employee, type EmployeeInput, type RenovationPersonInput } from '../../_lib/hrFields';
import { hasPayroll } from '../../_lib/payroll';
import { fieldEmailProblem, followLeaderTick, saveFieldEmail } from '../../_lib/fieldAccess';

const MANAGE = ['management']; // everyone else follows their level in HR (functions/_lib/access.ts)
const NOT_MIGRATED = 'The employee record needs a database update (migration 0165) that has not been applied yet.';
/** Kept out of the audit trail's before/after: the trail shows that they changed, not what they are. */
const PRIVATE: (keyof EmployeeInput)[] = ['bankAccount'];

/** GET /api/employees — every in-house cleaner and technician with their HR record (HR > Employees, migration 0165). */
export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const { session, response } = await requireSession(request, env);
  if (!session) return response!;
  if (isFieldRole(session.role) || session.role === 'owner') return fail('FORBIDDEN', 'Employee records are kept by the office.', 403);
  if (!(await hasEmployees(env))) return fail('NOT_MIGRATED', NOT_MIGRATED, 503);
  return json({ data: await listEmployees(env) });
};

/**
 * PUT /api/employees { cleanerId | technicianId, ...EmployeeInput } — save one person's HR record, the whole record.
 * The first save makes the row; a person on both rosters gets one row holding both ids.
 */
export const onRequestPut: PagesFunction<Env> = async ({ request, env }) => {
  const { session, response } = await requireSession(request, env);
  if (!session) return response!;
  if (!mayWork(session, MANAGE)) return fail('FORBIDDEN', 'Your access does not include changing employee records.', 403);
  if (!(await hasEmployees(env))) return fail('NOT_MIGRATED', NOT_MIGRATED, 503);

  const b = await request.json<Record<string, unknown>>().catch(() => null);
  const parsed = employeeInput.safeParse(b);
  if (!parsed.success) {
    const fields = Object.fromEntries(parsed.error.issues.map(i => [String(i.path[0] ?? 'form'), i.message]));
    return fail('VALIDATION', 'Some fields need a fix.', 422, fields);
  }
  const renovation = isRenovationSave(b) ? await saveRenovationRoster(env, session, b) : null;
  if (renovation instanceof Response) return renovation;
  const by = {
    cleanerId: typeof b?.cleanerId === 'string' ? b.cleanerId : null,
    technicianId: typeof b?.technicianId === 'string' ? b.technicianId : null,
    renovatorId: renovation?.renovatorId ?? null,
  };
  const found = await findEmployee(env, by);
  if (!found) return fail('NOT_FOUND', 'That person is not an in-house cleaner, technician or Renovation employee.', 404);
  const before = renovation?.isNew ? { ...found, id: null } : found;
  const typedEmail = typeof b?.email === 'string' ? b.email : null;
  const emailProblem = typedEmail !== null && found.userId ? await fieldEmailProblem(env, found.userId, typedEmail) : null;
  if (emailProblem) return fail('VALIDATION', 'Some fields need a fix.', 422, { email: emailProblem });

  const e = parsed.data;
  // Resigned people keep their record; an active one has no last day.
  const resignedAt = e.status === 'resigned' ? e.resignedAt : null;
  const cols: [string, unknown][] = [
    ['position', e.position], ['nationality', e.nationality], ['join_date', e.joinDate],
    ['status', e.status], ['resigned_at', resignedAt], ['pay_basis', e.payBasis], ['basic_salary_sen', e.basicSalarySen],
    ['daily_rate_sen', e.dailyRateSen], ['working_days_per_month', e.workingDaysPerMonth], ['working_hours_per_day', e.workingHoursPerDay],
    ['ot_multiplier', e.otMultiplier], ['leader_allowance_sen', e.leaderAllowanceSen], ['efficiency_allowance_sen', e.efficiencyAllowanceSen],
    ['efficiency_threshold_pct', e.efficiencyThresholdPct], ['payment_method', e.paymentMethod],
    // Cash needs no bank, so none is kept that a payment file could pick up by mistake.
    ['bank_name', e.paymentMethod === 'cash' ? null : e.bankName], ['bank_account', e.paymentMethod === 'cash' ? null : e.bankAccount],
    ['epf_enabled', e.epfEnabled ? 1 : 0], ['socso_enabled', e.socsoEnabled ? 1 : 0], ['eis_enabled', e.eisEnabled ? 1 : 0], ['pcb_enabled', e.pcbEnabled ? 1 : 0],
    ['tax_residency', e.taxResidency], ['tax_category', e.taxCategory], ['tax_child_relief_sen', e.taxChildReliefSen],
    ['annual_leave_days', e.annualLeaveDays], ['medical_leave_days', e.medicalLeaveDays],
  ];
  const now = nowIso();
  let id = found.id;
  if (id) {
    // Attach the other roster id if this person has since appeared on both lists and no other record holds it.
    const other = before.cleanerId && !(await one(env, 'SELECT 1 AS x FROM employees WHERE cleaner_id = ? AND id <> ?', before.cleanerId, id)) ? before.cleanerId : null;
    const otherTech = before.technicianId && !(await one(env, 'SELECT 1 AS x FROM employees WHERE technician_id = ? AND id <> ?', before.technicianId, id)) ? before.technicianId : null;
    await run(env, `UPDATE employees SET ${cols.map(([c]) => `${c} = ?`).join(', ')}, cleaner_id = COALESCE(cleaner_id, ?), technician_id = COALESCE(technician_id, ?), updated_at = ? WHERE id = ?`,
      ...cols.map(([, v]) => v), other, otherTech, now, id);
  } else {
    id = crypto.randomUUID();
    await run(env, `INSERT INTO employees (id, cleaner_id, technician_id, ${cols.map(([c]) => c).join(', ')}, created_at, updated_at)
      VALUES (?, ?, ?, ${cols.map(() => '?').join(', ')}, ?, ?)`,
      id, before.cleanerId, before.technicianId, ...cols.map(([, v]) => v), now, now);
  }

  // A new basic salary takes effect from the date the form gives (the start of this month by default); payroll pays each
  // month on the salary in force on its last day (migration 0168).
  if (e.payBasis === 'monthly' && e.basicSalarySen > 0 && (!before.id || before.basicSalarySen !== e.basicSalarySen) && await hasPayroll(env)) {
    const asked = b?.salaryEffectiveFrom;
    const from = typeof asked === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(asked) ? asked : `${mytToday().slice(0, 7)}-01`;
    await run(env, `
      INSERT INTO employee_salary_history (id, employee_id, basic_salary_sen, effective_from, note, created_by, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (employee_id, effective_from) DO UPDATE SET basic_salary_sen = excluded.basic_salary_sen, created_by = excluded.created_by, created_at = excluded.created_at`,
      crypto.randomUUID(), id, e.basicSalarySen, from, before.id ? `Was ${before.basicSalarySen} sen` : 'First salary', session.userId, now);
  }

  if (typedEmail !== null && found.userId) await saveFieldEmail(env, found.userId, typedEmail);
  const after = await findEmployee(env, by);
  if (!renovation && before.position !== e.position) await followLeaderTick(env, after?.userId ?? null, e.position === 'leader');
  await audit(env, {
    actorId: session.userId, actorLabel: session.fullName, action: before.id ? 'hr.employee_update' : 'hr.employee_create',
    entityTable: 'employees', entityId: id, before: before.id ? forAudit(before) : undefined, after: after ? forAudit(after) : undefined,
  });
  return json({ data: after });
};

const DELETE_REFUSAL: Record<DeleteRefusal, string> = {
  signed_in: 'They have signed in to the app, so their record stays. Set them to Resigned or switch them off instead.',
  has_jobs: 'They already have jobs on record, so their record stays. Set them to Resigned or switch them off instead.',
  has_history: 'They already have attendance, pay or other records, so their record stays. Set them to Resigned or switch them off instead.',
};

export const onRequestDelete: PagesFunction<Env> = async ({ request, env }) => {
  const { session, response } = await requireSession(request, env);
  if (!session) return response!;
  if (!mayWork(session, MANAGE)) return fail('FORBIDDEN', 'Your access does not include changing employee records.', 403);
  if (!(await hasEmployees(env))) return fail('NOT_MIGRATED', NOT_MIGRATED, 503);

  const body = await request.json<Record<string, unknown>>().catch(() => null);
  const person = await findEmployee(env, {
    cleanerId: typeof body?.cleanerId === 'string' ? body.cleanerId : null,
    technicianId: typeof body?.technicianId === 'string' ? body.technicianId : null,
    renovatorId: typeof body?.renovatorId === 'string' ? body.renovatorId : null,
  });
  if (!person) return fail('NOT_FOUND', 'That person is no longer on the list.', 404);
  const refusal = await deleteEmployee(env, person);
  if (refusal) return fail('CONFLICT', DELETE_REFUSAL[refusal], 409);
  await audit(env, {
    actorId: session.userId, actorLabel: session.fullName, action: 'hr.employee_delete', entityTable: 'employees',
    entityId: person.id ?? person.renovatorId ?? person.cleanerId ?? person.technicianId ?? '', before: forAudit(person),
  });
  return json({ ok: true });
};

const isRenovationSave = (body: Record<string, unknown> | null): boolean =>
  body?.department === 'renovation' || typeof body?.renovatorId === 'string';

async function saveRenovationRoster(env: Env, session: Session, body: Record<string, unknown> | null): Promise<{ renovatorId: string; isNew: boolean } | Response> {
  if (!(await hasRenovationDepartment(env))) return fail('NOT_MIGRATED', 'The Renovation department needs a database update (migration 0315) that has not been applied yet.', 503);
  if (!(await hasRenovatorBrand(env))) return fail('NOT_MIGRATED', 'The Renovation brand needs a database update (migration 0324) that has not been applied yet.', 503);
  const roster = renovationPersonInput.safeParse(body);
  if (!roster.success) {
    return fail('VALIDATION', 'Some fields need a fix.', 422, Object.fromEntries(roster.error.issues.map(i => [String(i.path[0] ?? 'form'), i.message])));
  }
  if (!(await isActiveRenovationBrand(env, roster.data.brandId))) {
    return fail('VALIDATION', 'Some fields need a fix.', 422, { brandId: 'That brand is no longer in use. Pick another.' });
  }
  const askedId = typeof body?.renovatorId === 'string' ? body.renovatorId : null;
  if (askedId && !(await findEmployee(env, { renovatorId: askedId }))) return fail('NOT_FOUND', 'That person is not in the Renovation department.', 404);
  const movingFrom = askedId ? null : fieldRosterIdsOf(body);
  if (movingFrom) return moveFromFieldRoster(env, session, movingFrom, roster.data);
  return { renovatorId: await saveRenovationPerson(env, askedId, roster.data), isNew: !askedId };
}

function fieldRosterIdsOf(body: Record<string, unknown> | null): { cleanerId: string | null; technicianId: string | null } | null {
  const cleanerId = typeof body?.cleanerId === 'string' ? body.cleanerId : null;
  const technicianId = typeof body?.technicianId === 'string' ? body.technicianId : null;
  return cleanerId || technicianId ? { cleanerId, technicianId } : null;
}

async function moveFromFieldRoster(env: Env, session: Session, by: { cleanerId: string | null; technicianId: string | null }, person: RenovationPersonInput): Promise<{ renovatorId: string; isNew: boolean } | Response> {
  if (!can(session, 'cleaning', 'edit') && !can(session, 'maintenance', 'edit')) {
    return fail('FORBIDDEN', 'Moving someone off Cleaning or Maintenance is for those who run the roster.', 403);
  }
  const from = await findEmployee(env, by);
  if (!from) return fail('NOT_FOUND', 'That person is not an in-house cleaner or technician.', 404);
  if (from.userId && await isInRenovation(env, from.userId)) {
    return fail('VALIDATION', 'Some fields need a fix.', 422, { departments: 'Their app login is already on a Renovation entry. Switch that one on instead.' });
  }
  const renovatorId = await moveIntoRenovation(env, from, person);
  await audit(env, {
    actorId: session.userId, actorLabel: session.fullName, action: 'hr.employee_move_to_renovation', entityTable: 'renovators', entityId: renovatorId,
    before: { cleanerId: from.cleanerId, technicianId: from.technicianId }, after: { renovatorId, brandId: person.brandId },
  });
  return { renovatorId, isNew: true };
}

/** The record as the audit trail keeps it: private numbers become "set" or "not set". */
function forAudit(e: Employee): Record<string, unknown> {
  const out: Record<string, unknown> = { name: e.name };
  for (const [k, v] of Object.entries(e)) {
    if (k === 'name' || k === 'phone' || k === 'isActive' || k === 'employeeId') continue;
    out[k] = PRIVATE.some(p => p === k) ? (v ? 'set' : 'not set') : v;
  }
  return out;
}
