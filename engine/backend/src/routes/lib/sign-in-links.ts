import { hasPermission } from "../../services/permissions";

/**
 * Who may read a live invitation or reset link: only someone who manages accounts (users.manage, or "*"). The link sets
 * the password of the account it is for, so reading one is the same as managing that account. Running the Mail Center
 * (mail_center.manage) or reading the member list (users.read) is not enough.
 */
export function mayReadSignInLinks(
  user: { permissions?: string[]; permissions_set?: Set<string> | string[] } | null | undefined,
): boolean {
  if (!user) return false;
  const granted = (user.permissions_set ?? user.permissions ?? []) as Parameters<typeof hasPermission>[0];
  return hasPermission(granted, "*") || hasPermission(granted, "users.manage");
}
