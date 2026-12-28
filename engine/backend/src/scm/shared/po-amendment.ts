export type PoAmendStatus = 'REQUESTED' | 'APPROVED' | 'REJECTED';
export type PoAmendAction = 'approve' | 'reject' | 'withdraw';

const FLOW: Record<PoAmendAction, { from: PoAmendStatus[]; to: PoAmendStatus }> = {
  'approve':  { from: ['REQUESTED'], to: 'APPROVED' },
  'reject':   { from: ['REQUESTED'], to: 'REJECTED' },
  'withdraw': { from: ['REQUESTED'], to: 'REJECTED' },
};

export const canTransition = (s: PoAmendStatus, a: PoAmendAction): boolean => FLOW[a].from.includes(s);
export const nextStatus = (s: PoAmendStatus, a: PoAmendAction): PoAmendStatus | null =>
  canTransition(s, a) ? FLOW[a].to : null;

export const actionTargetStatus = (a: PoAmendAction): PoAmendStatus => FLOW[a].to;

export const poReceivedFloorViolation = (
  line: { newQty: number | null }, po: { receivedQty: number },
): boolean => line.newQty != null && line.newQty < (po.receivedQty ?? 0);
