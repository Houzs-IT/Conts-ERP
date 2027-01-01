/** The area (functions/_lib/access.ts) whose records each kind of record belongs to: a role that cannot open the area
 *  cannot read the history of its records, or their names, either. Tables not listed are management and finance only. */
export const ENTITY_AREA: Record<string, string> = {
  reservations: 'reservations', guests: 'guests',
  units: 'properties', properties: 'properties', access_credentials: 'properties',
  tasks: 'cleaning', maintenance_issues: 'maintenance', cleaners: 'cleaning', maintenance_task_types: 'maintenance',
  owners: 'owners', owner_contracts: 'contracts', owner_adjustments: 'owners',
  owner_statements: 'finance', payouts: 'finance', expenses: 'finance', issued_documents: 'finance',
  users: 'users', role_access: 'users', access_rules: 'users', departments: 'users',
};
