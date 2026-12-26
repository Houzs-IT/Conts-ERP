/* Shared audit-trail vocabulary.
   Stage 1 of the system-wide audit trail: the Sales Order History drawer was
   the only complete "who / when / what changed" viewer in the system, and its
   ACTION_LABEL / FIELD_LABEL dictionaries were hardcoded to SO wording. Each
   entity now supplies its own dictionary of this shape, so the drawer itself
   carries no module vocabulary. */

export type AuditFieldChange = {
  field: string;
  from?: unknown;
  to?: unknown;
};

/* Structural shape of one append-only audit row. Matches mfg_so_audit_log's
   column names so an entity's existing query type satisfies it without a
   mapping layer; any future audit table should keep these names. */
export type AuditLogEntry = {
  id: string | number;
  action: string;
  actor_name_snapshot: string | null;
  field_changes: AuditFieldChange[];
  source: string | null;
  note: string | null;
  created_at: string;
};

export type AuditLabelDictionary = {
  /* Raw action key (CREATE, UPDATE_LINE, …) to the words that follow the person's name, so a history row reads as
     one sentence: "Lee Wei Siang" + "cancelled this purchase order" (card W-E, 26 Dec 2026; it read
     "Lee Wei Siang performed Cancelled purchase order"). */
  actions: Record<string, string>;
  /* Raw field key as written by the backend differ, to display text. */
  fields: Record<string, string>;
  /* Fields whose numeric value is stored in cents and must render as money. */
  moneyFields?: ReadonlySet<string>;
  /* Escape hatch for logs whose field keys are DATA rather than a fixed
     vocabulary. Stock take writes one change per counted SKU keyed by the
     product code itself, and humaniseKey would lower-case a real code
     ("AB-12X" -> "Ab 12x"). Return undefined to fall through to humaniseKey. */
  fallbackFieldLabel?: (field: string) => string | undefined;
};

const ACRONYMS = new Set(['ID', 'SO', 'PO', 'DO', 'GRN', 'SI', 'UOM', 'PWP', 'TBC']);

/* A key with no dictionary entry must still read as English, never as a raw
   database column. Splits camelCase and snake_case, drops the `centi` storage
   suffix, and keeps known acronyms upper-case. */
export const humaniseKey = (key: string): string => {
  const words = key
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .filter((w, i, all) => !(i === all.length - 1 && all.length > 1 && w.toLowerCase() === 'centi'));
  if (words.length === 0) return key;
  return words
    .map((w, i) => {
      const upper = w.toUpperCase();
      if (ACRONYMS.has(upper)) return upper;
      const lower = w.toLowerCase();
      return i === 0 ? lower.charAt(0).toUpperCase() + lower.slice(1) : lower;
    })
    .join(' ');
};

/* Keys the server writes on several documents, for a dictionary that does not list them (the cancel and approval
   steps of document-cancel-routes.ts, the payment-voucher approval verbs, the change-request steps on an order). */
const COMMON_ACTIONS: Record<string, string> = {
  CREATE: 'created it', UPDATE: 'made changes', POST: 'posted it', SEND: 'sent it', CANCEL: 'cancelled it',
  REVERSE: 'reversed it', DELETE: 'deleted it', CHECK: 'checked it', APPROVE: 'approved it', REJECT: 'rejected it',
  AMEND: 'changed it', SUBMIT_FOR_APPROVAL: 'sent it for approval', WITHDRAW_FROM_APPROVAL: 'took it back from approval',
  CANCEL_SUBMIT_FOR_APPROVAL: 'asked for it to be cancelled', CANCEL_APPROVE: 'approved cancelling it',
  CANCEL_REJECT: 'refused to cancel it', CANCEL_WITHDRAW_FROM_APPROVAL: 'withdrew the request to cancel it',
  CANCEL_CANCEL: 'cancelled it',
  RECOUNT_FAILED: 'saved a change the stock count did not follow', BIND_SHADOW: 'recorded a stock link check',
  AMENDMENT_REQUESTED: 'asked for a change', AMENDMENT_SENT: 'sent the change to the supplier',
  AMENDMENT_SUPPLIER_CONFIRMED: "recorded the supplier's yes to the change",
  AMENDMENT_PO_APPROVED: 'approved the change to the purchase order',
  AMENDMENT_SO_APPROVED: 'approved the change to the sales order',
  AMENDMENT_PO_REVISED: 'revised the purchase order for the change',
  AMENDMENT_PO_FOLLOWUP_RAISED: 'raised a follow-up purchase order for the change',
  AMENDMENT_REJECTED: 'refused the change', AMENDMENT_WITHDRAWN: 'withdrew the change',
  AMENDMENT_LANE_CHANGED: 'changed who approves the change', AMENDMENT_LANE_FLAGGED: 'flagged the change for a second look',
};

/* What the person did, as the rest of the sentence after their name. A key nobody has worded yet still reads as
   English and never as a code: "recorded: Amendment cmd send". */
const wordsFor = (map: Readonly<Record<string, string>>, key: string): string | undefined =>
  (Object.prototype.hasOwnProperty.call(map, key) ? map[key] : undefined);

export const auditActionSentence = (
  action: string,
  dict: AuditLabelDictionary,
): string => wordsFor(dict.actions, action) ?? wordsFor(COMMON_ACTIONS, action) ?? `recorded: ${humaniseKey(action)}`;

/** The same words standing alone, where the person's name sits on another line: "Changed the status". */
export const auditActionTitle = (action: string, dict: AuditLabelDictionary): string => {
  const s = auditActionSentence(action, dict);
  return s.charAt(0).toUpperCase() + s.slice(1);
};

export const auditFieldLabel = (
  field: string,
  dict: AuditLabelDictionary,
): string => dict.fields[field] ?? dict.fallbackFieldLabel?.(field) ?? humaniseKey(field);
