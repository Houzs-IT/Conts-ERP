// The staff rows the store review copy of the engine needs (written by scripts/review-engine/seed.mjs): the engine
// finds a claimant in public.conts_staff, a view over pos.users, by the same id and email the app signs in with. All invented. No row here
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
