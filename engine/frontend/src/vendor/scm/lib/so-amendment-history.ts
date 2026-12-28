import type { SoAuditEntry } from './sales-order-queries';

export type AmendmentDecisionEvent = {
  id: string;
  action: string;
  label: string;
  actor: string | null;
  at: string;
  note: string | null;
};

const AMENDMENT_ACTION_LABEL: Record<string, string> = {
  AMENDMENT_REQUESTED:          'Requested',
  AMENDMENT_SUPPLIER_CONFIRMED: 'Supplier confirmed',
  AMENDMENT_SO_APPROVED:        'SO revision approved',
  AMENDMENT_PO_APPROVED:        'PO revision approved',
  AMENDMENT_PO_REVISED:         'PO revised',
  AMENDMENT_SENT:               'Sent to supplier',
  AMENDMENT_REJECTED:           'Rejected',
  AMENDMENT_LANE_FLAGGED:       'Passed to the other approver',
  AMENDMENT_LANE_CHANGED:       'Approver changed by admin',
  AMENDMENT_CMD_SUPPLIER_CONFIRM: 'Supplier confirm sent to 2990',
  AMENDMENT_CMD_APPROVE_SO:       'SO approval sent to 2990',
  AMENDMENT_CMD_APPROVE_PO:       'PO approval sent to 2990',
  AMENDMENT_CMD_SEND:             'Send sent to 2990',
  AMENDMENT_CMD_REJECT:           'Rejection sent to 2990',
};

export function amendmentActionLabel(action: string): string {
  return (
    AMENDMENT_ACTION_LABEL[action] ??
    action.replace(/^AMENDMENT_/, '').replace(/_/g, ' ').toLowerCase().replace(/^\w/, (m) => m.toUpperCase())
  );
}

export function isRejectDecision(action: string): boolean {
  return action === 'AMENDMENT_REJECTED' || action === 'AMENDMENT_CMD_REJECT';
}

export function buildAmendmentDecisionHistory(
  entries: SoAuditEntry[] | undefined | null,
  amendmentCreatedAt: string | null | undefined,
): AmendmentDecisionEvent[] {
  const rows = entries ?? [];
  const floor = amendmentCreatedAt ? Date.parse(amendmentCreatedAt) : NaN;
  const out: AmendmentDecisionEvent[] = [];
  for (const e of rows) {
    if (typeof e.action !== 'string' || !e.action.startsWith('AMENDMENT_')) continue;
    if (!Number.isNaN(floor)) {
      const t = Date.parse(e.created_at);
      if (!Number.isNaN(t) && t < floor) continue;
    }
    const note = typeof e.note === 'string' && e.note.trim() ? e.note.trim() : null;
    out.push({
      id: e.id,
      action: e.action,
      label: amendmentActionLabel(e.action),
      actor: e.actor_name_snapshot ?? null,
      at: e.created_at,
      note,
    });
  }
  return out;
}
