import { type Env, all, one, run, json, fail, audit, nowIso, transaction } from '../../_lib/db';
import { endEngineAccess, pushEngineRights, roleMayUseEngine } from '../../_lib/engineAccessEnd';
import { requireSession } from '../../_lib/auth';
import { isFieldKind, isKind, isSide, roleForKind, forgetRules, userRolesReady } from '../../_lib/access';
import { PIN_ROLES } from '../../_lib/fieldPin';

/* A phone login (cleaner, technician, renovation worker) keeps its role whatever its department does: HR's lists own
   it, and an office role on it locks the person out, since the phone door takes field roles only and the office door
   needs a real email (EMP-026, Dec 2026). */
const NOT_PHONE_LOGIN = `role NOT IN (${PIN_ROLES.map(r => `'${r}'`).join(', ')})`;
import { type Department, type Position, IN_DEPARTMENT, cleanName, isRecord, isSort, isUniqueViolation, loadDepartment, managersIn, otherManagers, otherManagersHere, parseDepartmentMove, THEIR_OWN_PLACE } from '../../_lib/accessRules';

/** PATCH /api/departments/:id { name?, kind?, side?, sort? } -> { department }. Management only. A new name, kind or
 *  side is carried to every member in the same request: the text department, the hidden role, the side. */
export const onRequestPatch: PagesFunction<Env> = async ({ request, env, params }) => {
  const { session, response } = await requireSession(request, env);
  if (!session) return response;
  if (session.role !== 'management') return fail('FORBIDDEN', 'Only management can change departments.', 403);

  const id = String(params.id);
  const b: unknown = await request.json().catch(() => null);
  const body = isRecord(b) ? b : {};
  const fields: Record<string, string> = {};
  const name = body.name === undefined ? undefined : cleanName(body.name);
  if (name === null) fields.name = 'Enter a name of 80 characters at most.';
  if (body.kind !== undefined && !isKind(body.kind)) fields.kind = 'Choose a kind.';
  if (body.side !== undefined && !isSide(body.side)) fields.side = 'Choose The Conts, Dream Crafter or both.';
  if (body.sort !== undefined && !isSort(body.sort)) fields.sort = 'Enter a whole number.';
  if (Object.keys(fields).length) return fail('VALIDATION', 'Check the department details.', 400, fields);
  const kind = isKind(body.kind) ? body.kind : undefined;
  const side = isSide(body.side) ? body.side : undefined;
  const sort = isSort(body.sort) ? body.sort : undefined;
  if (name === undefined && kind === undefined && side === undefined && sort === undefined) return fail('VALIDATION', 'Nothing to change.', 400);

  const cur = await loadDepartment(env, id);
  if (!cur) return fail('NOT_FOUND', 'That department no longer exists.', 404);
  // A kind change re-roles every member, so it would turn office staff into field logins or the reverse.
  if (kind !== undefined && kind !== cur.kind && (isFieldKind(kind) || isFieldKind(cur.kind))) {
    return fail('VALIDATION', 'Cleaners and technicians are added on HR > Employees.', 422, { kind: 'Cleaning and Maintenance cannot be changed to or from here.' });
  }

  // The people in it get the role their department's kind gives, so a department that stops being management must not
  // take the last management accounts with it.
  if (roleForKind(kind ?? cur.kind) !== 'management' && await managersIn(env, id) > 0 && await otherManagers(env, { departmentId: id }) === 0) {
    return fail('LAST_ADMIN', 'There must always be at least one active management account.', 409);
  }

  if (kind !== undefined && kind !== cur.kind && cur.kind === 'management' && await otherManagersHere(env, 'department_id', id, session.userId) > 0) {
    return fail('FORBIDDEN', THEIR_OWN_PLACE, 403, { kind: 'Other management accounts are in this department.' });
  }

  const rolesReady = await userRolesReady(env);
  // Who is in it before the save re-roles them, so anyone who loses the supply chain can be signed out of it after.
  const members = await all<Member>(env, 'SELECT id, email, role, is_active FROM users WHERE department_id = ?', id);
  try {
    await transaction(env, async tx => {
      await run(tx, `UPDATE departments SET name = COALESCE(?, name), kind = COALESCE(?, kind), side = COALESCE(?, side), sort = COALESCE(?, sort), updated_at = ? WHERE id = ?`,
        name ?? null, kind ?? null, side ?? null, sort ?? null, nowIso(), id);
      if (name && name !== cur.name) await run(tx, 'UPDATE users SET department = ? WHERE department_id = ?', name, id);
      // Extra roles (migration 0349) are desk roles held by desk staff: a department turned into Management drops the
      // extra roles in its positions, and its own people (now management, Full everywhere) drop theirs.
      if (kind !== undefined && kind !== cur.kind && cur.kind === 'staff' && rolesReady) {
        await run(tx, `DELETE FROM user_roles WHERE position_id IN (SELECT id FROM positions WHERE department_id = ?)
                          OR user_id IN (SELECT id FROM users WHERE department_id = ?)`, id, id);
      }
      // Every save brings the members' hidden role back in line with the kind, so an old account cannot drift from it.
      // Owners have no department and are never touched.
      // Another management account's role is not rewritten by an ordinary save: only a kind change does that, refused above.
      await run(tx, `UPDATE users SET role = ? WHERE department_id = ? AND role <> 'owner' AND role <> ? AND ${NOT_PHONE_LOGIN}
          AND (role <> 'management' OR id = ? OR ? = 1)`, roleForKind(kind ?? cur.kind), id, roleForKind(kind ?? cur.kind), session.userId, kind !== undefined && kind !== cur.kind ? 1 : 0);
      // A department on one side puts its people there; made 'both', each person's own Works on choice stands again.
      if (side && side !== cur.side && side !== 'both') await run(tx, 'UPDATE users SET side = ? WHERE department_id = ?', side, id);
      await audit(tx, {
        actorId: session.userId, actorLabel: session.fullName, action: 'department.update', entityTable: 'departments', entityId: id,
        before: { name: cur.name, kind: cur.kind, side: cur.side, sort: cur.sort },
        after: { name: name ?? cur.name, kind: kind ?? cur.kind, side: side ?? cur.side, sort: sort ?? cur.sort },
      });
    });
  } catch (e) {
    if (isUniqueViolation(e)) return fail('VALIDATION', 'A department with that name already exists.', 400, { name: 'Already used.' });
    throw e;
  }
  if (kind !== undefined && kind !== cur.kind) forgetRules();
  await endEngineForLost(env, members, roleForKind(kind ?? cur.kind));
  if ((kind !== undefined && kind !== cur.kind) || (side !== undefined && side !== cur.side)) await pushEngineRights(env);
  return json({ department: await loadDepartment(env, id) });
};

