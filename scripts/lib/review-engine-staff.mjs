// The staff rows the store review copy of the engine needs (engine/backend/src/review): the engine finds a claimant in
// public.conts_staff, a view over pos.users, by the same id and email the app signs in with. All invented. No row here
// can be signed in to: the reviewers sign in to the app, never to the copy.
import { OFFICE, CLEANER, TECHNICIAN, NOT_SET } from './review-seed.mjs';

/** `department` is one the migrations create (0145). */
export function engineStaffRows(now = new Date().toISOString()) {
  const account = (who, role, department) => ({
    id: who.id, email: who.email, full_name: who.name, password_hash: NOT_SET, role, is_active: 1,
    department, created_at: now, updated_at: now,
  });
  return [
    account(OFFICE, 'management', 'Management'),
    account(CLEANER, 'housekeeper', 'Cleaning'),
    account(TECHNICIAN, 'technician', 'Maintenance'),
  ];
}

/** Writes them into the copy's database (schema pos) once its migrations have run, leaving rows already there. */
export async function seedEngineStaff(tx, now) {
  for (const row of engineStaffRows(now)) {
    await tx`insert into pos.users ${tx(row)} on conflict (id) do nothing`;
    await tx`update pos.users u set department_id = d.id from pos.departments d where u.id = ${row.id} and d.name = u.department`;
  }
}
