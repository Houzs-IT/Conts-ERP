import { ADDRESS_LINE_1_LABEL, ADDRESS_LINE_2_LABEL } from '../../../lib/addressLineCopy';


export const AMENDABLE_HEADER_KEYS = [
  'processingDate',
  'customerDeliveryDate',
  'customerState',
  'postcode',
  'city',
  'address1',
  'address2',
  'address3',
  'address4',
  'shipToAddress',
  'billToAddress',
  'installToAddress',
  'replacementDisposal',
  'debtorName',
  'phone',
  'email',
] as const;

export type AmendableHeaderKey = (typeof AMENDABLE_HEADER_KEYS)[number];

export const soHeaderFieldKind = (
  _key: AmendableHeaderKey,
): 'DELIVERY' => 'DELIVERY';

export type SoAmendmentHeaderChanges = Partial<Record<AmendableHeaderKey, string | null>>;

export const AMENDABLE_HEADER_LABELS: Record<AmendableHeaderKey, string> = {
  processingDate:       'Processing Date',
  customerDeliveryDate: 'Delivery Date',
  customerState:        'State',
  postcode:             'Postcode',
  city:                 'City',
  address1:             ADDRESS_LINE_1_LABEL,
  address2:             ADDRESS_LINE_2_LABEL,
  address3:             'Address line 3',
  address4:             'Address line 4',
  shipToAddress:        'Ship-to address',
  billToAddress:        'Bill-to address',
  installToAddress:     'Install-to address',
  replacementDisposal:  'Replacement / disposal',
  debtorName:           'Customer name',
  phone:                'Phone',
  email:                'Email',
};

const norm = (v: string | null | undefined): string =>
  v === null || v === undefined ? '' : String(v).trim();

const outValue = (v: string | null | undefined): string | null => {
  const n = norm(v);
  return n === '' ? null : n;
};

export type AmendableHeaderValues = Partial<Record<AmendableHeaderKey, string | null>>;

export function buildAmendmentHeaderChanges(
  next: AmendableHeaderValues,
  original: AmendableHeaderValues,
): { changes: SoAmendmentHeaderChanges; oldSnapshot: SoAmendmentHeaderChanges } {
  const changes: SoAmendmentHeaderChanges = {};
  const oldSnapshot: SoAmendmentHeaderChanges = {};
  for (const key of AMENDABLE_HEADER_KEYS) {
    if (!(key in next)) continue;
    if (norm(next[key]) === norm(original[key])) continue;
    changes[key] = outValue(next[key]);
    oldSnapshot[key] = outValue(original[key]);
  }
  return { changes, oldSnapshot };
}

export const hasAmendmentHeaderChanges = (h: SoAmendmentHeaderChanges): boolean =>
  Object.keys(h).length > 0;

const DATE_HEADER_KEYS = new Set<AmendableHeaderKey>([
  'processingDate',
  'customerDeliveryDate',
]);

export type AmendmentHeaderDiffRow = {
  key: AmendableHeaderKey;
  label: string;
  from: string;
  to: string;
};

export function amendmentHeaderDiffRows(
  changes: SoAmendmentHeaderChanges | null | undefined,
  oldSnapshot: SoAmendmentHeaderChanges | null | undefined,
  fmtDate: (v: string) => string,
): AmendmentHeaderDiffRow[] {
  if (!changes) return [];
  const old = oldSnapshot ?? {};
  const show = (key: AmendableHeaderKey, v: string | null | undefined): string => {
    if (v == null || v === '') return '—';
    return DATE_HEADER_KEYS.has(key) ? fmtDate(v) : v;
  };
  return (Object.keys(changes) as AmendableHeaderKey[])
    .filter((k) => k in AMENDABLE_HEADER_LABELS)
    .map((k) => ({
      key:   k,
      label: AMENDABLE_HEADER_LABELS[k],
      from:  show(k, old[k]),
      to:    show(k, changes[k]),
    }));
}

/**
 * The header patch to send ALONGSIDE an amendment: every frozen (CONTROLLED)
 * key is REMOVED, so the direct PATCH carries only the FREE fields (customer
 * type, emergency contact, note). The requested new values for frozen fields
 * travel on the amendment (buildAmendmentHeaderChanges) instead.
 *
 * WHY DROP, NOT REVERT. Until 2026-09-12 this helper "reverted" each frozen key
 * to its saved value so the server's field-scoped lock would read it as
 * unchanged. That needs the reverted value to equal the seeded one BYTE FOR
 * BYTE, and it failed twice through the same seam:
 *   * 2026-08-21 (ledger 0488) — mobile omitted two keys from `original`; the
 *     revert wrote NULL for them; every mobile amendment on an SO with an
 *     address 409'd so_locked_processing.
 *   * 2026-09-12 (HC-SO-013497) — desktop passed a complete `original`, but the
 *     revert TRIMMED it while the pristine payload held the raw stored value.
 *     AutoCount-imported rows carry trailing spaces ("MR LIM "), so the diff
 *     sent the name on a colour-only edit and the server 409'd.
 * The server's lock diffs `col in updates`: a column that is never SENT cannot
 * trip it. Dropping the key is therefore strictly safer than any revert — there
 * is no value to reproduce, so there is nothing to get wrong, and no `original`
 * argument for a caller to get wrong either.
 *
 * `salesLocation` is dropped for the same reason it always was: a frozen column
 * server-side (SO_PROCESSING_LOCK_COLS) that is DERIVED from the State, so it is
 * absent from AMENDABLE_HEADER_KEYS and re-derived when the amendment applies.
 */
export function withoutFrozenHeaderFields<T extends Record<string, unknown>>(patch: T): T {
  const out: Record<string, unknown> = { ...patch };
  for (const key of AMENDABLE_HEADER_KEYS) delete out[key];
  delete out['salesLocation'];
  return out as unknown as T;
}
