import { type Env, all, one, run, nowIso, transaction } from './db';
import { hasColumn } from './auth';
import { moveLoginToRenovation } from './fieldAccess';
import { hasRealEmail } from './fieldPin';
import { EMPLOYEE_DEFAULTS, type Bank, type Employee, type EmployeeStatus, type PayBasis, type PaymentMethod, type RenovationBrand, type RenovationPersonInput, type TaxCategory, type TaxResidency } from './hrFields';

/**
 * The employee record (migration 0165, PLAN-hr-employees.md): the HR side of an in-house cleaner, technician or
 * Renovation person (migration 0315),
 * ported from Hookka's Employee Master. The database side; the fields and their rules are in hrFields.ts.
 */

export const hasEmployees = (env: Env): Promise<boolean> => hasColumn(env, 'employees', 'id');

/**
 * Every in-house person on the two rosters, one row each: an in-house cleaner (with the in-house technician entry of the
 * same login, if any), then each in-house technician who is not also a cleaner. Each gets the HR record that holds either
 * of their ids, preferring the one on the cleaner when two exist.
 */
const PEOPLE = `
  WITH people AS (
    SELECT c.id AS cleaner_id, t.id AS technician_id, c.full_name, c.phone, c.user_id, GREATEST(c.is_active, COALESCE(t.is_active, 0)) AS is_active,
      c.is_active AS cleaner_active, t.is_active AS technician_active
    FROM cleaners c LEFT JOIN technicians t ON t.user_id = c.user_id AND t.employment_type = 'internal'
    WHERE c.employment_type = 'internal'
    UNION ALL
    SELECT NULL, t.id, t.full_name, t.phone, t.user_id, t.is_active, NULL, t.is_active
    FROM technicians t
    WHERE t.employment_type = 'internal'
      AND NOT EXISTS (SELECT 1 FROM cleaners c WHERE c.employment_type = 'internal' AND c.user_id = t.user_id)
  )
  SELECT p.cleaner_id AS p_cleaner_id, p.technician_id AS p_technician_id, p.full_name, p.phone, p.is_active, p.cleaner_active, p.technician_active, p.user_id AS p_user_id, u.employee_id, u.email AS login_email, e.*
  FROM people p
  LEFT JOIN users u ON u.id = p.user_id
  LEFT JOIN LATERAL (
    SELECT * FROM employees e WHERE e.cleaner_id = p.cleaner_id OR e.technician_id = p.technician_id
    ORDER BY COALESCE(e.cleaner_id = p.cleaner_id, false) DESC LIMIT 1
  ) e ON true`;

interface Row {
  p_cleaner_id: string | null; p_technician_id: string | null; renovator_id?: string | null;
  brand_id?: string | number | null; brand_name?: string | null; full_name: string; phone: string | null; is_active: number; employee_id: string | null; login_email: string | null;
  cleaner_active: number | null; technician_active: number | null; p_user_id: string | null;
  id: string | null; position: string | null; nationality: string | null; join_date: string | null;
  leader_allowance_sen: number | null; efficiency_allowance_sen: number | null; efficiency_threshold_pct: number | null;
  status: EmployeeStatus | null; resigned_at: string | null; pay_basis: PayBasis | null; basic_salary_sen: number | null; daily_rate_sen: number | null;
  working_days_per_month: number | null; working_hours_per_day: number | null; ot_multiplier: number | null;
  payment_method: PaymentMethod | null; bank_name: Bank | null; bank_account: string | null;
  epf_enabled: number | null; socso_enabled: number | null; eis_enabled: number | null; pcb_enabled: number | null;
  tax_residency: TaxResidency | null; tax_category: TaxCategory | null; tax_child_relief_sen: number | null;
  annual_leave_days: number | null; medical_leave_days: number | null;
}

