import { AMENDMENT_APPROVER_LABEL, soAmendmentApprover } from './amendment-approver';

export type AmendmentSubmitPlan =
  | 'NOTHING'
  | 'DIRECT_ONLY'
  | 'AMENDMENT';

export type AmendmentSubmitInput = {
  hasLineChanges: boolean;
  hasFrozenHeaderChanges: boolean;
  hasDirectHeaderChanges: boolean;
  hasSaveOnlyLineChanges?: boolean;
  /** Mobile stages payments in the same form and posts them at the end of this
      same submit. A payment needs no approval, but it IS a change: without this
      a payment-only edit on a locked SO was refused "No changes to submit" and
      could never be booked from that screen — the row survives in the form, so
      every retry hit the same wall. Desktop books payments from their own card
      and passes false. */
  hasStagedPayments?: boolean;
};

export function planAmendmentSubmit(input: AmendmentSubmitInput): AmendmentSubmitPlan {
  if (input.hasLineChanges || input.hasFrozenHeaderChanges) return 'AMENDMENT';
  if (input.hasDirectHeaderChanges || input.hasStagedPayments || input.hasSaveOnlyLineChanges) return 'DIRECT_ONLY';
  return 'NOTHING';
}

export const AMENDMENT_NOTHING_TO_SUBMIT =
  'No changes to submit — edit a line, a date or the delivery address first, then submit the VO.';

export const NO_VO_NEEDED_TITLE = 'Saved';
export const NO_VO_NEEDED_BODY = 'Nothing here changes what the customer pays, so no VO was needed. Photos are already on the order.';

export const AMENDMENT_REASON_REQUIRED =
  'A reason is required — the approver reads it before the changes.';

export const AMENDMENT_DIRECT_ONLY_SAVED_TITLE = 'Saved without an amendment';
export const AMENDMENT_DIRECT_ONLY_SAVED_BODY =
  'Those changes save straight to the order, so nothing needed approval.';

export function amendmentSubmittedNotice(
  plan: AmendmentSubmitPlan,
  createdRes: unknown,
  opts: { vo?: boolean } = {},
): { title: string; body: string } {
  if (plan === 'DIRECT_ONLY') {
    return { title: AMENDMENT_DIRECT_ONLY_SAVED_TITLE, body: AMENDMENT_DIRECT_ONLY_SAVED_BODY };
  }
  const res = createdRes as {
    amendments?: Array<{ amendment_no?: string | null; lane?: string | null }>;
    autoApplied?: number;
  } | null | undefined;
  const created = res?.amendments ?? [];
  const applied = res?.autoApplied ?? 0;
  if (applied > 0 && applied === created.length && opts.vo) {
    const nos = created.map((a) => a.amendment_no).filter(Boolean).join(', ');
    return { title: 'VO recorded', body: `${nos ? `${nos} is` : 'The change is'} recorded as a VO and applied to the order straight away.` };
  }
  if (applied > 0 && applied === created.length) {
    return {
      title: created.length > 1 ? 'Changes applied' : 'Change applied',
      body: 'Applied to the order straight away — the delivery desk signs its own changes, so no approval was needed.',
    };
  }
  const lane = (l?: string | null) =>
    (l === 'LINES' || l === 'DELIVERY' ? AMENDMENT_APPROVER_LABEL[soAmendmentApprover(l)] : '');
  if (created.length > 1) {
    return {
      title: 'VO split into two approvals',
      body: `${created.map((a) => `${a.amendment_no ?? ''} → ${lane(a.lane)}`).join('; ')}`
        + '. Each applies as soon as its approver signs.',
    };
  }
  if (created[0]?.lane) {
    return {
      title: 'VO submitted',
      body: `Waiting for ${lane(created[0].lane)} — one signature applies it to the order.`,
    };
  }
  return { title: 'VO submitted', body: 'It now needs approval before the order is revised.' };
}

/** Conts: on a confirmed order only a change of amount or lines is a VO (owner, 4 Nov 2026 and 6 Nov 2026). */
export const VO_MODE_BANNER =
  'This sales order is confirmed. Adding or removing a line, or changing its SKU, qty or price, is recorded as a VO '
  + 'and applies straight away. Photos, options, remarks, dates and the address just save, with no VO.';

export const CONTRACT_MODE_BANNER =
  'Edit the lines here and press Save. Options, remarks and dates just save. Adding or removing a line or changing its SKU, '
  + 'qty or price changes what the customer pays, so that is recorded as a VO. The customer, address and dates just save, and go to the project too.';

export const AMENDMENT_MODE_BANNER =
  'This order is already ordered from the supplier. Edit the lines, dates, delivery '
  + 'address or customer name, phone and email as usual — your request goes to the '
  + 'coordinator and supplier to confirm before the order is revised. The note, '
  + 'customer type and emergency contact save straight away.';
