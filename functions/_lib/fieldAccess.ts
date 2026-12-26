import { startTempPassword } from './tempPassword';
import { clearTries } from './tries';
import { type Env, one, run, json, fail, audit, nowIso, transaction } from './db';
import { type Session, cancelResetLinks, hashPassword, revokeSessions } from './auth';
import { can, roleForKind } from './access';
import { NO_EMAIL_DOMAIN, PIN_ROLES, RENOVATION_WORKER_POSITION, employeeIdFor, hasEmployeeIds, hasRealEmail, tempPin } from './fieldPin';
import { clearPinRequest } from './pinRequests';


/** The rosters on HR > Employees: cleaners sign in as housekeepers, technicians as technicians, Renovation staff as
 *  renovators (migration 0316), who have no department and nothing built in the field app yet. */
const LISTS = {
  cleaners: { role: 'housekeeper', noun: 'cleaner', action: 'housekeeping.cleaner', kind: 'cleaning' },
  technicians: { role: 'technician', noun: 'technician', action: 'maintenance.technician', kind: 'maintenance' },
  renovators: { role: 'renovator', noun: 'Renovation employee', action: 'renovation.renovator', kind: null },
} as const;
export type WorkerList = keyof typeof LISTS;
export type FieldKind = NonNullable<(typeof LISTS)[WorkerList]['kind']>;

/**
 * "Give app access" on a worker list entry: lets an in-house worker sign in to the field app with an employee ID
 * (EMP-001, the next free number, kept for good) and a PIN. An entry with no login gets a new field account linked to
 * it; one already linked gets an employee ID on that account. Either way a new first PIN is returned once (never stored
 * or logged) with the ID for the office to pass on, the person must choose their own PIN at the first sign-in, and any
 * earlier sign-in on that account ends. Run it again to give a forgotten PIN; the ID stays the same.
 */
export async function giveFieldAccess(env: Env, session: Session, list: WorkerList, id: string): Promise<Response> {
  const granted = await grantFieldLogin(env, session, list, id);
  if (granted instanceof Response) return granted;
  return json(granted, 200, { 'cache-control': 'no-store' });
}

export interface FieldLogin { userId: string; employeeId: string; pin: string }

