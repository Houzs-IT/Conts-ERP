export const SO_STATUSES = new Set([
  'DRAFT', 'CONFIRMED', 'IN_PRODUCTION', 'READY_TO_SHIP', 'SHIPPED',
  'DELIVERED', 'INVOICED', 'CANCELLED', 'ON_HOLD', 'CLOSED',
]);
export const SO_STATUS_RANK: Record<string, number> = {
  DRAFT: 0, CONFIRMED: 1, IN_PRODUCTION: 2, READY_TO_SHIP: 3,
  SHIPPED: 4, DELIVERED: 5, INVOICED: 6,
};
export const SO_LEGAL_REGRESSIONS = new Set([
  'IN_PRODUCTION>CONFIRMED',
  'READY_TO_SHIP>CONFIRMED', 'READY_TO_SHIP>IN_PRODUCTION',
  'SHIPPED>CONFIRMED', 'SHIPPED>IN_PRODUCTION', 'SHIPPED>READY_TO_SHIP',
  'DELIVERED>CONFIRMED', 'DELIVERED>IN_PRODUCTION',
  'DELIVERED>READY_TO_SHIP', 'DELIVERED>SHIPPED',
]);

export function soStatusTransitionError(
  fromRaw: string | null,
  to: string,
): { error: string; reason: string; code: 400 | 409 } | null {
  if (!SO_STATUSES.has(to)) {
    return { error: 'invalid_status', reason: `"${to}" is not a valid Sales Order status.`, code: 400 };
  }
  const from = String(fromRaw ?? '').toUpperCase();
  if (!from || !SO_STATUSES.has(from)) return null;
  if (from === to) return null;
  if (to === 'CANCELLED' || from === 'CANCELLED') return null;
  if (to === 'CLOSED') return null;
  if (to === 'ON_HOLD') {
    return {
      error: 'hold_is_not_a_status',
      reason: 'Putting an order on hold no longer changes its status — use Put On Hold, '
        + 'which leaves the order exactly where it is.',
      code: 409,
    };
  }
  if (from === 'CLOSED') {
    return {
      error: 'illegal_status_transition',
      reason: 'This order was closed — the outstanding balance is no longer being chased. Raise a new sales order for anything still to be supplied, or cancel this one.',
      code: 409,
    };
  }
  if (from === 'ON_HOLD' && to === 'DRAFT') {
    return {
      error: 'illegal_status_transition',
      reason: 'A paused order cannot be resumed into Draft. Cancel it instead if it must not proceed.',
      code: 409,
    };
  }
  if (from === 'ON_HOLD') return null;
  const fromRank = SO_STATUS_RANK[from];
  const toRank = SO_STATUS_RANK[to];
  if (fromRank === undefined || toRank === undefined) return null;
  if (toRank >= fromRank) return null;
  if (SO_LEGAL_REGRESSIONS.has(`${from}>${to}`)) return null;
  return {
    error: 'illegal_status_transition',
    reason: `A Sales Order cannot move from ${from} back to ${to}.`,
    code: 409,
  };
}

export async function soDiscardBlocked(
  sb: any,
  docNo: string,
  soHasDownstream: (sb: any, docNo: string) => Promise<unknown>,
): Promise<{ body: unknown; code: 409 | 500 } | null> {
  const childLock = await soHasDownstream(sb, docNo);
  if (childLock) return { body: childLock, code: 409 };

  /* Money is the other thing a cascade cannot undo, and it cannot be
     reconstructed from the DO/SI because those are gone too. A real draft CAN
     carry a deposit (the POS takes one before Confirm), so this is a refusal
     with an instruction rather than a rule that a draft may never have one.
     FAILS CLOSED: an unreadable ledger is not an empty one, and "no payments"
     is precisely what would authorise the delete. */
  const { data: payRows, error: payErr } = await sb
    .from('mfg_sales_order_payments').select('id').eq('so_doc_no', docNo).limit(1);
  if (payErr) {
    return { body: { error: 'delete_failed', reason: `Could not check this order's payments: ${payErr.message}` }, code: 500 };
  }
  if ((payRows ?? []).length > 0) {
    return {
      body: {
        error: 'so_has_payments',
        reason: 'This order has payments recorded against it. Remove the payments first, or cancel the order instead of discarding it.',
      },
      code: 409,
    };
  }
  return null;
}