function toEmployee(r: Row): Employee {
  const d = EMPLOYEE_DEFAULTS;
  return {
    id: r.id, cleanerId: r.p_cleaner_id, technicianId: r.p_technician_id, name: r.full_name, phone: r.phone,
    email: hasRealEmail(r.login_email) ? r.login_email : null,
    renovatorId: r.renovator_id ?? null,
    brandId: r.brand_id == null ? null : Number(r.brand_id), brandName: r.brand_name ?? null,
    employeeId: r.employee_id, isActive: !!r.is_active, cleanerActive: !!r.cleaner_active, technicianActive: !!r.technician_active, userId: r.p_user_id,
    // Free text saved before the Leader tick ("Cleaning leader") reads as a leader when it says so.
    position: r.position?.toLowerCase().includes('leader') ? 'leader' : 'employee', nationality: r.nationality, joinDate: r.join_date,
    // Read before migration 0170 the columns are missing: the record's defaults apply.
    leaderAllowanceSen: r.leader_allowance_sen ?? d.leaderAllowanceSen, efficiencyAllowanceSen: r.efficiency_allowance_sen ?? d.efficiencyAllowanceSen,
    efficiencyThresholdPct: r.efficiency_threshold_pct ?? d.efficiencyThresholdPct,
    status: r.status ?? d.status, resignedAt: r.resigned_at, payBasis: r.pay_basis ?? d.payBasis,
    basicSalarySen: r.basic_salary_sen ?? d.basicSalarySen, dailyRateSen: r.daily_rate_sen ?? d.dailyRateSen,
    workingDaysPerMonth: r.working_days_per_month ?? d.workingDaysPerMonth, workingHoursPerDay: r.working_hours_per_day ?? d.workingHoursPerDay,
    otMultiplier: r.ot_multiplier ?? d.otMultiplier, paymentMethod: r.payment_method ?? d.paymentMethod,
    bankName: r.bank_name, bankAccount: r.bank_account,
    epfEnabled: !!r.epf_enabled, socsoEnabled: !!r.socso_enabled, eisEnabled: !!r.eis_enabled, pcbEnabled: !!r.pcb_enabled,
    taxResidency: r.tax_residency, taxCategory: r.tax_category, taxChildReliefSen: r.tax_child_relief_sen,
    annualLeaveDays: r.annual_leave_days, medicalLeaveDays: r.medical_leave_days,
  };
}

export const isTestEmployee = ({ status }: Pick<Employee, 'status'>): boolean => status === 'test';

export const notTestCleaner = (cleaner: string): string => `NOT EXISTS (SELECT 1 FROM employees te WHERE te.status = 'test'
  AND (te.cleaner_id = ${cleaner}.id OR te.technician_id IN (SELECT tt.id FROM technicians tt WHERE tt.user_id = ${cleaner}.user_id)))`;

export const notTestTechnician = (technician: string): string => `NOT EXISTS (SELECT 1 FROM employees te WHERE te.status = 'test'
  AND (te.technician_id = ${technician}.id OR te.cleaner_id IN (SELECT tc.id FROM cleaners tc WHERE tc.user_id = ${technician}.user_id)))`;

/** Every in-house person: the cleaners and technicians, then the Renovation department, switched-off entries last in each. */
export async function listEmployees(env: Env): Promise<Employee[]> {
  const [roster, renovation] = await Promise.all([
    all<Row>(env, `${PEOPLE} ORDER BY p.is_active DESC, p.full_name`),
    hasRenovationDepartment(env).then(async isMigrated => (isMigrated ? all<Row>(env, `${await renovationPeople(env)} ORDER BY r.is_active DESC, r.full_name`) : [])),
  ]);
  return [...roster, ...renovation].map(toEmployee);
}

/** One person, found by either roster id. Null when neither is an in-house roster entry. */
export async function findEmployee(env: Env, by: { cleanerId?: string | null; technicianId?: string | null; renovatorId?: string | null }): Promise<Employee | null> {
  if (by.renovatorId) return findRenovationPerson(env, by.renovatorId);
  const row = by.cleanerId
    ? await one<Row>(env, `${PEOPLE} WHERE p.cleaner_id = ?`, by.cleanerId)
    : by.technicianId ? await one<Row>(env, `${PEOPLE} WHERE p.technician_id = ?`, by.technicianId) : null;
  return row ? toEmployee(row) : null;
}

export const hasRenovationDepartment = (env: Env): Promise<boolean> => hasColumn(env, 'employees', 'renovator_id');

export const hasRenovatorBrand = (env: Env): Promise<boolean> => hasColumn(env, 'renovators', 'brand_id');