async function grantFieldLogin(env: Env, session: Session, list: WorkerList, id: string): Promise<FieldLogin | Response> {
  const { role, noun, action, kind } = LISTS[list];
  // Creating a login is a management decision; Full on Operations (the Operations Manager position) may make field
  // ones too, and only from here.
  if (!can(session, 'operations', 'full')) return fail('FORBIDDEN', 'Only management and operations managers can give app access.', 403);
  if (!(await hasEmployeeIds(env))) return fail('NOT_MIGRATED', 'Employee ID sign-in needs a system update from IT.', 503);

  const w = await one<{ id: string; full_name: string; employment_type: string; phone: string | null; user_id: string | null; is_active: number }>(env,
    `SELECT id, full_name, employment_type, phone, user_id, is_active FROM ${list} WHERE id = ?`, id);
  if (!w) return fail('NOT_FOUND', `That ${noun} is no longer on the list.`, 404);
  if (w.employment_type !== 'internal') return fail('VALIDATION', `Outside companies do not get a login.`, 422);
  if (!w.is_active) return fail('VALIDATION', `Switch the ${noun} back on first.`, 422);

  const pin = tempPin();
  const hash = await hashPassword(pin);
  const now = nowIso();
  const nextId = async (): Promise<string> => employeeIdFor(Number((await one<{ n: string }>(env, "SELECT nextval('employee_id_seq')::text AS n"))?.n));
  let userId = w.user_id;
  let employeeId: string;
  let restoredFrom: string | null = null;
  if (userId) {
    const u = await one<{ role: string; employee_id: string | null; email: string | null }>(env, 'SELECT role, employee_id, email FROM users WHERE id = ?', userId);
    if (!u) return fail('NOT_FOUND', `The login linked to this ${noun} no longer exists.`, 404);
    // A list entry may link an office login (an operations person who also fixes things); phone sign-in is never
    // put on one, so this button cannot reach an office account's password. A field login switched off with its
    // entry (followWorker) is reopened here: the entry is in-house and on, checked above.
    // An office role on a login with no real email can sign in nowhere: the office door needs an email, the phone door
    // a field role. That is this entry's own phone login that a department save or move turned into an office one
    // (EMP-026, Dec 2026), so a new PIN gives it back its field role.
    if (!PIN_ROLES.includes(u.role)) {
      if (hasRealEmail(u.email)) return fail('FORBIDDEN', 'The linked login is an office account. It signs in with email; management manages it under Users and roles.', 403);
      restoredFrom = u.role;
    }
    employeeId = u.employee_id ?? await nextId();
    await run(env, `UPDATE users SET ${restoredFrom ? 'role = ?, ' : ''}employee_id = ?, password_hash = ?, must_change_password = 1, failed_attempts = 0, locked_until = NULL, is_active = 1, updated_at = ? WHERE id = ?`,
      ...(restoredFrom ? [role] : []), employeeId, hash, now, userId);
    await startTempPassword(env, userId);
    await cancelResetLinks(env, userId);
    await revokeSessions(env, userId);
    await clearPinRequest(env, userId);
    await clearTries(env, userId);
  } else {
    userId = crypto.randomUUID();
    employeeId = await nextId();
    await run(env, `
      INSERT INTO users (id, email, full_name, phone, password_hash, role, employee_id, must_change_password, locale, is_active, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, 1, 'en-MY', 1, ?, ?)`,
      userId, `${userId}${NO_EMAIL_DOMAIN}`, w.full_name, w.phone, hash, role, employeeId, now, now);
    await startTempPassword(env, userId);
    await run(env, `UPDATE ${list} SET user_id = ?, updated_at = ? WHERE id = ?`, userId, now, id);
  }

  /* The login takes its roster's department (Maintenance for a technician, Cleaning for a cleaner) when it has none:
     petty cash follows a person's department, so a technician's receipt comes off the Maintenance float (chew, 2 Nov 2026).
     A department already set stays: a person on both rosters keeps the first. */
  if (kind) {
    await run(env, `UPDATE users u SET department_id = d.id, department = d.name, updated_at = ?
      FROM departments d WHERE u.id = ? AND u.department_id IS NULL
        AND d.id = (SELECT id FROM departments WHERE kind = ? ORDER BY sort, name LIMIT 1)`, now, userId, kind);
    await run(env, `UPDATE users u SET position_id = p.id, position = p.name
      FROM departments d JOIN LATERAL (SELECT id, name FROM positions WHERE department_id = d.id ORDER BY sort, lower(name) LIMIT 1) p ON true
      WHERE u.id = ? AND u.position_id IS NULL AND d.id = u.department_id AND d.kind IN ('cleaning', 'maintenance')`, userId);
  }
  /* A Renovation employee takes the renovation department of their brand (chew, 18 Nov 2026: CK 1 had none, so his
     claims fell to Company): The Conts' In-house Renovation, Dream Crafter's Renovation. Petty cash and a claim's
     default sub-department follow it. A department already set stays. */
  if (list === 'renovators') {
    await run(env, `UPDATE users SET department_id = (
        SELECT d.id FROM departments d
         WHERE d.name = CASE WHEN (SELECT b.name FROM public.renovation_brands b JOIN renovators r ON r.brand_id = b.id WHERE r.id = ?) ILIKE '%dream%'
                             THEN 'Renovation' ELSE 'In-house Renovation' END
         LIMIT 1), updated_at = ?
      WHERE id = ? AND department_id IS NULL`, id, now, userId);
    await run(env, `UPDATE users u SET position_id = p.id, position = p.name, updated_at = ?
      FROM positions p WHERE u.id = ? AND u.position_id IS NULL AND p.department_id = u.department_id AND lower(trim(p.name)) = ?`,
      now, userId, RENOVATION_WORKER_POSITION);
  }

  await audit(env, {
    actorId: session.userId, actorLabel: session.fullName, action: w.user_id ? `${action}_new_pin` : `${action}_app_access`,
    entityTable: list, entityId: id, after: { userId, employeeId, ...(restoredFrom ? { role, roleWas: restoredFrom } : {}) },
  });
  return { userId, employeeId, pin };
}

