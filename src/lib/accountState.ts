import type { Tone } from './types';

/** A person's account state, in the words of System > Users and roles: its Status column and its "7 active, 1 invited"
 *  line. System health counts its users by the same rule (walk W8-28: it read "2 active, 8 invited" beside Users and
 *  roles' 7 and 1, because it called every account that never signed in invited). Owners are portal users, never part of
 *  the staff account states. */
export interface AccountFacts { role: string; isActive: boolean; isLocked?: boolean; mustChangePassword: boolean; lastLoginAt: string | null }
export type AccountState = 'inactive' | 'locked' | 'owner_portal' | 'owner_not_signed_in' | 'invited' | 'active';

/** Invited and never signed in: a distinct state from active, since an account on a temporary password is a security item. */
export const neverSignedIn = (u: Pick<AccountFacts, 'mustChangePassword' | 'lastLoginAt'>): boolean => u.mustChangePassword && !u.lastLoginAt;

export function accountState(u: AccountFacts): AccountState {
  if (!u.isActive) return 'inactive';
  if (u.isLocked) return 'locked';
  if (u.role === 'owner') return neverSignedIn(u) ? 'owner_not_signed_in' : 'owner_portal';
  if (neverSignedIn(u)) return 'invited';
  return 'active';
}

export const ACCOUNT_STATE: Record<AccountState, { label: string; tone: Tone }> = {
  inactive: { label: 'Inactive', tone: 'neutral' },
  locked: { label: 'Locked', tone: 'critical' },
  owner_not_signed_in: { label: 'Has not signed in yet', tone: 'warning' },
  owner_portal: { label: 'Portal only', tone: 'neutral' },
  invited: { label: 'Invited', tone: 'warning' },
  active: { label: 'Active', tone: 'success' },
};

/** The account counts System health shows: active, invited and switched off by the states above, and every locked account
 *  (as the Locked tile on Users and roles counts them). */
export function accountCounts(rows: readonly AccountFacts[]): { active: number; invited: number; switchedOff: number; locked: number } {
  const n = (s: AccountState) => rows.filter(r => accountState(r) === s).length;
  return { active: n('active'), invited: n('invited'), switchedOff: n('inactive'), locked: rows.filter(r => r.isLocked).length };
}