async function renovationPeople(env: Env): Promise<string> {
  const brand = await hasRenovatorBrand(env)
    ? { columns: 'r.brand_id, rb.name AS brand_name,', join: 'LEFT JOIN public.renovation_brands rb ON rb.id = r.brand_id' }
    : { columns: '', join: '' };
  return `
  SELECT NULL AS p_cleaner_id, NULL AS p_technician_id, r.full_name, r.phone, r.is_active, NULL AS cleaner_active,
    NULL AS technician_active, r.user_id AS p_user_id, u.employee_id, u.email AS login_email, ${brand.columns} e.*
  FROM renovators r JOIN employees e ON e.renovator_id = r.id
  LEFT JOIN users u ON u.id = r.user_id
  ${brand.join}`;
}

async function findRenovationPerson(env: Env, renovatorId: string): Promise<Employee | null> {
  if (!(await hasRenovationDepartment(env))) return null;
  const row = await one<Row>(env, `${await renovationPeople(env)} WHERE r.id = ?`, renovatorId);
  return row ? toEmployee(row) : null;
}

/** The brands a Renovation person can work under, in the engine's order. Empty before migration 0324. */
export async function listRenovationBrands(env: Env): Promise<RenovationBrand[]> {
  if (!(await hasRenovatorBrand(env))) return [];
  const rows = await all<{ id: string | number; name: string }>(env,
    'SELECT id, name FROM public.renovation_brands WHERE active ORDER BY sort_order, name');
  return rows.map(({ id, name }) => ({ id: Number(id), name }));
}

export const isActiveRenovationBrand = async (env: Env, brandId: number): Promise<boolean> =>
  !!(await one(env, 'SELECT 1 AS x FROM public.renovation_brands WHERE id = ? AND active', brandId));

/** Adds a Renovation person (their roster entry and HR record, in one statement) or renames one. Returns the roster id. */
export async function saveRenovationPerson(env: Env, renovatorId: string | null, person: RenovationPersonInput): Promise<string> {
  const now = nowIso();
  if (renovatorId) {
    await run(env, 'UPDATE renovators SET full_name = ?, phone = ?, brand_id = ?, updated_at = ? WHERE id = ?',
      person.name, person.phone, person.brandId, now, renovatorId);
    return renovatorId;
  }
  const newId = crypto.randomUUID();
  await run(env, `
    WITH s AS (INSERT INTO renovators (id, full_name, phone, brand_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?) RETURNING id)
    INSERT INTO employees (id, renovator_id, created_at, updated_at) SELECT ?, s.id, ?, ? FROM s`,
    newId, person.name, person.phone, person.brandId, now, now, crypto.randomUUID(), now, now);
  return newId;
}

export async function moveIntoRenovation(env: Env, from: Employee, person: RenovationPersonInput): Promise<string> {
  return transaction(env, async tx => {
    const renovatorId = await saveRenovationPerson(tx, null, person);
    const now = nowIso();
    if (from.cleanerId) await run(tx, 'UPDATE cleaners SET is_active = 0, updated_at = ? WHERE id = ?', now, from.cleanerId);
    if (from.technicianId) await run(tx, 'UPDATE technicians SET is_active = 0, updated_at = ? WHERE id = ?', now, from.technicianId);
    if (from.userId && await moveLoginToRenovation(tx, from.userId)) {
      await run(tx, 'UPDATE renovators SET user_id = ?, updated_at = ? WHERE id = ?', from.userId, now, renovatorId);
    }
    return renovatorId;
  });
}

export const isInRenovation = async (env: Env, userId: string): Promise<boolean> =>
  !!(await one(env, 'SELECT 1 AS x FROM renovators WHERE user_id = ?', userId));

/** The in-house person a login belongs to (from "Give app access" on any roster). Null for anyone else. */
export async function employeeForUser(env: Env, userId: string): Promise<Employee | null> {
  const row = await one<Row>(env, `${PEOPLE} WHERE p.user_id = ?`, userId)
    ?? (await hasRenovationDepartment(env) ? await one<Row>(env, `${await renovationPeople(env)} WHERE r.user_id = ?`, userId) : null);
  return row ? toEmployee(row) : null;
}

/** The HR record's id, making the row with the defaults if nobody has saved one yet (a first clock-in). Two requests at
 *  once both land on the one row: the roster ids are unique. */