const ROSTER_OF_KIND: Record<FieldKind, 'cleaners' | 'technicians'> = { cleaning: 'cleaners', maintenance: 'technicians' };

export interface NewFieldPerson { kind: FieldKind; fullName: string; phone: string | null; positionId: string; positionName: string; managerId: string | null }

class FieldGrantRefused extends Error {
  readonly refusal: Response;
  constructor(refusal: Response) { super('field login refused'); this.refusal = refusal; }
}

export async function addFieldPerson(env: Env, session: Session, person: NewFieldPerson): Promise<Response> {
  const rosterTable = ROSTER_OF_KIND[person.kind];
  if (rosterTable === 'technicians' && await one(env, 'SELECT 1 AS x FROM technicians WHERE is_active = 1 AND lower(trim(full_name)) = lower(?)', person.fullName)) {
    return fail('CONFLICT', `${person.fullName} is already on the technician list. Use a different name so jobs go to the right person.`, 409, { fullName: 'Already on the list.' });
  }
  const rosterId = crypto.randomUUID();
  try {
    const granted = await transaction(env, async tx => {
      const now = nowIso();
      await run(tx, `INSERT INTO ${rosterTable} (id, full_name, employment_type, vendor_name, phone, user_id, is_active, created_at, updated_at)
        VALUES (?, ?, 'internal', NULL, ?, NULL, 1, ?, ?)`, rosterId, person.fullName, person.phone, now, now);
      await audit(tx, {
        actorId: session.userId, actorLabel: session.fullName, action: `${LISTS[rosterTable].action}_create`,
        entityTable: rosterTable, entityId: rosterId, after: { name: person.fullName, employment: 'internal', source: 'users' },
      });
      const login = await grantFieldLogin(tx, session, rosterTable, rosterId);
      if (login instanceof Response) throw new FieldGrantRefused(login);
      await run(tx, 'UPDATE users SET position_id = ?, position = ?, manager_id = ? WHERE id = ?', person.positionId, person.positionName, person.managerId, login.userId);
      await run(tx, `INSERT INTO employees (id, ${rosterTable === 'cleaners' ? 'cleaner_id' : 'technician_id'}, position, created_at, updated_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT DO NOTHING`,
        crypto.randomUUID(), rosterId, hrPositionOf(person.positionName), now, now);
      return login;
    });
    return json(granted, 201, { 'cache-control': 'no-store' });
  } catch (error) {
    if (error instanceof FieldGrantRefused) return error.refusal;
    throw error;
  }
}

export interface FieldDetails { fullName?: string; phone?: string | null }

const LEADER_POSITION = 'leader';
const hrPositionOf = (loginPosition: string): 'leader' | 'employee' => (loginPosition.trim().toLowerCase() === LEADER_POSITION ? 'leader' : 'employee');

const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function fieldEmailProblem(env: Env, userId: string | null, typed: string): Promise<string | null> {
  const address = typed.trim().toLowerCase();
  if (!address) return null;
  if (!EMAIL_SHAPE.test(address) || !hasRealEmail(address)) return 'Enter a valid email address, or leave it empty.';
  if (await one(env, 'SELECT 1 AS x FROM users WHERE lower(email) = ? AND id IS DISTINCT FROM ?', address, userId)) return 'Already in use by another account.';
  return null;
}

// users.email is NOT NULL and unique, so an emptied email gets the never-deliverable placeholder back.
export async function saveFieldEmail(env: Env, userId: string, typed: string): Promise<boolean> {
  const address = typed.trim().toLowerCase() || `${userId}${NO_EMAIL_DOMAIN}`;
  const saved = await one(env, `UPDATE users SET email = ?, updated_at = ?
    WHERE id = ? AND role IN (${PIN_ROLES.map(() => '?').join(', ')}) AND email IS DISTINCT FROM ? RETURNING id`,
    address, nowIso(), userId, ...PIN_ROLES, address);
  return !!saved;
}

