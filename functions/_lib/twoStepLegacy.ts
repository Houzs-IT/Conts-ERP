import type { DepartmentKind } from './access';

export const LEGACY_2FA_ROLES = ['management', 'operations_staff', 'finance_admin', 'operations_manager', 'housekeeper', 'technician', 'owner'];

export interface DepartmentRef { id: string; name: string; kind: DepartmentKind }

export const parseList = (v: string | undefined): string[] => (v ?? '').split(',').map(r => r.trim()).filter(Boolean);

const KIND_OF_ROLE: Record<string, DepartmentKind> = { management: 'management', operations_staff: 'staff', housekeeper: 'cleaning', technician: 'maintenance' };
const NAME_OF_ROLE: Record<string, string> = { finance_admin: 'finance', operations_manager: 'operations' };

export function departmentsForLegacyRoles(roles: readonly string[], departments: readonly DepartmentRef[]): string[] {
  return departments
    .filter(d => roles.some(r => KIND_OF_ROLE[r] === d.kind || NAME_OF_ROLE[r] === d.name.trim().toLowerCase()))
    .map(d => d.id);
}

export const legacyRolesIncludeOwners = (roles: readonly string[]): boolean => roles.includes('owner');
