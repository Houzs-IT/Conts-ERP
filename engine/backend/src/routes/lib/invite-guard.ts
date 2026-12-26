import { hasPermission, parsePermissions } from "../../services/permissions";

export const ROLE_BEYOND_YOU =
  "That role can do things your own account cannot. Pick another role, or ask someone who has them.";
export const companiesNotTheirs =
  "This email already has an account that does not have every company you picked. Pick only its companies, then add others on the Members screen.";
export const roleWouldGrow = (current: string) =>
  `This email already has an account with the role ${current}. Invite them with that role, then change it on the Members screen.`;

type Granted = { permissions?: string[]; permissions_set?: Set<string> } | null | undefined;

/** True when the role (its stored permission list) can do something `who` cannot. */
export function roleBeyond(who: Granted, rolePermissions: string | null | undefined): boolean {
  const granted = who?.permissions_set ?? who?.permissions ?? [];
  return parsePermissions(rolePermissions).some((p) => !hasPermission(granted, p));
}

/** True when moving from one stored permission list to another adds anything. */
export function roleGrows(from: string | null | undefined, to: string | null | undefined): boolean {
  return roleBeyond({ permissions: parsePermissions(from) }, to);
}