export async function followLeaderTick(env: Env, userId: string | null, isLeader: boolean): Promise<void> {
  if (!userId) return;
  await run(env, `UPDATE users u SET position_id = p.id, position = p.name, updated_at = ?
    FROM departments d JOIN positions p ON p.department_id = d.id AND lower(p.name) = ?
    WHERE u.id = ? AND d.id = u.department_id AND d.kind IN ('cleaning', 'maintenance') AND u.position_id IS DISTINCT FROM p.id`,
    nowIso(), isLeader ? LEADER_POSITION : 'staff', userId);
}

async function followLoginPosition(env: Env, userId: string, loginPosition: string): Promise<void> {
  const hrPosition = hrPositionOf(loginPosition);
  const now = nowIso();
  await run(env, `INSERT INTO employees (id, cleaner_id, technician_id, position, created_at, updated_at)
    SELECT ?, c.id, t.id, ?, ?, ? FROM users u
      LEFT JOIN cleaners c ON c.user_id = u.id AND c.employment_type = 'internal'
      LEFT JOIN technicians t ON t.user_id = u.id AND t.employment_type = 'internal'
     WHERE u.id = ? AND (c.id IS NOT NULL OR t.id IS NOT NULL)
       AND NOT EXISTS (SELECT 1 FROM employees e WHERE e.cleaner_id = c.id OR e.technician_id = t.id)`,
    crypto.randomUUID(), hrPosition, now, now, userId);
  await run(env, `UPDATE employees SET position = ?, updated_at = ?
    WHERE cleaner_id IN (SELECT id FROM cleaners WHERE user_id = ?) OR technician_id IN (SELECT id FROM technicians WHERE user_id = ?)`,
    hrPosition, now, userId, userId);
}

export async function followWorkerDetails(env: Env, userId: string | null, details: FieldDetails): Promise<void> {
  if (!userId || (details.fullName === undefined && details.phone === undefined)) return;
  await run(env, `UPDATE users SET full_name = COALESCE(?, full_name), phone = CASE WHEN ? THEN ? ELSE phone END, updated_at = ?
    WHERE id = ? AND role IN (${PIN_ROLES.map(() => '?').join(', ')})`,
    details.fullName ?? null, details.phone !== undefined, details.phone ?? null, nowIso(), userId, ...PIN_ROLES);
}

export async function followLogin(env: Env, userId: string, kind: FieldKind | null, details: FieldDetails & { isActive?: boolean; position?: string }): Promise<void> {
  const now = nowIso();
  if (details.position !== undefined) await followLoginPosition(env, userId, details.position);
  if (details.fullName !== undefined || details.phone !== undefined) {
    const detailArgs = [details.fullName ?? null, details.phone !== undefined, details.phone ?? null, now, userId];
    await run(env, 'UPDATE cleaners SET full_name = COALESCE(?, full_name), phone = CASE WHEN ? THEN ? ELSE phone END, updated_at = ? WHERE user_id = ?', ...detailArgs);
    await run(env, 'UPDATE technicians SET full_name = COALESCE(?, full_name), phone = CASE WHEN ? THEN ? ELSE phone END, updated_at = ? WHERE user_id = ?', ...detailArgs);
    await run(env, 'UPDATE renovators SET full_name = COALESCE(?, full_name), phone = CASE WHEN ? THEN ? ELSE phone END, updated_at = ? WHERE user_id = ?', ...detailArgs);
  }
  if (details.isActive === false) {
    await run(env, 'UPDATE cleaners SET is_active = 0, updated_at = ? WHERE user_id = ? AND is_active = 1', now, userId);
    await run(env, 'UPDATE technicians SET is_active = 0, updated_at = ? WHERE user_id = ? AND is_active = 1', now, userId);
    await run(env, 'UPDATE renovators SET is_active = 0, updated_at = ? WHERE user_id = ? AND is_active = 1', now, userId);
  }
  if (details.isActive === true && !kind) {
    await run(env, `UPDATE renovators SET is_active = 1, updated_at = ? WHERE user_id = ? AND employment_type = 'internal'`, now, userId);
  }
  if (details.fullName !== undefined) {
    await run(env, `UPDATE maintenance_issues SET vendor_name = ?, updated_at = ?
      WHERE technician_id IN (SELECT id FROM technicians WHERE user_id = ?) AND state <> 'resolved'`, details.fullName, now, userId);
  }
  if (details.isActive === true && kind) {
    await run(env, `UPDATE ${ROSTER_OF_KIND[kind]} SET is_active = 1, updated_at = ? WHERE user_id = ? AND employment_type = 'internal'`, now, userId);
  }
  if (details.isActive === false) await revokeSessions(env, userId);
}