export async function ensureEmployeeId(env: Env, e: Employee): Promise<string> {
  if (e.id) return e.id;
  const now = nowIso();
  await run(env, `INSERT INTO employees (id, cleaner_id, technician_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT DO NOTHING`,
    crypto.randomUUID(), e.cleanerId, e.technicianId, now, now);
  const made = await findEmployee(env, e);
  if (!made?.id) throw new Error(`No employee record could be made for ${e.name}.`);
  return made.id;
}

/** Someone in a form: by HR record, or by roster entry before they have one. */
export interface PersonRef { employeeId?: string | null; cleanerId?: string | null; technicianId?: string | null }

/**
 * The HR record id of each person given, making the missing records in one statement (Working Hours, Worker Penalty
 * name people by roster entry before anyone saved an HR record). Throws for anyone who is not an in-house person.
 */
export async function employeeIdsFor(env: Env, refs: PersonRef[]): Promise<string[]> {
  const unnamed = refs.filter(r => !r.employeeId);
  const byRoster = new Map<string, string>();
  if (unnamed.length) {
    const now = nowIso();
    const fresh = [...new Map(unnamed.map(r => [`${r.cleanerId ?? ''}|${r.technicianId ?? ''}`, { id: crypto.randomUUID(), cleaner_id: r.cleanerId ?? null, technician_id: r.technicianId ?? null }])).values()];
    await run(env, `
      INSERT INTO employees (id, cleaner_id, technician_id, created_at, updated_at)
      SELECT r.id, r.cleaner_id, r.technician_id, ?, ? FROM jsonb_to_recordset(?::text::jsonb) AS r(id text, cleaner_id text, technician_id text)
      ON CONFLICT DO NOTHING`, now, now, JSON.stringify(fresh));
    for (const p of await listEmployees(env)) {
      if (!p.id) continue;
      if (p.cleanerId) byRoster.set(`c:${p.cleanerId}`, p.id);
      if (p.technicianId) byRoster.set(`t:${p.technicianId}`, p.id);
    }
  }
  return refs.map(r => {
    const id = r.employeeId ?? (r.cleanerId && byRoster.get(`c:${r.cleanerId}`)) ?? (r.technicianId && byRoster.get(`t:${r.technicianId}`)) ?? null;
    if (!id) throw new Error('That person is not an in-house cleaner or technician.');
    return id;
  });
}

export type DeleteRefusal = 'signed_in' | 'has_jobs' | 'has_history';

const isForeignKeyViolation = (e: unknown): boolean => typeof e === 'object' && e !== null && 'code' in e && e.code === '23503';

export async function deleteEmployee(env: Env, person: Employee): Promise<DeleteRefusal | null> {
  if (person.userId && await one(env, 'SELECT 1 AS x FROM users WHERE id = ? AND last_login_at IS NOT NULL', person.userId)) return 'signed_in';
  const hasCleanerJobs = !!person.cleanerId && !!(await one(env,
    'SELECT 1 AS x FROM task_cleaners WHERE cleaner_id = ? UNION ALL SELECT 1 FROM tasks WHERE cleaner_id = ? LIMIT 1', person.cleanerId, person.cleanerId));
  const hasRepairJobs = !!person.technicianId && !!(await one(env,
    'SELECT 1 AS x FROM maintenance_issues WHERE technician_id = ? OR helper_technician_id = ? LIMIT 1', person.technicianId, person.technicianId));
  if (hasCleanerJobs || hasRepairJobs) return 'has_jobs';
  try {
    await transaction(env, async tx => {
      if (person.id) {
        await run(tx, 'DELETE FROM employee_salary_history WHERE employee_id = ?', person.id);
        await run(tx, 'DELETE FROM employees WHERE id = ?', person.id);
      }
      if (person.renovatorId) await run(tx, 'DELETE FROM renovators WHERE id = ?', person.renovatorId);
      if (person.cleanerId) await run(tx, 'DELETE FROM cleaners WHERE id = ?', person.cleanerId);
      if (person.technicianId) await run(tx, 'DELETE FROM technicians WHERE id = ?', person.technicianId);
      if (person.userId) await run(tx, 'DELETE FROM users WHERE id = ?', person.userId);
    });
  } catch (e) {
    if (isForeignKeyViolation(e)) return 'has_history';
    throw e;
  }
  return null;
}
