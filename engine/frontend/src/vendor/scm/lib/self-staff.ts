export interface SelfStaffCandidate {
  id: string;
  name?: string | null;
  email?: string | null;
  userId?: number | null;
}

export interface SelfStaffIdentity {
  userId?: number | string | null;
  email?: string | null;
  name?: string | null;
  staffId?: string | null;
  staffName?: string | null;
}

const lower = (v: string | null | undefined): string => (v ?? '').trim().toLowerCase();

export function resolveSelfStaff<T extends SelfStaffCandidate>(
  staffList: readonly T[],
  me: SelfStaffIdentity,
): T | undefined {
  const selfUserId = me.userId != null && String(me.userId).trim() !== ''
    ? Number(me.userId)
    : null;
  const byUserId = selfUserId != null && Number.isFinite(selfUserId)
    ? staffList.find((s) => s.userId != null && Number(s.userId) === selfUserId)
    : undefined;
  if (byUserId) return byUserId;

  const staffId = (me.staffId ?? '').trim();
  const byId = staffId ? staffList.find((s) => s.id === staffId) : undefined;
  if (byId) return byId;

  const email = lower(me.email);
  const byEmail = email ? staffList.find((s) => lower(s.email) === email) : undefined;
  if (byEmail) return byEmail;

  const name = lower(me.name) || lower(me.staffName);
  return name ? staffList.find((s) => lower(s.name) === name) : undefined;
}
