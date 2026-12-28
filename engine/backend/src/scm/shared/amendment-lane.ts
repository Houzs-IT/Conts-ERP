// amendment-lane — PURE classification of an SO amendment's changes into its
// APPROVAL LANES (the owner's 2026-07-27 rework, plus the 2026-09-21 PRICE lane):
//
//   LINES    — product-line changes (SKU/spec, colour/fabric, qty, add/remove a
//              product line — and sell price EXCEPT the price-lane carve-out
//              below). Approved by Purchasing (scm.amendment.approve_lines);
//              applying may spawn a follow-up PO Amendment for the purchaser.
//   DELIVERY — delivery/customer-side changes (schedule dates, State/Postcode/
//              City — and, later phases, address lines / disposal / transport
//              charges). Approved by Logistics
//              (scm.amendment.approve_delivery); applying never touches a PO.
//   PRICE    — a PRICE-ONLY product-line change (only unit price and/or discount
//              moved; SKU/colour/qty/remark unchanged). Owner 2026-09-21 (2990)
//              and 2026-09-25 (HOUZS): the sell price is the Sales Director's,
//              not the Purchaser's — it changes what the CUSTOMER pays and
//              carries nothing for the PO to follow. Approved by
//              scm.amendment.approve_price; applying never touches a PO. See
//              PRICE_LANE_COMPANY_CODES.
//
// A submission that mixes lanes is SPLIT at create time into one amendment
// document per lane, each with its own approver and lifecycle
// (the lanes never wait for each other). This module is the single source of
// truth for "which lane does this change belong to" — the create route, the
// gates and the frontend all key off the SAME table, so a field can never be
// purchasing's to approve on one screen and logistics' on another.
//
// LANE OF A HEADER FIELD — keyed by the amendment payloadKey (so-field-policy
// CONTROLLED rows). The schedule dates SPLIT by owner ruling (2026-07-27
// follow-up): Processing Date signs with PURCHASING (it re-times the
// supplier), Delivery Date with LOGISTICS. The pair guard ("set together,
// proc ≤ delivery") validates the COMBINED submission before the split; a
// both-dates reschedule then becomes two one-signature documents.
//
// LANE OF A LINE CHANGE — by WHETHER THE LINE IS A SERVICE LINE: a service line
// (delivery fees, disposal, lifting, storage, transport) is transport/execution
// charges wearing a line's clothes, so it routes to DELIVERY (the owner's
// category 2 names "disposal add on" and "transportation charges" explicitly);
// every real product line routes to LINES. Service lines are never PO'd to a
// furniture supplier, so this split also keeps the PO follow-up purely
// product-side.
//
// Service-ness is the FULL isServiceLine signal (item_group / category / SVC-
// code), NOT the SVC- prefix alone: the go-live / AutoCount lines carry BARE
// codes (DISPOSE, STORAGE, TRANSPORTATION CHARGES) with item_group='service' and
// no SVC- prefix, and a prefix-only test mis-routed all of them to LINES — a
// Logistics charge landed in Purchasing's queue and (once approved) spawned an
// empty PO follow-up (owner 2026-09-11, docs/bugs). The caller resolves the SO
// line's item_group server-side and passes it alongside the code.

import { isServiceLine } from './service-sku';

export type AmendmentLane = 'LINES' | 'DELIVERY' | 'PRICE';

/** Companies whose SO amendments carve a price-only line into the PRICE lane.
 *  Keyed on companies.code, never the numeric id — ids drift between prod /
 *  staging / test, the code does not (mig 0216 grants target roles by name for
 *  the same reason). */
export const PRICE_LANE_COMPANY_CODES: ReadonlySet<string> = new Set(['2990', 'HOUZS']);

export const LANE_APPROVE_KEY: Record<AmendmentLane, string> = {
  LINES: 'scm.amendment.approve_lines',
  DELIVERY: 'scm.amendment.approve_delivery',
  PRICE: 'scm.amendment.approve_price',
};

export const LANE_LABEL: Record<AmendmentLane, string> = {
  LINES: 'product lines',
  DELIVERY: 'delivery / customer info',
  PRICE: 'price',
};

