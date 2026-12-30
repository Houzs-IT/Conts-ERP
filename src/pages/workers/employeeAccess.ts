import { RENOVATION_LABEL, type Employee } from '../../../functions/_lib/hrFields';
import type { AccessTarget } from './AccessModal';

export type FieldDept = 'cleaning' | 'maintenance';
export type Dept = FieldDept | 'renovation';
export const ROSTER: Record<FieldDept, string> = { cleaning: '/housekeeping/cleaners', maintenance: '/maintenance/technicians' };
export const RENOVATION_ACCESS_API = '/employees/renovators';
const APP_NOTE: Record<Dept, string> = {
  cleaning: 'In the field app they see only their own cleaning jobs.',
  maintenance: 'In the field app they see only their own repair jobs.',
  renovation: 'Their app has nothing built in it yet: it says so and offers Settings and Sign out.',
};

type RosterPlaces = Pick<Employee, 'cleanerId' | 'technicianId' | 'renovatorId' | 'cleanerActive' | 'technicianActive'>;

/** The departments they work in now; a person switched off everywhere still shows the ones they were on. */
export const departmentNamesOf = ({ cleanerId, technicianId, renovatorId, cleanerActive, technicianActive }: RosterPlaces): string[] => {
  if (renovatorId) return [RENOVATION_LABEL];
  const working = [cleanerActive && 'Cleaning', technicianActive && 'Maintenance'].filter(isDepartmentName);
  return working.length ? working : [cleanerId && 'Cleaning', technicianId && 'Maintenance'].filter(isDepartmentName);
};
const isDepartmentName = (name: string | false | null | undefined): name is string => !!name;
export const departmentsOf = (person: RosterPlaces): string => departmentNamesOf(person).join(', ');

export function accessTargetOf(person: RosterPlaces & Pick<Employee, 'name' | 'phone' | 'employeeId'>): AccessTarget {
  const { name, phone, employeeId, cleanerId, technicianId, renovatorId, cleanerActive, technicianActive } = person;
  const who = { name, phone, employeeId };
  if (renovatorId) return { ...who, id: renovatorId, rosterApi: RENOVATION_ACCESS_API, appNote: APP_NOTE.renovation };
  // Two departments share one login, so either roster entry reaches it.
  const onCleaning = !!cleanerId && (cleanerActive || !technicianActive);
  const dept: FieldDept = onCleaning ? 'cleaning' : 'maintenance';
  return { ...who, id: (onCleaning ? cleanerId : technicianId) ?? '', rosterApi: ROSTER[dept], appNote: APP_NOTE[dept] };
}
