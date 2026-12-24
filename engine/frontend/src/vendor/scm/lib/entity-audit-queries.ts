import { useQuery } from '@tanstack/react-query';
import { authedFetch } from './authed-fetch';
import { retryUnlessClientError } from '../../../lib/retryPolicy';

export type EntityAuditFieldChange = {
  field: string;
  from?: unknown;
  to?: unknown;
};

export type EntityAuditEntry = {
  id: string;
  entity_type: string;
  entity_id: string;
  entity_doc_no: string | null;
  action: string;
  actor_id: string | null;
  actor_name_snapshot: string | null;
  field_changes: EntityAuditFieldChange[];
  status_snapshot: string | null;
  source: string | null;
  note: string | null;
  created_at: string;
};

export const AUDIT_ENTITY_TYPES = [
  'PAYMENT_VOUCHER',
  'GRN',
  'STOCK_TAKE',
  'STOCK_TRANSFER',
  'INVENTORY_ADJUSTMENT',
  'SALES_INVOICE',
  'PURCHASE_ORDER',
  'PRODUCTION_ORDER',
  'PURCHASE_INVOICE',
  'DELIVERY_ORDER',
  'PURCHASE_RETURN',
  'LEDGER_SETTINGS',
  'LEDGER_OWNER_CHARGE',
  'CREDIT_NOTE',
  'STAFF_RECEIPT',
] as const;

export type AuditEntityType = (typeof AUDIT_ENTITY_TYPES)[number];

export const useEntityAuditLog = (
  entityType: AuditEntityType,
  entityId: string | null,
) => useQuery({
  queryKey: ['scm-entity-audit-log', entityType, entityId],
  queryFn: () => authedFetch<{ entries: EntityAuditEntry[] }>(
    `/entity-audit-log/${entityType}/${entityId}`,
  ).then((r) => r.entries),
  enabled: Boolean(entityId),
  staleTime: 0,
  retry: retryUnlessClientError,
});