const HEADER_KEY_LANE: Record<string, AmendmentLane> = {
  processingDate:       'LINES',
  customerDeliveryDate: 'DELIVERY',
  customerState:        'DELIVERY',
  postcode:             'DELIVERY',
  city:                 'DELIVERY',
  address1:             'DELIVERY',
  address2:             'DELIVERY',
  address3:             'DELIVERY',
  address4:             'DELIVERY',
  shipToAddress:        'DELIVERY',
  billToAddress:        'DELIVERY',
  installToAddress:     'DELIVERY',
  replacementDisposal:  'DELIVERY',
  debtorName:           'DELIVERY',
  phone:                'DELIVERY',
  email:                'DELIVERY',
};

export function classifyHeaderKey(payloadKey: string): AmendmentLane {
  const lane = HEADER_KEY_LANE[payloadKey];
  if (!lane) {
    throw new Error(`amendment-lane: header key "${payloadKey}" has no lane — add it to HEADER_KEY_LANE.`);
  }
  return lane;
}

/** The identity that decides a line's lane. item_group is the authoritative
 *  signal for a service line whose bare code (DISPOSE / STORAGE / TRANSPORTATION
 *  CHARGES) predates the SVC- vocabulary. An ADD has no SO line and so no
 *  item_group: its code and that code's CATALOGUE category are what is known,
 *  and the category is what recognises a bare-code service being added
 *  (HC-SO-012757/A1, owner 2026-09-14). Resolved SERVER-SIDE — never trusted
 *  from the client. */
export type LineLaneIdentity = { itemCode?: string | null; itemGroup?: string | null; category?: string | null };

export function classifyLine(identity: LineLaneIdentity): AmendmentLane {
  return isServiceLine({
    itemCode: identity.itemCode ?? null,
    itemGroup: identity.itemGroup ?? null,
    category: identity.category ?? null,
  }) ? 'DELIVERY' : 'LINES';
}

export function classifyLineItemCode(itemCode: string | null | undefined): AmendmentLane {
  return classifyLine({ itemCode });
}

export type LaneSplitLine<L> = { line: L; lane: AmendmentLane };

export type LaneSplit<L> = {
  lanes: AmendmentLane[];
  perLane: Record<AmendmentLane, {
    headerChanges: Record<string, string | null>;
    headerKeys: string[];
    lines: L[];
  }>;
};

export function splitAmendmentByLane<L>(
  headerChanges: Record<string, string | null>,
  lines: L[],
  lineIdentity: (line: L) => LineLaneIdentity,
  linePriceOnly: (line: L) => boolean,
  priceLaneEnabled: boolean,
): LaneSplit<L> {
  const mk = () => ({ headerChanges: {} as Record<string, string | null>, headerKeys: [] as string[], lines: [] as L[] });
  const perLane: LaneSplit<L>['perLane'] = { LINES: mk(), DELIVERY: mk(), PRICE: mk() };

  for (const [k, v] of Object.entries(headerChanges)) {
    const lane = classifyHeaderKey(k);
    perLane[lane].headerChanges[k] = v;
    perLane[lane].headerKeys.push(k);
  }
  for (const line of lines) {
    let lane = classifyLine(lineIdentity(line));
    // A price-only product-line change is Finance's, not the Purchaser's, on a
    // price-lane company: the sell price carries nothing for the PO to follow.
    // Service lines are already DELIVERY and never reach this branch.
    if (lane === 'LINES' && priceLaneEnabled && linePriceOnly(line)) lane = 'PRICE';
    perLane[lane].lines.push(line);
  }

  const lanes = (['LINES', 'DELIVERY', 'PRICE'] as AmendmentLane[]).filter(
    (l) => perLane[l].headerKeys.length > 0 || perLane[l].lines.length > 0,
  );
  return { lanes, perLane };
}

export type LaneAction = 'approve-so' | 'reject' | 'withdraw';

export function canLaneTransition(status: string, action: LaneAction | string): boolean {
  if (status !== 'REQUESTED') return false;
  return action === 'approve-so' || action === 'reject' || action === 'withdraw';
}

export function laneActionTarget(action: LaneAction): 'SO_APPROVED' | 'REJECTED' {
  return action === 'approve-so' ? 'SO_APPROVED' : 'REJECTED';
}

export const laneIsOpen = (status: string): boolean => status === 'REQUESTED';
