/* The words staff read for an AI Connector change: the chat card, the approval page, refusals and results all take
 * them from here. Codes (action ids, field keys, statuses) stay in the JSON the AI reads and never go into a sentence.
 *
 * Pure. Tested in src/lib/mcpWords.test.mjs, which walks every open action. */

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);

export const COMPANY = 'The Conts';

/* ---------- field labels, in the screens' words ---------- */

const LABELS: Record<string, string> = {
  checkInTime: 'Check-in time', checkOutTime: 'Checkout time', checkoutTime: 'Checkout time', checkIn: 'Check-in date', checkOut: 'Checkout date',
  accountNo: 'Account number', account_no: 'Account number', actionsEnabled: 'AI actions allowed', adjustPct: 'Change (%)', advanceDays: 'Days ahead',
  agingBasis: 'Ageing counted from', aiDrafts: 'AI drafts', amountSen: 'Amount', assigneeName: 'Technician', assigneeId: 'Assigned to',
  attention: 'Attention', bankName: 'Bank', baseRate: 'Nightly price', blurb: 'Short description', bufferMin: 'Gap between jobs (minutes)',
  businessRegNo: 'Business registration number', byLayout: 'By layout type', callbackUrl: 'Return address', capSen: 'Upper limit',
  capacityM3Milli: 'Capacity (cubic metres x 1000)', carrierLabel: 'Carrier', channexPropertyId: 'Channel property', channexRatePlanId: 'Channel rate plan',
  channexRoomTypeId: 'Channel room type', chargeTo: 'Charge to', cleanKind: 'Type of clean', cleanerIds: 'Cleaners', cleanerId: 'Cleaner',
  cleanerPay: "Cleaner's pay", clockIn: 'Clock in', clockOut: 'Clock out', costFloor: 'Lowest cost', costSen: 'Cost', creditLimitSen: 'Credit limit',
  dateOfBirth: 'Date of birth', datesBlocked: 'Dates blocked', defaultManagementFeePct: 'Usual operator share (%)', defaultPrice: 'Usual price',
  defaultSurchargeSen: 'Usual extra charge', deptCharge: 'Charge to department', dueAt: 'Finish time', dueDate: 'Due date', dueOn: 'Due date',
  endsAt: 'End time', endsOn: 'End date', externalRef: 'Booking reference', external: 'Outside job', grnId: 'Goods received note',
  grossBookingValue: 'Reservation amount', grrAmount: 'Guaranteed rent', guestCharge: 'Charge to guest', guestsCount: 'Number of guests',
  hasAgentShare: 'Agent gets a share', hasFixedOwnerAmount: 'Fixed amount to owner', hasNoOperatorShare: 'No share for The Conts',
  hasRentOutGrid: 'Uses a rent-out table', heroImageKey: 'Main photo', icNumber: 'IC number', idNumber: 'ID number', idType: 'ID type',
  intoId: 'Keep', isActive: 'Active', isDefault: 'Used by default', isRead: 'Read', kind: 'Type', lot_number: 'Lot number', loadDefault: 'Usual load',
  marginMin: 'Lowest margin', maxHours: 'Most hours', minChargeSen: 'Lowest charge', minStay: 'Fewest nights', modelCode: 'Model code',
  needsCheckTarget: 'Needs a check target', needsFreeText: 'Needs a written note', needsParts: 'Needs parts', needsPassKey: 'Needs a pass key',
  nextDueDate: 'Next due date', nextDueKm: 'Next due (km)', nextGuestAt: 'Next guest arrives', odometerKm: 'Odometer (km)', ota: 'Reservation channel',
  outNextDay: 'Ends the next day', ownerPart: "Owner's part", ownerPartSen: "Owner's part", ownerPct: "Owner's share (%)", internalPct: 'Cost change (%)',
  paidAt: 'Paid on', paidOn: 'Paid on', passKeyFee: 'Pass key fee', photoUrl: 'Photo', pkg: 'Package', scheduledFor: 'Start time',
  startsAt: 'Start time', startsOn: 'Start date', redirect_uris: 'Return addresses', rotatesAfterStay: 'Code changes after each reservation',
  salaryEffectiveFrom: 'New salary starts', selfCheckIn: 'Self check-in', sizeSqft: 'Size (sq ft)', sofaTier: 'Sofa grade', bedframeTier: 'Bed frame grade',
  staffNotes: 'Staff notes', instructions: 'Notes for the cleaner', stockOnHand: 'In stock', stopSell: 'Stop selling', taxSen: 'Tax',
  tbc: 'To be confirmed', tinNumber: 'Tax ID number', totalSen: 'Total', trackStock: 'Keep stock count', uom: 'Unit of measure',
  unitNumber: 'Unit number', unitId: 'Unit', unitIds: 'Units', unit_id: 'Unit', ownerId: 'Owner', ownerIds: 'Owners', guestId: 'Guest',
  propertyId: 'Building', buildingId: 'Building', buildingType: 'Building type', reservationId: 'Reservation', reservationIds: 'Reservations',
  feePct: 'Operator share (%)', managementFeePct: 'Operator share (%)', startedOn: 'Start date', stateOrRegion: 'State or region',
  collectedAt: 'Money received on', contractorPaidAt: 'Contractor paid on',
  fullName: 'Full name', displayName: 'Name', code: 'Code', codes: 'Codes', id: 'Record', ids: 'Records', on: 'Switched on', enabled: 'Switched on',
  to: 'To', from: 'From', body: 'Message', state: 'Status', peek: 'Preview only', ops: 'Operations', mine: 'Mine', pin: 'PIN', sst: 'SST',
  writeHigh: 'High-risk AI actions', writeModule: 'AI actions for', updatedAfter: 'Changed after', requiresLiftBooking: 'Needs the lift reserved',
  respect_house_rules: 'Follow house rules', client_name: 'App name', occurred_on: 'Date it happened',
};

