import { tellConnect } from '../../_lib/connectNotify';
import { type Env, all, one, run, json, fail, audit, nowIso, transaction } from '../../_lib/db';
import { requireSession, isFieldRole, cancelResetLinks, revokeSessions } from '../../_lib/auth';
import { hasRealEmail, isRenovationWorkerPosition } from '../../_lib/fieldPin';
import { notify } from '../../_lib/notify';
import { checkPhone } from '../../_lib/validate';
import { forgetRules, isFieldKind, isSide, roleForKind, sideFits, userRolesReady } from '../../_lib/access';
import { loadDepartment, otherManagers, parseExtraPositions, THEIR_OWN_PLACE } from '../../_lib/accessRules';
import { followLogin } from '../../_lib/fieldAccess';
import { endEngineAccess, pushEngineRights, renameEngineAccount, roleMayUseEngine } from '../../_lib/engineAccessEnd';

interface Before {
  role: string; is_active: number; manager_id: string | null; full_name: string; email: string; phone: string | null;
  department_id: string | null; position_id: string | null; department: string | null; position: string | null; side: string;
}

export const onRequestPatch: PagesFunction<Env> = async ({ request, env, params, waitUntil }) => {
  const { session, response } = await requireSession(request, env);
  if (!session) return response!;
  if (session.role !== 'management') return fail('FORBIDDEN', 'Only management can change user accounts.', 403);

  const id = String(params.id);
  const b = await request.json<{ isActive?: boolean; managerId?: string | null; fullName?: string; email?: string; phone?: string | null; side?: unknown; departmentId?: unknown; positionId?: unknown; extraPositionIds?: unknown }>().catch(() => null);
  if (!b) return fail('VALIDATION', 'Nothing to change.', 422);
  if (id === session.userId && b.isActive === false) return fail('SELF_LOCKOUT', 'You cannot deactivate your own account.', 422);
  if (b.managerId && b.managerId === id) return fail('VALIDATION', 'Nobody can report to themselves.', 422, { managerId: 'Pick someone else.' });

  const fields: Record<string, string> = {};
  if (b.fullName !== undefined && !b.fullName.trim()) fields.fullName = 'Enter a name.';
  if (b.email !== undefined && !String(b.email).trim().includes('@')) fields.email = 'Enter a valid email address.';
  checkPhone(fields, 'phone', b.phone);
  if (b.departmentId !== undefined && (typeof b.departmentId !== 'string' || !b.departmentId)) fields.departmentId = 'Choose a department.';
  if (b.positionId !== undefined && b.positionId !== null && typeof b.positionId !== 'string') fields.positionId = 'Choose a position from the list.';
  if (b.side !== undefined && !isSide(b.side)) fields.side = 'Choose The Conts, Dream Crafter or Both.';
  const extras = b.extraPositionIds === undefined ? null : parseExtraPositions(b.extraPositionIds);
  if (extras && !extras.ok) fields.extraPositionIds = extras.message;
  if (Object.keys(fields).length) return fail('VALIDATION', 'Check the account details.', 422, fields);

  const before = await one<Before>(env, 'SELECT role, is_active, manager_id, full_name, email, phone, department_id, position_id, department, position, side FROM users WHERE id = ?', id);
  if (!before) return fail('NOT_FOUND', 'That account no longer exists.', 404);
  const isEmailChange = b.email !== undefined && b.email.trim().toLowerCase() !== before.email.toLowerCase();
  // The sign-in email receives the reset link, so changing it is a way into the account: never on another management
  // account, as with a reset link (users/[id]/reset-link.ts; owner, 24 Nov 2026).
  if (isEmailChange && before.role === 'management' && id !== session.userId) {
    return fail('FORBIDDEN', 'You cannot change the sign-in email of another management account.', 403, { email: 'Only they can change this.' });
  }
  // An owner's email lives on the owner record too (statements go there), and only the owner's profile updates both.
  if (isEmailChange && before.role === 'owner') {
    return fail('VALIDATION', 'Change an owner\'s email on their profile under Owners, so their statements follow it.', 422, { email: 'Change it under Owners.' });
  }
  const isFieldLogin = isFieldRole(before.role);
  if (isFieldLogin && (b.email !== undefined || b.side !== undefined || b.extraPositionIds !== undefined
      || (b.departmentId !== undefined && b.departmentId !== before.department_id))) {
    return fail('VALIDATION', 'A cleaner or technician keeps their department and signs in with a phone PIN. Change their name, phone, position or on/off here.', 422);
  }
  if (b.managerId && !(await one(env, 'SELECT 1 AS x FROM users WHERE id = ?', b.managerId))) return fail('VALIDATION', 'That manager does not exist.', 422, { managerId: 'Pick a manager from the list.' });
  if (b.email !== undefined && b.email.trim().toLowerCase() !== before.email.toLowerCase()
      && await one(env, 'SELECT 1 AS x FROM users WHERE lower(email) = lower(?) AND id != ?', b.email.trim(), id)) {
    return fail('DUPLICATE', 'Another account already uses that email address.', 409, { email: 'Already in use.' });
  }

  // Department and position. Owners have none: their login comes from the owner's record.
  const jobTouched = b.departmentId !== undefined || b.positionId !== undefined || b.side !== undefined;
  let job: { departmentId: string; positionId: string | null; department: string; position: string | null; side: string; role: string; moved: boolean } | null = null;
  if (jobTouched) {
    if (before.role === 'owner') return fail('VALIDATION', 'An owner login has no department.', 422, { departmentId: 'Owners are managed under Owners.' });
    const departmentId = typeof b.departmentId === 'string' ? b.departmentId : before.department_id;
    const department = departmentId ? await loadDepartment(env, departmentId) : null;
    if (!department) return fail('VALIDATION', 'That department does not exist.', 422, { departmentId: 'Choose a department from the list.' });
    const moved = department.id !== before.department_id;
    if (moved && isFieldKind(department.kind)) return fail('VALIDATION', 'Cleaners and technicians are added on HR > Employees.', 422, { departmentId: 'Add cleaners and technicians on HR > Employees.' });
    if (isSide(b.side) && !sideFits(department.side, b.side)) return fail('VALIDATION', `${department.name} works on one side only.`, 422, { departmentId: `${department.name} is not on that side.` });
    const chosen = isSide(b.side) ? b.side : isSide(before.side) ? before.side : 'both';
    const side = department.side === 'both' ? chosen : department.side;
    const wanted = b.positionId !== undefined ? (typeof b.positionId === 'string' && b.positionId ? b.positionId : null) : (moved ? null : before.position_id);
    const position = wanted ? department.positions.find(p => p.id === wanted) ?? null : null;
    if (wanted && !position) return fail('VALIDATION', 'That position is not in the department.', 422, { positionId: 'Choose a position of this department.' });
    if (!isFieldLogin && isRenovationWorkerPosition(position?.name)) return fail('VALIDATION', 'Renovation workers sign in on the phone app and are added on HR > Employees.', 422, { positionId: 'Add Renovation workers on HR > Employees.' });
    // The hidden role is worked out from the department's kind on every save, so an old account cannot drift from it.
    job = { departmentId: department.id, positionId: position?.id ?? null, department: department.name, position: position?.name ?? null, side, role: before.role === 'renovator' ? 'renovator' : roleForKind(department.kind), moved };
  }

  if (job && before.role === 'management' && id !== session.userId && !before.email.toLowerCase().endsWith('@staging.invalid')
    && (job.departmentId !== before.department_id || job.positionId !== before.position_id || job.role !== before.role)) {
    return fail('FORBIDDEN', THEIR_OWN_PLACE, 403, { departmentId: 'Only they can change this.' });
  }

  // Extra roles: only a desk (staff) account holds them, and only desk positions; Management is Full already.
  let extraRoles: { before: string[]; after: string[] } | null = null;
  // Made management, a person needs no extra roles (Full everywhere): they go whether or not the body lists them.
  const becomesManagement = job?.role === 'management' && before.role !== 'management';
  if (becomesManagement && !extras && await userRolesReady(env)) {
    const current = await all<{ position_id: string }>(env, 'SELECT position_id FROM user_roles WHERE user_id = ? ORDER BY position_id', id);
    if (current.length) extraRoles = { before: current.map(r => r.position_id), after: [] };
  }
  if (extras?.ok) {
    if (!(await userRolesReady(env))) return fail('NOT_READY', 'Extra positions need a system update from IT first.', 409);
    const role = job?.role ?? before.role;
    if (extras.value.length && (role === 'management' || role === 'owner')) {
      return fail('VALIDATION', 'Only desk staff can hold extra positions. Management has full access already.', 422, { extraPositionIds: 'Not for this account.' });
    }
    const found = extras.value.length
      ? await all<{ id: string; kind: string }>(env,
        `SELECT p.id, d.kind FROM positions p JOIN departments d ON d.id = p.department_id WHERE p.id IN (${extras.value.map(() => '?').join(', ')})`, ...extras.value)
      : [];
    if (found.length !== extras.value.length || found.some(p => p.kind !== 'staff')) {
      return fail('VALIDATION', 'Extra positions must be desk positions from the list.', 422, { extraPositionIds: 'Choose desk positions only.' });
    }
    const mainPosition = job ? job.positionId : before.position_id;
    const current = await all<{ position_id: string }>(env, 'SELECT position_id FROM user_roles WHERE user_id = ? ORDER BY position_id', id);
    extraRoles = { before: current.map(r => r.position_id), after: extras.value.filter(p => p !== mainPosition).sort() };
  }

  const losesAdmin = before.role === 'management' && before.is_active === 1 && ((job !== null && job.role !== 'management') || b.isActive === false);
  // A View as test account is not an administrator, so changing one never needs the check.
  if (losesAdmin && !before.email.toLowerCase().endsWith('@staging.invalid')) {
    if (await otherManagers(env, { userId: id }) === 0) return fail('LAST_ADMIN', 'There must always be at least one active management account.', 409);
  }

  await transaction(env, async tx => {
    await run(tx, `
      UPDATE users SET is_active = COALESCE(?, is_active), manager_id = CASE WHEN ? THEN ? ELSE manager_id END,
        full_name = COALESCE(?, full_name), email = COALESCE(?, email), phone = CASE WHEN ? THEN ? ELSE phone END, updated_at = ? WHERE id = ?`,
      b.isActive === undefined ? null : (b.isActive ? 1 : 0), b.managerId !== undefined, b.managerId ?? null,
      b.fullName?.trim() || null, b.email?.trim().toLowerCase() || null, b.phone !== undefined, b.phone?.trim() || null, nowIso(), id);
    // The text department and position stay in step with the names: the engine's pickers read them.
    if (job) {
      await run(tx, 'UPDATE users SET department_id = ?, position_id = ?, department = ?, position = ?, side = ?, role = ? WHERE id = ?',
        job.departmentId, job.positionId, job.department, job.position, job.side, job.role, id);
    }
    if (isFieldLogin) {
      const fieldDepartment = before.department_id ? await loadDepartment(tx, before.department_id) : null;
      const kind = fieldDepartment?.kind === 'cleaning' || fieldDepartment?.kind === 'maintenance' ? fieldDepartment.kind : null;
      await followLogin(tx, id, kind, {
        fullName: b.fullName?.trim() || undefined,
        phone: b.phone === undefined ? undefined : b.phone?.trim() || null,
        isActive: b.isActive === undefined || b.isActive === !!before.is_active ? undefined : b.isActive,
        position: job && job.positionId !== before.position_id ? job.position ?? '' : undefined,
      });
    }
    if (extraRoles) {
      await run(tx, 'DELETE FROM user_roles WHERE user_id = ?', id);
      if (extraRoles.after.length) {
        await run(tx, `INSERT INTO user_roles (user_id, position_id, assigned_by) VALUES ${extraRoles.after.map(() => '(?, ?, ?)').join(', ')}`,
          ...extraRoles.after.flatMap(positionId => [id, positionId, session.userId]));
      }
    }
    await audit(tx, {
      actorId: session.userId, actorLabel: session.fullName, action: 'user.update', entityTable: 'users', entityId: id,
      before: {
        role: before.role, isActive: !!before.is_active, managerId: before.manager_id, fullName: before.full_name, email: before.email, phone: before.phone,
        departmentId: before.department_id, positionId: before.position_id, department: before.department ?? null, position: before.position ?? null, side: before.side,
        ...(extraRoles ? { extraPositionIds: extraRoles.before } : {}),
      },
      after: {
        role: job?.role ?? before.role, isActive: b.isActive ?? !!before.is_active, managerId: b.managerId === undefined ? before.manager_id : b.managerId,
        fullName: b.fullName ?? before.full_name, email: b.email !== undefined ? b.email.trim().toLowerCase() : before.email, phone: b.phone === undefined ? before.phone : b.phone,
        departmentId: job?.departmentId ?? before.department_id, positionId: job ? job.positionId : before.position_id,
        department: job?.department ?? before.department ?? null, position: job ? job.position : before.position ?? null, side: job?.side ?? before.side,
        ...(extraRoles ? { extraPositionIds: extraRoles.after } : {}),
      },
    });
  });
  if (job || extraRoles) forgetRules();
  if (isEmailChange) await cancelResetLinks(env, id);
  // The old address is told, so a change nobody asked for is noticed. The mail does not say the new one.
  if (isEmailChange && hasRealEmail(before.email)) {
    await notify(env, {
      template: 'account.email_changed', recipient: before.email, channel: 'email', subject: 'Your Conts ERP sign-in email was changed',
      body: 'The email you use to sign in to Conts ERP was changed just now, and this address no longer opens it. If you did not ask for this, tell management.',
      entityTable: 'users', entityId: id, idempotencyKey: crypto.randomUUID(), urgent: true,
    }).catch(() => {});
  }
  // Switched off: every sign-in and AI app connection ends for good, so switching back on revives none of them.
  if (b.isActive === false && before.is_active) await revokeSessions(env, id);
  if (b.isActive === false && before.is_active) tellConnect({ env, request, waitUntil }, before);
  // Switched off, or moved to a role with no supply chain: their engine sessions end now (DC-02), after the commit
  // because it waits on the engine. The email and role as they were name the engine account.
  const hadEngine = !!before.is_active && roleMayUseEngine(before.role);
  const hasEngine = (b.isActive ?? !!before.is_active) && roleMayUseEngine(job?.role ?? before.role);
  const email = isEmailChange ? b.email!.trim().toLowerCase() : before.email;
  if (isEmailChange) await renameEngineAccount(env, id, { email: before.email, newEmail: email, role: before.role });
  if (hadEngine && !hasEngine) await endEngineAccess(env, id, { email, role: before.role });
  else if (hasEngine && (job || extraRoles)) await pushEngineRights(env, [id]);
  return json({ ok: true });
};