/** Cleaners and technicians are managed on HR > Employees only, so a worker switched off there (or changed to an outside
 *  company, which keeps the link) loses their field-app login at once, and switched back on gets it back. An office
 *  login linked to a technician entry is never touched: only a cleaner or technician login follows its entry.
 *  A login shared by a cleaner and a technician entry stays on while either is on: switching one department off must not
 *  lock the person out of the other (the caller has already saved its own entry, so it reads as off here).
 *  Answers whether the login changed, for the entry's audit row. */
export async function followWorker(env: Env, userId: string | null, active: boolean): Promise<boolean> {
  if (!userId) return false;
  if (!active && await one(env, `
    SELECT 1 AS x FROM cleaners WHERE user_id = ? AND employment_type = 'internal' AND is_active = 1
    UNION ALL SELECT 1 FROM technicians WHERE user_id = ? AND employment_type = 'internal' AND is_active = 1 LIMIT 1`, userId, userId)) return false;
  const u = await one<{ role: string; is_active: number }>(env, 'SELECT role, is_active FROM users WHERE id = ?', userId);
  if (!u || !PIN_ROLES.includes(u.role) || !!u.is_active === active) return false;
  await run(env, 'UPDATE users SET is_active = ?, updated_at = ? WHERE id = ?', active ? 1 : 0, nowIso(), userId);
  if (!active) await revokeSessions(env, userId);
  return true;
}

export async function moveLoginToRenovation(env: Env, userId: string): Promise<boolean> {
  const moved = await one(env, `
    UPDATE users SET role = 'renovator', department_id = NULL, department = NULL, position_id = NULL, position = NULL, is_active = 1, updated_at = ?
    WHERE id = ? AND role IN (${PIN_ROLES.map(() => '?').join(', ')})
    RETURNING id`, nowIso(), userId, ...PIN_ROLES);
  if (moved) await revokeSessions(env, userId);
  return !!moved;
}

export async function followDepartment(env: Env, userId: string | null): Promise<FieldKind | null> {
  if (!userId) return null;
  const roster = await one<{ cleaning: boolean; maintenance: boolean }>(env, `SELECT
    EXISTS (SELECT 1 FROM cleaners WHERE user_id = ? AND employment_type = 'internal' AND is_active = 1) AS cleaning,
    EXISTS (SELECT 1 FROM technicians WHERE user_id = ? AND employment_type = 'internal' AND is_active = 1) AS maintenance`, userId, userId);
  if (!roster || roster.cleaning === roster.maintenance) return null;
  const kind: FieldKind = roster.cleaning ? 'cleaning' : 'maintenance';
  const role = roleForKind(kind);
  const moved = await one(env, `
    UPDATE users u SET role = ?, department_id = d.id, department = d.name, position_id = p.id, position = p.name, updated_at = ?
    FROM departments d LEFT JOIN LATERAL (SELECT id, name FROM positions WHERE department_id = d.id ORDER BY sort, lower(name) LIMIT 1) p ON true
    WHERE u.id = ? AND u.role IN (${PIN_ROLES.map(() => '?').join(', ')})
      AND d.id = (SELECT id FROM departments WHERE kind = ? ORDER BY sort, name LIMIT 1)
      AND (u.role <> ? OR NOT EXISTS (SELECT 1 FROM departments held WHERE held.id = u.department_id AND held.kind = ?))
    RETURNING u.id`, role, nowIso(), userId, ...PIN_ROLES, kind, role, kind);
  return moved ? kind : null;
}
