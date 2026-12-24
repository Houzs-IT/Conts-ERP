import { SI_TRANSFERABLE_DO_STATES, type DoStatus } from '../../shared/do-shipped-states';

/* THE OWNER'S RULE, FROM ITS ONE HOME — NOT A HAND-TYPED LIST. `['signed',
   'delivered']` stood here until 2026-08-18 and was the narrowest of three live
   spellings of "this delivery may be invoiced". Two things fixed it, a day
   apart, and BOTH are kept:

     · WHERE the rule lives (2026-08-18). SI_TRANSFERABLE_DO_STATES in
       shared/do-shipped-states.ts is the single declaration; the backend
       ENFORCES it in routes/sales-invoices.ts, the server's own DO picker and
       the phone's convert wizard read the same constant, and the frontend twin
       is held byte-identical by check-shared-mirrors.mjs --strict. This module
       derives from it instead of restating it.
     · WHAT the rule says (2026-08-19, #2485). Every CONFIRMED delivery order —
       anything past DRAFT that is not CANCELLED — may be invoiced, LOADED
       included. That superseded the previous day's four-state list, and it is
       what the server has always permitted: the SI-from-DO create refuses only
       a CANCELLED source. "Mark signed" was never a prerequisite for the
       invoice, and on 2026-08-21 it was REMOVED entirely (owner) — the driver's
       Proof-of-Delivery screen is what records delivery now.

   It read as a status bug and is a MULTI-ORGANISATION one. The predicate carries
   no company term and never did; it fired on one organisation because of DATA.
   2990's source system has no "delivered" step, so its imported deliveries sit
   at DISPATCHED, while the HOUZS AutoCount carry-overs were inserted as literal
   'DELIVERED'. One build, one permission set — and 2990 was told the transfer
   did not exist. */
export const SI_TRANSFERABLE_DO_STATUSES =
  SI_TRANSFERABLE_DO_STATES.map((s) => s.toLowerCase()) as readonly string[];

function norm(status: string | null | undefined): string {
  return String(status ?? '').trim().toLowerCase();
}

export const SI_TRANSFER_MOBILE_ROUTE_HINT =
  'The next step is the Sales Invoice — raise it from the Sales Invoices screen with "+".';

export function siTransferBlockReason(status: string | null | undefined): string | null {
  const s = norm(status);
  if ((SI_TRANSFERABLE_DO_STATUSES as readonly string[]).includes(s)) return null;
  if (s === 'cancelled') {
    return 'This delivery order was cancelled, so it cannot be invoiced. Raise a new delivery order to deliver these goods again.';
  }
  if (s === 'draft') {
    return 'This delivery order is still a draft — confirm it before raising a Sales Invoice.';
  }
  return 'A Sales Invoice can only be raised from a confirmed delivery order.';
}

export type DoAdvanceStep = {
  status: 'LOADED';
  label: string;
};

export function doAdvanceStep(status: string | null | undefined): DoAdvanceStep | null {
  const s = norm(status);
  if (s === 'draft') return { status: 'LOADED', label: 'Confirm' };
  return null;
}

export function doAdvanceBlockReason(status: string | null | undefined): string | null {
  if (doAdvanceStep(status)) return null;
  const s = norm(status);
  if (s === 'cancelled') {
    return 'A cancelled delivery order cannot be reactivated — its stock was already returned. Raise a new delivery order to deliver again.';
  }
  if (s === 'loaded' || s === 'dispatched' || s === 'in_transit') {
    return 'This delivery order is on its way. The next step is to raise its Sales Invoice.';
  }
  if (s === 'signed' || s === 'delivered') {
    return 'This delivery order is complete. The next step is to raise its Sales Invoice.';
  }
  if (s === 'invoiced') {
    return 'This delivery order is marked invoiced, so there is no further delivery step.';
  }
  return 'This delivery order is in an unexpected state, so no next step can be offered. Please check with the office.';
}

export {
  doScanStep,
  doScanBlockReason,
  doScanConfirmation,
  DO_SCAN_DELIVERED_EVIDENCE_NOTE,
} from '../../shared/do-scan-ladder';
export type { DoScanStep } from '../../shared/do-scan-ladder';