const TAILS: [RegExp, string][] = [[/ sen$/, ''], [/ pct$/, ' (%)'], [/ at$/, ' time'], [/ on$/, ' date'], [/ milli$/, ' (x 1000)']];
const humanise = (k: string): string => {
  let t = k.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/_/g, ' ').toLowerCase().replace(/ ids?$/, '').replace(/\s+/g, ' ').trim();
  for (const [re, to] of TAILS) t = t.replace(re, to);
  return t ? t[0].toUpperCase() + t.slice(1) : 'Value';
};
/** "amount" -> "Amount"; a dotted path ("rows.internalCost", "items[0].ownerPrice") reads part by part. */
export function fieldLabel(key: string): string {
  if (LABELS[key]) return LABELS[key];
  if (/[.[]/.test(key)) return key.split('.').map(p => p.replace(/^(.*?)\[(\d+)\]$/, (_m, k: string, n: string) => `${fieldLabel(k)} ${Number(n) + 1}`)).map(p => (/ \d+$/.test(p) ? p : fieldLabel(p))).join(', ');
  return humanise(key);
}

/* ---------- values ---------- */

/** Fields that hold whole sen wherever they appear (money is integer sen everywhere in transport). */
const MONEY_KEY = /^(amount|finalAmount|quotedAmount|contractorAmount|grrAmount|grossBookingValue|monthlyRent|agentFee|passKeyFee|cleaningPrice|deepCleaningPrice|cleanerPay|internalCost|externalCharge|guestCharge|ownerPrice|guestPrice|deptCharge|techPay|defaultPrice|baseRate|weekendRate|ownerPart|purchaseCost)$/;

/** 12000 -> "RM 120.00". */
export const rmText = (sen: number): string =>
  `${sen < 0 ? '-' : ''}RM ${(Math.abs(sen) / 100).toLocaleString('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** Fields whose values are the ERP's codes. */
const CODE_KEY = /(^|[a-z_])(state|status|kind|type|urgency|severity|condition|category|decision|method|mode|stage|tier|source|action|channel|strategy|side|role|repeat|visibility|outcome)$/i;
const CODE_WORDS: Record<string, string> = {
  checked_in: 'Checked in', checked_out: 'Checked out', no_show: 'No show', turnover: 'Changeover clean', deep_clean: 'Deep clean',
  light_clean: 'Light clean', pass_key: 'Pass key', replace_soon: 'Replace soon', airbnb: 'Airbnb', booking: 'Booking.com', agoda: 'Agoda',
};
export const codeWord = (t: string): string => CODE_WORDS[t] ?? (/^[a-z0-9]+(_[a-z0-9]+)*$|^[A-Z0-9]+(_[A-Z0-9]+)+$/.test(t) ? (t[0].toUpperCase() + t.slice(1).toLowerCase()).replace(/_/g, ' ') : t);

export const idEnding = (v: string): string => (v.length > 12 ? `ID ending ${v.slice(-6)}` : v);
const ID_KEY = /(Id|Ids|_id|_ids)$|^(id|ids)$/;

/** 2026-12-25 -> 25/12/2026; a stored time -> 25/12/2026 14:00 (Malaysia), the way the screens write them. */
export function dateWords(t: string): string | null {
  const day = /^(\d{4})-(\d{2})-(\d{2})$/.exec(t);
  if (day) return `${day[3]}/${day[2]}/${day[1]}`;
  if (!/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}(:?\d{2})?)?$/.test(t)) return null;
  const zoned = /(Z|[+-]\d{2}(:?\d{2})?)$/.test(t);
  const at = Date.parse(t.replace(' ', 'T') + (zoned ? '' : '+08:00'));
  if (!Number.isFinite(at)) return null;
  const my = new Date(at + 8 * 3600_000).toISOString();
  return `${my.slice(8, 10)}/${my.slice(5, 7)}/${my.slice(0, 4)} ${my.slice(11, 16)}`;
}

/** One value as staff read it. `key` is the field's own key: it decides money, codes and ids. */
export function valueWords(key: string, v: unknown): string {
  if (v === undefined) return '(not shown)';
  if (v === null || v === '') return '(empty)';
  if (typeof v === 'boolean') return v ? 'Yes' : 'No';
  if (typeof v === 'number') return (/[a-z]Sen$|_sen$/.test(key) || MONEY_KEY.test(key)) && Number.isInteger(v) ? rmText(v) : ID_KEY.test(key) ? idEnding(String(v)) : String(v);
  if (Array.isArray(v)) {
    if (!v.length) return '(none)';
    if (v.every(x => x === null || typeof x !== 'object')) return v.map(x => valueWords(key, x)).join(', ');
    return v.map((x, i) => `\n  ${i + 1}. ${valueWords(key, x)}`).join('');
  }
  if (isObj(v)) return Object.entries(v).map(([k, x]) => `${fieldLabel(k)}: ${valueWords(k, x)}`).join('; ') || '(none)';
  const t = String(v);
  const when = dateWords(t);
  if (when) return when;
  // Typed text that could pass for a line of the card is quoted, so it cannot close its own line.
  if (/\n| -> /.test(t)) return JSON.stringify(t);
  if (CODE_KEY.test(key) || /^[a-z]+(_[a-z]+)+$/.test(t)) return codeWord(t);
  // A name already put in place of an id has a space or capitals; a bare reference is what is left.
  if (ID_KEY.test(key) && /^[A-Za-z0-9_~-]+$/.test(t) && /[0-9_]/.test(t)) return idEnding(t);
  return t;
}

export const changeLine = (key: string, before: unknown, after: unknown, isNew = false): string =>
  `${fieldLabel(key)}: ${isNew ? '(new)' : valueWords(key, before)} -> ${valueWords(key, after)}`;

/* ---------- records and tables ---------- */

const TABLES: Record<string, string> = {
  tasks: 'Cleaning job', reservations: 'Reservation', maintenance_issues: 'Repair job', expenses: 'Expense', units: 'Unit', owners: 'Owner',
  guests: 'Guest', owner_statements: 'Owner statement', statements: 'Owner statement', payouts: 'Payout', owner_adjustments: 'Owner adjustment',
  statement_lines: 'Statement line', users: 'User', rates: 'Nightly price', unit_rates: 'Nightly price', properties: 'Building',
};
export const tableWord = (t: string): string => TABLES[t] ?? humanise(t.replace(/ies$/, 'y').replace(/s$/, ''));

/* ---------- what a route answered ---------- */

/** A route's refusal as a sentence: one that is only a code, or only a number, is replaced. */
export function plainError(message: string, status: number): string {
  const t = message.trim().replace(/^HTTP \d{3}$/, '');
  if (t && /\s/.test(t) && !/\b(null|undefined)\b/.test(t)) return t;
  if (status === 401) return 'your sign-in has ended. Sign in to The Conts again';
  if (status === 403) return 'your account may not do this. Ask your manager';
  if (status === 404) return 'that record is not there any more, or your account cannot see it';
  if (status === 409) return 'somebody else changed it. Read it again first';
  if (status === 429) return 'too many requests at once. Wait a minute and try again';
  if (status >= 500) return 'The Conts had a problem. Try again in a minute, or tell IT';
  return 'The Conts did not accept it. Do it on the screen, or tell IT';
}

/* ---------- the end of a card ---------- */

export const SAY_YES = 'Nothing is saved yet. To save it, say yes here.';
export const SAY_YES_THEN_APPROVE = 'Nothing is saved yet. To do it, say yes here. Then open The Conts, System > AI Connector, and click Approve within 24 hours.';
