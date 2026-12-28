export const AUDIT_MACHINE_NAME_PREFIX = 'system';

export type AuditAuthor = 'person' | 'machine';

export type AuditAuthorRow = {
  actor_name_snapshot: string | null;
  actor_id?: string | null;
};

export function classifyAuditAuthor(row: AuditAuthorRow): AuditAuthor {
  const name = (row.actor_name_snapshot ?? '').trim().toLowerCase();
  return name.startsWith(AUDIT_MACHINE_NAME_PREFIX) ? 'machine' : 'person';
}

export function isPersonAuthored(row: AuditAuthorRow): boolean {
  return classifyAuditAuthor(row) === 'person';
}

/**
 * The SAME rule as a SQL predicate, for the raw-SQL readers (the two scripts
 * run against postgres.js and cannot pass every row through JS before the
 * count). Returns a fragment that is TRUE for a MACHINE row.
 *
 * `column` is required: there is no sensible default when the two tables spell
 * the table alias differently, and a default would let a caller point the rule
 * at the wrong column without noticing.
 *
 * The fragment is interpolated into SQL, so the column reference is validated
 * rather than trusted — this takes an identifier from the CALLER, and a caller
 * is one refactor away from taking it from somewhere else.
 */
export function auditMachineSql(column: string): string {
  if (!/^[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_]*)?$/.test(column)) {
    throw new Error(`auditMachineSql: not a plain column reference: ${column}`);
  }
  return `(COALESCE(${column}, '') ILIKE '${AUDIT_MACHINE_NAME_PREFIX}%')`;
}

export function auditPersonSql(column: string): string {
  return `NOT ${auditMachineSql(column)}`;
}