/** DELETE /api/users/:id: "Cancel invitation". Only an account that has never signed in, so there is nothing of the
 *  person's to lose; anything used is switched off instead. The email is free to invite again. */
export const onRequestDelete: PagesFunction<Env> = async ({ request, env, params, waitUntil }) => {
  const { session, response } = await requireSession(request, env);
  if (!session) return response!;
  if (session.role !== 'management') return fail('FORBIDDEN', 'Only management can change user accounts.', 403);

  const id = String(params.id);
  const user = await one<{ email: string; full_name: string; role: string; must_change_password: number | boolean; last_login_at: string | null }>(env,
    'SELECT email, full_name, role, must_change_password, last_login_at FROM users WHERE id = ?', id);
  if (!user) return fail('NOT_FOUND', 'That account no longer exists.', 404);
  const alreadyUsed = () => fail('ALREADY_USED', 'This person has already signed in, so there is no invitation to cancel. Switch the account off instead.', 409);
  if (user.last_login_at || !user.must_change_password) return alreadyUsed();
  if (isFieldRole(user.role)) return fail('VALIDATION', 'Cleaners and technicians are managed on HR > Employees. Switch the account off instead.', 422);

  try {
    const cancelled = await transaction(env, async tx => {
      // Locks the row: they may be signing in for the first time at this very moment.
      if (!(await one<{ id: string }>(tx, 'SELECT id FROM users WHERE id = ? AND last_login_at IS NULL FOR UPDATE', id))) return false;
      await run(tx, 'UPDATE owners SET user_id = NULL WHERE user_id = ?', id);
      await run(tx, 'DELETE FROM users WHERE id = ?', id);
      await audit(tx, { actorId: session.userId, actorLabel: session.fullName, action: 'user.cancel_invite', entityTable: 'users', entityId: id,
        before: { email: user.email, fullName: user.full_name, role: user.role } });
      return true;
    });
    if (!cancelled) return alreadyUsed();
    tellConnect({ env, request, waitUntil }, user);
  } catch (e) {
    // Something already names this account (a job assigned to them, say): keep it.
    if ((e as { code?: string }).code !== '23503') throw e;
    return fail('IN_USE', 'Other records already use this account, so it cannot be removed. Switch it off instead.', 409);
  }
  forgetRules();
  return json({ ok: true });
};
