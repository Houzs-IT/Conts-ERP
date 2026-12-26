import { startTempPassword } from '../../_lib/tempPassword';
import { type Env, all, one, run, json, fail, audit, nowIso } from '../../_lib/db';
import { requireSession, hashPassword } from '../../_lib/auth';
import { notify } from '../../_lib/notify';
import { INVITE_SENT_SQL, buildInviteEmail, signInUrlFor } from '../../_lib/inviteMail';
import { twoFactorTables } from '../../_lib/twoFactor';
import { userJobReady } from '../../_lib/userJob';
import { hasEmployeeIds, isRenovationWorkerPosition } from '../../_lib/fieldPin';
import { userSideReady } from '../../_lib/userSide';
import { isFieldKind, isSide, maySee, needsPosition, roleForKind, sideFits, userRolesReady } from '../../_lib/access';
import { addFieldPerson } from '../../_lib/fieldAccess';
import { checkPhone } from '../../_lib/validate';
import { isRecord, loadDepartment } from '../../_lib/accessRules';

const MANAGE = ['management'];

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const { session, response } = await requireSession(request, env);
  if (!session) return response!;
  // The Users area level decides; where management chose none for this account, only management reads the list.
  if (!maySee(session, ['management'])) return fail('FORBIDDEN', 'User accounts are managed by administrators.', 403);

  const [totp, job, emp, side, roles] = await Promise.all([twoFactorTables(env), userJobReady(env), hasEmployeeIds(env), userSideReady(env), userRolesReady(env)]);
  // Extra roles (migration 0349): each person's other positions, main one first on the screen.
  const extraRows = roles
    ? await all<{ user_id: string; position_id: string; department_id: string }>(env,
      'SELECT r.user_id, r.position_id, p.department_id FROM user_roles r JOIN positions p ON p.id = r.position_id ORDER BY r.assigned_at, r.position_id')
    : [];
  const extraOf = new Map<string, { positionId: string; departmentId: string }[]>();
  for (const r of extraRows) extraOf.set(r.user_id, [...(extraOf.get(r.user_id) ?? []), { positionId: r.position_id, departmentId: r.department_id }]);
  // The position and department by their ids, as Permissions files people (walk W8-22: a person whose position text was
  // empty read "No position" here and "Sales Executive" there). The text columns, kept for the engine's pickers, only
  // fill in for an account placed before the managed list.
  const placeName = (table: 'positions' | 'departments', idColumn: string, text: string) =>
    `${job ? 'COALESCE(' : '('}(SELECT x.name FROM ${table} x WHERE x.id = users.${idColumn})${job ? `, users."${text}"` : ''}) AS "${text}"`;
  const rows = await all<any>(env, `
    SELECT id, full_name, email, phone, ${emp ? 'employee_id' : 'NULL AS employee_id'}, ${placeName('departments', 'department_id', 'department')}, ${placeName('positions', 'position_id', 'position')}, ${side ? 'side' : "'both' AS side"}, role, department_id, position_id, manager_id, is_active, must_change_password, last_login_at, locale, created_at,
      COALESCE(locked_until::timestamptz > now(), false) AS is_locked, ${totp ? 'totp_enabled_at IS NOT NULL' : 'false'} AS two_step,
      (SELECT max(a.occurred_at) FROM audit_log a WHERE a.entity_table = 'users' AND a.entity_id = users.id
         AND a.action IN ('user.invite', 'user.resend_invite')) AS last_invited_at,
      ${INVITE_SENT_SQL('users.id')} AS invite_sent_at
    FROM users ORDER BY role, full_name`);
  return json({
    generatedAt: nowIso(),
    jobFields: job,
    sideField: side,
    rolesField: roles,
    data: rows.map(r => ({
      id: r.id, fullName: r.full_name, email: r.email, employeeId: r.employee_id ?? null, phone: r.phone ?? null, department: r.department ?? null, position: r.position ?? null, side: isSide(r.side) ? r.side : 'both', departmentId: r.department_id ?? null, positionId: r.position_id ?? null, extraRoles: extraOf.get(r.id) ?? [], role: r.role, managerId: r.manager_id,
      isActive: !!r.is_active, mustChangePassword: !!r.must_change_password, isLocked: !!r.is_locked, twoStep: !!r.two_step, lastLoginAt: r.last_login_at,
      // When the newest invitation went out; an account made before the audit trail falls back to when it was made.
      lastInvitedAt: r.last_invited_at ?? r.created_at,
      // When the newest invitation email really went out; null when it failed or has not gone yet.
      inviteSentAt: r.invite_sent_at ?? null,
      locale: r.locale, createdAt: r.created_at,
    })),
  });
};

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const { session, response } = await requireSession(request, env);
  if (!session) return response!;
  if (!MANAGE.includes(session.role)) return fail('FORBIDDEN', 'Only management can invite new users.', 403);

  const b: unknown = await request.json().catch(() => null);
  const body = isRecord(b) ? b : {};
  const { departmentId, positionId } = body;
  const side = isSide(body.side) ? body.side : null;
  const fullName = typeof body.fullName === 'string' ? body.fullName.trim() : '';
  const email = typeof body.email === 'string' ? body.email.toLowerCase().trim() : '';
  const phone = typeof body.phone === 'string' ? body.phone : null;
  const managerId = typeof body.managerId === 'string' && body.managerId ? body.managerId : null;
  const fieldDepartment = typeof departmentId === 'string' && departmentId ? await loadDepartment(env, departmentId) : null;
  if (fieldDepartment && isFieldKind(fieldDepartment.kind)) {
    const fieldErrors: Record<string, string> = {};
    if (!fullName) fieldErrors.fullName = 'A name is required.';
    checkPhone(fieldErrors, 'phone', phone);
    const fieldPosition = typeof positionId === 'string' ? fieldDepartment.positions.find(p => p.id === positionId) ?? null : null;
    if (!fieldPosition) fieldErrors.positionId = `Pick a position in ${fieldDepartment.name}.`;
    if (managerId && !(await one(env, 'SELECT 1 AS x FROM users WHERE id = ?', managerId))) fieldErrors.managerId = 'Pick a manager from the list.';
    if (Object.keys(fieldErrors).length || !fieldPosition) return fail('VALIDATION', 'Check the details.', 422, fieldErrors);
    return addFieldPerson(env, session, {
      kind: fieldDepartment.kind === 'cleaning' ? 'cleaning' : 'maintenance', fullName: fullName.slice(0, 80), phone: phone?.trim() || null,
      positionId: fieldPosition.id, positionName: fieldPosition.name, managerId,
    });
  }

  const fields: Record<string, string> = {};
  if (!email.includes('@')) fields.email = 'Enter a valid work email address.';
  if (!fullName) fields.fullName = 'A name is required.';
  if (typeof departmentId !== 'string' || !departmentId) fields.departmentId = 'Choose a department.';
  if (!side) fields.side = 'Choose The Conts, Dream Crafter or Both.';
  if (positionId !== undefined && positionId !== null && typeof positionId !== 'string') fields.positionId = 'Choose a position from the list.';
  if (Object.keys(fields).length || typeof departmentId !== 'string' || !side) return fail('VALIDATION', 'Check the invitation details.', 422, fields);

  const department = await loadDepartment(env, departmentId);
  if (!department) return fail('VALIDATION', 'That department does not exist.', 422, { departmentId: 'Choose a department from the list.' });
  if (!sideFits(department.side, side)) return fail('VALIDATION', `${department.name} works on one side only.`, 422, { departmentId: `${department.name} is not on that side.` });
  const position = typeof positionId === 'string' && positionId ? department.positions.find(p => p.id === positionId) ?? null : null;
  if (typeof positionId === 'string' && positionId && !position) return fail('VALIDATION', 'That position is not in the department.', 422, { positionId: 'Choose a position of this department.' });
  if (!position && needsPosition(department.kind)) return fail('VALIDATION', `Pick a position in ${department.name}.`, 422, { positionId: 'Pick a position.' });
  if (isRenovationWorkerPosition(position?.name)) return fail('VALIDATION', 'Renovation workers sign in on the phone app and are added on HR > Employees.', 422, { positionId: 'Add Renovation workers on HR > Employees.' });

  if (await one(env, 'SELECT 1 AS x FROM users WHERE email = ?', email)) return fail('DUPLICATE', 'An account already uses that email address.', 409, { email: 'Already in use.' });
  if (managerId && !(await one(env, 'SELECT 1 AS x FROM users WHERE id = ?', managerId))) return fail('VALIDATION', 'That manager does not exist.', 422, { managerId: 'Pick a manager from the list.' });

  // The text department and position stay in step with the names: the engine's pickers read them.
  const role = roleForKind(department.kind);
  const temp = crypto.randomUUID().slice(0, 12) + 'A1';
  const id = crypto.randomUUID(), now = nowIso();
  await run(env, `
    INSERT INTO users (id, email, full_name, phone, password_hash, role, manager_id, must_change_password, locale, is_active, created_at, updated_at,
                       department_id, position_id, department, position, side)
    VALUES (?, ?, ?, ?, ?, ?, ?, 1, 'en-MY', 1, ?, ?, ?, ?, ?, ?, ?)`,
    id, email, fullName, phone, await hashPassword(temp), role, managerId, now, now,
    department.id, position?.id ?? null, department.name, position?.name ?? null, side);
  await startTempPassword(env, id);
  await audit(env, { actorId: session.userId, actorLabel: session.fullName, action: 'user.invite', entityTable: 'users', entityId: id,
    after: { email, role, side, departmentId: department.id, positionId: position?.id ?? null, department: department.name, position: position?.name ?? null } });

  // The temporary password leaves the server here and nowhere else: never in the response, a log line or the audit entry.
  const delivery = await notify(env, {
    template: 'account.invited', recipient: email, channel: 'email', ...buildInviteEmail({ subject: 'Your Conts ERP account', opening: `${session.fullName} created an account for you.`,
      email, temporaryPassword: temp, signInUrl: signInUrlFor(request, 'staff'), audience: 'staff' }),
    entityTable: 'users', entityId: id,
    urgent: true, // an account invite is transactional — it must not wait for quiet hours to end at 08:00
  });
  return json({ id, delivery: delivery.state, reason: delivery.reason }, 201);
};