/** DELETE /api/departments/:id { moveTo?: { departmentId, positionId } } -> { ok, moved }. Management only.
 *  People in it go to `moveTo` first (department, position, the text names, the hidden role and the side all follow
 *  the new department), then the department goes with its positions and their rules. Without `moveTo` a department with
 *  people is refused with 409 HAS_PEOPLE. The management department cannot be deleted. */
export const onRequestDelete: PagesFunction<Env> = async ({ request, env, params }) => {
  const { session, response } = await requireSession(request, env);
  if (!session) return response;
  if (session.role !== 'management') return fail('FORBIDDEN', 'Only management can delete departments.', 403);

  const id = String(params.id);
  const cur = await loadDepartment(env, id);
  if (!cur) return fail('NOT_FOUND', 'That department no longer exists.', 404);
  if (cur.kind === 'management') return fail('VALIDATION', 'The management department cannot be deleted.', 400);
  if (isFieldKind(cur.kind)) return fail('VALIDATION', 'Cleaning and Maintenance hold the cleaner and technician logins and cannot be deleted here.', 400);

  const parsed = parseDepartmentMove(await request.json().catch(() => null));
  if (!parsed.ok) return fail('VALIDATION', parsed.message, 400);
  const move = parsed.value;

  const inside = IN_DEPARTMENT;
  const people = await one<{ n: number }>(env, `SELECT count(*) AS n FROM users WHERE ${inside}`, id, id);
  const count = Number(people?.n ?? 0);
  if (count > 0 && !move) {
    return json({ error: { code: 'HAS_PEOPLE', message: `${count} ${count === 1 ? 'person is' : 'people are'} in this department. Choose where to move them.`, count } }, 409);
  }

  let target: Department | null = null;
  let targetPosition: Position | null = null;
  if (move) {
    target = await loadDepartment(env, move.departmentId);
    // Management means Full access everywhere, so nobody is moved in by a delete. It is a per-person choice on the user form.
    if (target?.kind === 'management') {
      return fail('VALIDATION', 'Moving people into Management gives them Full access. Do that for each person on the user form instead.', 400,
        { moveTo: 'Choose a department other than Management.' });
    }
    if (target && isFieldKind(target.kind)) {
      return fail('VALIDATION', 'Cleaners and technicians are added on HR > Employees.', 422, { moveTo: 'Choose an office department.' });
    }
  }
  if (count > 0 && move) {
    if (!target || target.id === id) return fail('VALIDATION', 'Pick another department to move people to.', 400);
    if (move.positionId) {
      targetPosition = target.positions.find(p => p.id === move.positionId) ?? null;
      if (!targetPosition) return fail('VALIDATION', 'That position is not in the department you chose.', 400);
    }
  }

  const moveTarget = count > 0 ? target : null;
  // The people leave this department, and a move gives them a staff role: never the last management accounts.
  if (moveTarget && await managersIn(env, id) > 0 && await otherManagers(env, { departmentId: id }) === 0) {
    return fail('LAST_ADMIN', 'There must always be at least one active management account.', 409);
  }
  if (moveTarget && await otherManagersHere(env, 'department_id', id, session.userId) > 0) {
    return fail('FORBIDDEN', THEIR_OWN_PLACE, 403);
  }
  const movers = moveTarget ? await all<Member>(env, `SELECT id, email, role, is_active FROM users WHERE ${inside}`, id, id) : [];
  await transaction(env, async tx => {
    if (moveTarget) {
      // Side as sideSql reads it: a one-sided target puts them there; a target on both sides keeps each person's own choice.
      await run(tx, `UPDATE users SET department_id = ?, position_id = ?, department = ?, position = ?,
          role = CASE WHEN ${NOT_PHONE_LOGIN} THEN ? ELSE role END,
          side = CASE WHEN ? IN ('conts', 'dream_crafter') THEN ? ELSE side END, updated_at = ? WHERE ${inside}`,
        moveTarget.id, targetPosition?.id ?? null, moveTarget.name, targetPosition?.name ?? null, roleForKind(moveTarget.kind), moveTarget.side, moveTarget.side, nowIso(), id, id);
    }
    await run(tx, `DELETE FROM access_rules WHERE scope = 'department' AND scope_id = ?`, id);
    await run(tx, `DELETE FROM access_rules WHERE scope = 'position' AND scope_id IN (SELECT id FROM positions WHERE department_id = ?)`, id);
    await run(tx, 'DELETE FROM departments WHERE id = ?', id); // its positions go with it (ON DELETE CASCADE)
    await audit(tx, {
      actorId: session.userId, actorLabel: session.fullName, action: 'department.delete', entityTable: 'departments', entityId: id,
      before: { name: cur.name, kind: cur.kind, side: cur.side, positions: cur.positions.map(p => p.name) },
      after: moveTarget ? { movedTo: { department: moveTarget.name, position: targetPosition?.name ?? null }, moved: count } : { moved: 0 },
    });
  });
  forgetRules();
  if (moveTarget) await endEngineForLost(env, movers, roleForKind(moveTarget.kind));
  await pushEngineRights(env);
  return json({ ok: true, moved: count });
};

type Member = { id: string; email: string | null; role: string; is_active: number | boolean };

/** After a department save has committed: everyone in `members` (read before the save) whose new role never reaches
 *  the supply chain engine, but whose old one did, has their engine sessions ended (DC-02). Owners are never re-roled. */
async function endEngineForLost(env: Env, members: Member[], newRole: string): Promise<void> {
  if (roleMayUseEngine(newRole)) return;
  for (const m of members) {
    if (m.role === 'owner' || !m.is_active || !roleMayUseEngine(m.role)) continue;
    await endEngineAccess(env, m.id, { email: m.email, role: m.role });
  }
}
