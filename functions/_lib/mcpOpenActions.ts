/**
 * The AI Connector: what the owner opened, route by route (owner, 22 Dec 2026: open everything).
 *
 * Until now the connector could not take anything away, touch an account, send a guest or owner anything, sign a job
 * off, move money or run an import: the 15 Dec 2026 rule said "no delete, ever", and whole groups (accounts, access,
 * sends, imports, anything that replaces a list) were shut with no way to say yes to one of them. Staff did all of it
 * by hand every day. This file is the one place that says yes, and the one place that says never.
 *
 *   MUST_NEVER_OPEN   the red line. Sign-ins, two-step codes, password and invite links, tokens, OAuth, device and
 *                     channel pairing, signing in as someone else, public / portal / machine addresses (webhooks,
 *                     cron, server-to-server doors), the ERP's own AI, the AI Connector's own switches, access,
 *                     tokens and approvals, and reading a full identity number. NOTHING here can be opened: no entry
 *                     in OPEN_RULES, no switch, no setting and no override lifts it (mcpCatalog.ts applyWriteRules,
 *                     checked again on every request in mcpActions.ts connectorDecision).
 *
 *   OPEN_RULES        one line per route the owner opened. Every one of them is HIGH, whatever its tier was: it is
 *                     never done from the chat. confirm_action only sends it to the person's own approval page in the
 *                     ERP (System > AI Connector, "AI actions waiting for your approval"), where they click Approve,
 *                     and it then runs through the ERP's own route as them, with their own permissions and company
 *                     scope checked again.
 *
 *       removal       the route takes something away (a row, a line, a payment, a file, a whole record). The card
 *                     must read that row and show it first: `takes` says in plain words what goes, `permanent` says
 *                     whether it can be found again in the ERP afterwards. A removal with no read, or whose row
 *                     cannot be read as the person, is never proposed (mcpRemoval.ts), and Approve reads it again.
 *       secret        the route sets a password, PIN or door code. The AI never sends one: `key` is refused in a
 *                     proposal, the person types it on the approval card itself, and it is used for that one write
 *                     only — never on the pending row, never in the audit trail, never back to the AI app
 *                     (mcpTypedSecret.ts).
 *       replySecret   the route's own answer can carry a PIN or code: the AI app is told the status and the record's
 *                     id only.
 *       showsSentOnly there is no single record to read before it (a run, an import, a new list). The card shows
 *                     exactly what will be sent, field by field, and nothing else.
 *
 * Pure: unit-tested in src/lib/mcpOpenActions.test.mjs. Kept in step with the catalog by src/lib/mcpCatalog.test.mjs.
 */

/** What a removal takes away, for its card. */
export interface RemovalRule {
  /** Plain words: "the expense, and the owner's share of it". */
  readonly takes: string;
  /** true: it cannot be found again in the ERP. false: it is kept and can be found again (a cancel, an archive). */
  readonly permanent: boolean;
  /** Set when only some bodies take anything away: the card carries the removal only when this says so. */
  readonly when?: (body: unknown) => boolean;
  /**
   * The write replaces a whole set, and what goes is every row of the read that the sent list leaves out
   * (PUT /api/leaves/holidays deletes every all-state public holiday whose date is not in the list). The card names
   * each of those rows with its own fields, so the person sees exactly what disappears before approving.
   */
  readonly set?: {
    /** The field that names a row of the read on the card: the date of a holiday, the area of a permission. */
    readonly key: string;
    /** Whether this row of the read is one the write would take away, judged against the body it would send. */
    readonly goes: (row: Record<string, unknown>, body: unknown) => boolean;
    /** The set in the read's answer. Named, never guessed: the hours page answers its people before its hours, and the
     *  card said nothing would go while rows were deleted (drill, 26 Dec 2026). Null: refused, nothing is proposed. */
    readonly list: (answer: Record<string, unknown>) => Record<string, unknown>[] | null;
    /** The rows the body names to be taken away, by `key`: one the read does not hold cannot be shown, so it is refused. */
    readonly named?: (body: unknown) => string[];
    /** What the same body saves, one line each, where it is not a plain list the card shows as it is (drill, 26 Dec
     *  2026: the hours card named the rows that went and never the hours it would write). */
    readonly saves?: (body: unknown, answer: Record<string, unknown>) => { field: string; now: unknown; after: unknown }[];
    /** Only these rows of the read can go; the rest the handler never touches. */
    readonly scope?: (row: Record<string, unknown>) => boolean;
    /** What `scope` leaves out, in plain words, so the card can say what is NOT at stake. */
    readonly scopeNote?: string;
    /** What to call the set on the card, where the address names no record. */
    readonly label: string;
  };
  /** Only part of the record goes and the record itself stays: clearing a clock-out, one price of a service, the way
   *  a bill is split. The card then marks the row's own fields as staying, never as removed (second recheck,
   *  23 Dec 2026: the card promised a whole day's attendance was gone where the handler cleared the clock-out). */
  readonly part?: true;
}

/** A password, PIN or door code the person types on the approval card. */
export interface SecretRule {
  /** The route keeps what it has when this field is not sent, so the person may leave the box empty. */
  readonly optional?: true;
  readonly kind: 'password' | 'pin' | 'code';
  /** The body key the typed value fills on the one write. */
  readonly key: string;
  /** What the field is called on the card. */
  readonly label: string;
  /** The shortest value the field accepts. */
  readonly min: number;
}

export interface OpenRule {
  readonly open: true;
  /** Why the owner opened it, in one plain line (the record of the 22 Dec 2026 decision). */
  readonly why: string;
  readonly removal?: RemovalRule;
  readonly secret?: SecretRule;
  readonly replySecret?: true;
  readonly showsSentOnly?: true;
}

/* ---------- the red line: never, whatever anything else says ---------- */

/** Addresses no setting, switch, override or owner decision can open, each with the reason shown instead. A path is
 *  on the red line when it is one of these or sits under it. Kept byte-identical with the run-time check: both read
 *  this list (mcpCatalog.ts, mcpActions.ts), so the generator and the door can never drift apart. */
export const MUST_NEVER_OPEN: ReadonlyArray<readonly [string, string]> = [
  ['/api/auth', 'Signing in, two-step codes, PINs, passwords, reset links and signing in as someone else: never through an AI app, whatever the settings say.'],
  ['/api/account', 'The sign-in settings of the person\'s own account (password, two-step code): never through an AI app, whatever the settings say.'],
  ['/api/connect/verify-login', 'A server-to-server sign-in check: not a staff action, and never through an AI app.'],
  ['/api/mcp', 'The AI Connector\'s own address, its OAuth and its cron: an AI app never changes how it signs in.'],
  ['/api/ai-connector', 'The AI Connector\'s own switches, access, tokens, brief and approvals: only a person in the ERP, never the AI app itself.'],
  ['/api/supply-chain/content-report', 'A server-to-server report a staff member pressed in the project chat.'],
  ['/api/supply-chain/mcp-consent', 'The engine AI Connector\'s OAuth consent: the person decides in the ERP.'],
  ['/api/supply-chain/mcp-recheck', 'A server-to-server check: not a staff action.'],
  ['/api/supply-chain/pnl-rental-split', 'A server-to-server read: not a staff action.'],
  ['/api/public', 'A public address where the link itself is the credential: not a staff action, and never through an AI app.'],
  ['/api/integrations/channex-webhook', 'Updates sent in by another system: a machine feed, not a staff action.'],
  ['/api/integrations/channex-webhook-setup', 'The machine feed\'s own set-up: never through an AI app.'],
  ['/api/integrations/hostplatform-webhook', 'Updates sent in by another system: a machine feed, not a staff action.'],
  ['/api/system/health/hub-report', 'A cron address where the IT Hub key is the credential: not a staff action.'],
  ['/api/units/:id/channels/airbnb-link', 'Pairing a unit with Airbnb is an OAuth sign-in at Airbnb: the person does it in the ERP.'],
  ['/api/integrations/:provider/connect', 'Pairing the ERP with a channel provider carries that provider\'s credentials: the person does it in the ERP.'],
  ['/api/guests/:id/reveal', 'It reveals a full identity number: the AI Connector never carries an ID, card or bank number.'],
];

/**
 * The red line for one FIELD of a route that is otherwise open: the address an account signs in with. Whoever holds that
 * address can choose a new password for the account, so it is as closed as the password itself. The rest of the route
 * stays open. Taken out of the entry's field list when the catalog loads and refused on the request itself
 * (mcpCatalog.ts bodyAllowed), so no data file, rule, switch or approval brings it back.
 */
export const SIGN_IN_FIELD_REASON = 'The email a person signs in with is never changed through an AI app, whatever the settings say. A manager changes it in the ERP, on Users and roles.';
export const NEVER_FIELDS: Readonly<Record<string, readonly string[]>> = {
  'PATCH /api/users/:id': ['email'],
  // An owner's portal sign-in follows the email on the owner's record.
  'PATCH /api/owners/:id': ['email'],
  // A field worker's sign-in email is saved with their employee record.
  'PUT /api/employees': ['email'],
};
/** The fields of a route no AI app may send (none for most). */
export const neverFields = (method: string, path: string): readonly string[] => NEVER_FIELDS[`${method.toUpperCase()} ${path}`] ?? [];

const under = (path: string, prefix: string) => path === prefix || path.startsWith(`${prefix}/`);

/** Why `path` is on the red line, or null. Takes a route pattern or a real address. */
export function mustNeverOpen(path: string): string | null {
  const p = String(path ?? '').split('?')[0].replace(/\/+$/, '') || '/';
  for (const [prefix, why] of MUST_NEVER_OPEN) {
    if (under(p, prefix)) return why;
    // A real address matches a pattern prefix too (/api/units/u-7/channels/airbnb-link).
    if (prefix.includes(':') && patternCovers(prefix, p)) return why;
  }
  return null;
}

/** Whether a red-line pattern covers a real address, one plain segment per ":name". A longer address under it is
 *  covered too, as a plain prefix is (/api/units/u-7/channels/airbnb-link/anything). */
function patternCovers(pattern: string, path: string): boolean {
  const a = pattern.split('/');
  const b = path.split('/');
  if (b.length < a.length) return false;
  return a.every((seg, i) => (seg.startsWith(':') ? !!b[i] : seg === b[i]));
}

/* ---------- what the owner opened ---------- */

/** The rows of a body, whether it is the list itself or a list under a key. */
const asRows = (body: unknown, key?: string): Record<string, unknown>[] => {
  const v = key && body && typeof body === 'object' && !Array.isArray(body) ? (body as Record<string, unknown>)[key] : body;
  return Array.isArray(v) ? v.filter((x): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x)) : [];
};
/** A value as plain text, for pairing a read row with a sent one. */
const str = (v: unknown) => String(v ?? '');
/** A list of plain ids the body sends under a key ({ removed: ["a", "b"] }). */
const idsSent = (body: unknown, key: string): string[] => {
  const v = body && typeof body === 'object' && !Array.isArray(body) ? (body as Record<string, unknown>)[key] : null;
  return Array.isArray(v) ? v.map(str) : [];
};

/** One named list of an answer; null when it is not there. */
const listIn = (answer: Record<string, unknown>, key: string): Record<string, unknown>[] | null =>
  (Array.isArray(answer[key]) ? (answer[key] as unknown[]).filter((x): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x)) : null);

const PERMANENT = true;
const KEPT = false;
/** The six groups of the 22 Dec 2026 decision, for the reason line. */
const WHY = {
  removal: 'Owner, 22 Dec 2026: staff take these off records every day; the card reads and shows the row first.',
  accounts: 'Owner, 22 Dec 2026: accounts, roles and access are opened; the person approves each one as themselves.',
  messages: 'Owner, 22 Dec 2026: messages to guests and owners are opened; the card shows every recipient.',
  signoff: 'Owner, 22 Dec 2026: job sign-off is opened; the card shows the job it closes.',
  money: 'Owner, 22 Dec 2026: money (payouts, statements, refunds, pay, bank details) is opened; the card shows every amount.',
  imports: 'Owner, 22 Dec 2026: the imports and bulk runs are opened; the card shows exactly what will be sent.',
} as const;

/**
 * Owner, 23 Dec 2026: where a sensitive route has no page the AI can read first, it STAYS SHUT. Resetting a password,
 * giving app access or a new PIN, changing what a person or a position may see: each names one record, so that record
 * must be read and put in front of the person before they approve it. The before-read check is never stood aside to
 * make such a route reachable. mcpCatalog.ts applyWriteRules excludes any such entry that has no read, whatever this
 * file says about it, so it cannot be opened by accident later.
 */
/**
 * Owner, 23 Dec 2026: an opened route whose handler deletes rows, with no removal card and no vetted allowance in
 * mcpWriteOverrides.ts, STAYS SHUT. The person approving it would never see what disappears: the worst of them,
 * PUT /api/leaves/holidays, deletes every national holiday that is not in the list the AI sends. Carding these
 * properly is its own piece of work; until then the ERP is where they are done. docs/AI-CONNECTOR.md lists them.
 */
export const UNCARDED_DELETE_REASON = 'Its handler deletes rows and there is no card to show you which ones, so what would disappear could not be put in front of you before it ran. Do it in the ERP.';

/**
 * Of the 34 shut on 23 Dec 2026, these five cannot be given a card at all, checked one by one on 24 Dec 2026 against
 * their handlers. They stay shut, and this says why, so nobody re-opens one on the assumption it was merely skipped.
 */
export const CANNOT_BE_CARDED: readonly (readonly [string, string])[] = [
  ['PUT /api/maintenance/issues/:id/items', 'it replaces a job\'s items, and no page reads those items back: the job list does not carry them, so a line the new list drops could not be shown first'],
  ['PUT /api/rates', 'it replaces the markup each channel carries, and no page reads those back, so a channel the new list leaves out would lose its markup unseen'],
  ['POST /api/pricing/batch', 'the same markup rows, for many units at once, and with no page reading them back there is nothing to put in front of the person first'],
  ['PUT /api/users/access', 'it changes what many people may see at once, and the card can show the list it sends but not what each of those people holds now, so nobody could see whose access is being taken away. The one-person route, PUT /api/users/:id/access, names every area it takes and is open'],
  ['POST /api/tasks/bulk-assign', 'it re-assigns many cleaning jobs at once, and the cleaners who come off them are on the jobs themselves, which no single page reads back for a run like this'],
  ['POST /api/housekeeping/assign-building', // vocab-ok: an address, not prose
    'the same, for every cleaning job in a building on one day: the cleaners who come off those jobs are on the jobs themselves'],
  ['POST /api/airbnb-recon/decisions', 'the owner adjustments it rewrites are worked out inside the save itself, from the lines it matches'],
  ['POST /api/airbnb-recon/undo', 'which owner adjustments go is decided inside the undo, against what the month has already locked'],
  ['POST /api/owner-close/unlock', 'unlocking works out inside the transaction which of the locked adjustments go back and which are carried forward, and no page reads those rows back'],
  ['POST /api/statements/unlock-final', 'the same, for a statement that is already final: what the unlock gives back and what it carries forward is worked out inside the transaction'],
  ['POST /api/statements/generate', 'it remakes the month\'s draft statements, and the lines it clears are rebuilt in the same run from the reservations and costs as they stand; the list it reads is paged, so a card could understate what it touches'],
  ['POST /api/expenses/utilities', 'the bills and owner shares it replaces are matched inside the save, by unit, kind and account number, against a list no page reads back whole'],
  ['POST /api/import/hostplatform', 'what it deletes (guest records it splits apart, the payments of the last workbook run, the lines of the statements it rewrites) depends entirely on the rows in the file, and nothing can be read before it runs to say which'],
  ['POST /api/integrations/sync', // vocab-ok: an address, not prose
    'what goes is the channel queue\'s own messages waiting to send and the ones it could not send, and no page reads that queue back row by row'],
  ['POST /api/integrations/:provider/sync', // vocab-ok: an address, not prose
    'the same queue, for one channel: its messages waiting to send are dropped and queued again, and no page reads them back'],
  ['POST /api/integrations/channex/full-sync', // vocab-ok: an address, not prose
    'the same queue for every unit, plus the old call log it clears as it goes, none of which a page reads back'],
] as const;

/**
 * A route whose field list is "any": it takes whatever keys are sent, so the approval card cannot name what will
 * change, and the fence (mcpCatalog.ts bodyAllowed) admits every key there is instead of the ones the entry lists
 * (24 Dec 2026, found by calling the connector: PUT /api/settings, PUT /api/payroll/rules and
 * POST /api/housekeeping/clean-prices each carried an OPEN_RULES line, and the rule turned their written
 * "excluded" into high without anyone narrowing the body. PUT /api/settings writes
 * security.require2faDepartments, so an unbounded fence there reaches two-step sign-in). It stays shut until the
 * fields it really reads are written out one by one; narrowing the body list is what reopens it.
 */
export const ANY_FIELDS_REASON = 'It takes any field at all, so the approval card could not tell you what would change, and a PUT puts every field the message leaves out back to its default. Do it in the ERP.';

export const NO_RECORD_PAGE_REASON = 'It changes one account, its access or its PIN, and no page shows the AI that record, so it could not be read and put in front of you before it ran. Do it in the ERP.';

/** Whether an opened rule touches an account, its access, its password or its PIN. */
export const isAccountRule = (rule: OpenRule): boolean => rule.why === WHY.accounts || !!rule.secret || !!rule.replySecret;

const removal = (takes: string, permanent: boolean, why: string = WHY.removal): OpenRule => ({ open: true, why, removal: { takes, permanent } });
/**
 * A write that signs someone out, or takes a role off them, while the record itself stays. Nothing of theirs is lost
 * and they can sign in again, so the card says KEPT and marks every field of the record as staying (24 Dec 2026, the
 * carding of the 34: a person cannot be shown the rows of a session table, but they can be told in plain words
 * exactly what ends, and that is what disappears here).
 */
const signsOut = (takes: string, when?: (body: unknown) => boolean): OpenRule => ({ open: true, why: WHY.accounts, removal: { takes, permanent: KEPT, part: true, ...(when ? { when } : {}) } });

/** A removal that takes only part of the record read: the record itself stays, and the card says so. */
const partOf = (takes: string, permanent: boolean, why: string = WHY.removal): OpenRule => ({ open: true, why, removal: { takes, permanent, part: true } });
const action = (why: string): OpenRule => ({ open: true, why });
const run = (why: string): OpenRule => ({ open: true, why, showsSentOnly: true });

/**
 * "METHOD /path" -> the rule. The path is the route pattern exactly as the catalog writes it.
 * Nothing here can reach the red line above: applyWriteRules checks that first, and the test proves it.
 */
export const OPEN_RULES: Readonly<Record<string, OpenRule>> = {
  /* ----- 1. removals: taking a row, a line, a payment, a file or a record off a record ----- */
  // cleaning
  // finance
  'DELETE /api/expenses/:id': removal('the expense, and the owner\'s share of it on the statement', PERMANENT),
  // The bill itself stays; each unit's part of it is deleted (functions/api/expenses/utilities/bills/[id]/split.ts).
  'DELETE /api/expenses/utilities/bills/:id/split': partOf('each unit\'s part of this utility bill, putting the whole bill back on one unit', PERMANENT),
  // growth
  'DELETE /api/messages/saved-replies/:id': removal('the saved reply', PERMANENT),
  'DELETE /api/reviews/guest-rules/:id': removal('the guest review rule', PERMANENT),
  'DELETE /api/reviews/guest-templates/:id': removal('the guest review template', PERMANENT),
  // hr
  // The day's row stays with its clock-in: only the clock-out, its photo and its place are cleared, and the reason
  // the person gives is written on the record (functions/api/attendance/[id].ts onRequestDelete).
  'DELETE /api/attendance/:id': partOf('the clock-out on that day, with its photo and where it was taken, so the day reads as not clocked out', PERMANENT),
  'DELETE /api/holidays/:id': removal('the public holiday, for everyone', PERMANENT),
  'DELETE /api/payroll/advances/:id': removal('the salary advance, so it is no longer deducted', PERMANENT),
  'DELETE /api/penalties/:id': removal('the penalty, so it is no longer deducted', PERMANENT),
  // maintenance
  'DELETE /api/maintenance/issues/:id': removal('the maintenance job, with its items, photos and visit times', PERMANENT),
  // The job stays; its open request for support is cleared and marked given (functions/api/maintenance/issues/[id]/support.ts).
  'DELETE /api/maintenance/issues/:id/support': partOf('this job\'s open request for a second technician, marking it as given', KEPT),
  // The visit window itself is shut (recheck, 23 Dec 2026): windows are their own rows and no page reads one back, so
  // the card could only have shown the job above it. REMOVALS_WITH_NO_READABLE_ROW says so.
  // The service stays; one price row of it goes, the one starting on the date in the request
  // (functions/api/maintenance/task-types/[id]/prices.ts).
  'DELETE /api/maintenance/task-types/:id/prices': partOf('this service\'s own price starting on the date in the request, so it falls back to the standard price', PERMANENT),
  'DELETE /api/maintenance/issues/:id/documents/:docId': removal('this document from the maintenance job (the file itself is deleted)', PERMANENT),
  // owners
  'DELETE /api/owners/:id': removal('the owner and their portal sign-in, if no unit or statement still points at them', PERMANENT),
  'DELETE /api/owners/:id/adjustments/:adjId': removal('this adjustment line from the owner\'s statement', PERMANENT),
  'DELETE /api/owners/:id/accounts/:accountId': { ...removal('this owner bank account from the file (its number is never shown or sent)', PERMANENT, WHY.money), replySecret: true },
  // reservations
  // The guest at the address is the DUPLICATE: its stays and messages move onto the guest kept (intoId, shown on the
  // card), and it is kept, hidden from the list and marked as merged (functions/api/guests/[id]/merge.ts).
  'POST /api/guests/:id/merge': partOf('this guest as a record of its own: its stays and messages move onto the guest kept, and it is hidden from the list as a duplicate', KEPT),
  'DELETE /api/reservations/:id/late-checkout': removal('the late checkout, and its charge', KEPT),
  'DELETE /api/reservations/:id/payments/:paymentId': removal('this payment from the reservation, so it is owed again', PERMANENT),
  'DELETE /api/reservations/:id/unit-move': removal('the unit move, putting the stay back on its first unit', KEPT),
  // supply chain
  'DELETE /api/categories/:id': removal('the category', PERMANENT),
  'DELETE /api/customers/:id': removal('the customer', PERMANENT),
  'DELETE /api/delivery-zones/:id': removal('the delivery zone', PERMANENT),
  'DELETE /api/driver-leave/:id': removal('this driver leave day', PERMANENT),
  'DELETE /api/drivers/:id': removal('the driver', PERMANENT),
  'DELETE /api/fabrics/:id': removal('the fabric', PERMANENT),
  'DELETE /api/fleet-health/:id': removal('this fleet health record', PERMANENT),
  'DELETE /api/product-models/:id': removal('the product model', PERMANENT),
  'DELETE /api/rate-cards/:id': removal('the rate card and its rules', PERMANENT),
  'DELETE /api/suppliers/:id': removal('the supplier', PERMANENT),
  'DELETE /api/threepl-companies/:id': removal('the third-party logistics company', PERMANENT),
  'DELETE /api/vehicles/:id': removal('the vehicle', PERMANENT),
  // units
  'DELETE /api/properties/:id': removal('the building, if it has no unit left', PERMANENT),
  'DELETE /api/residence-rules/:id': removal('the residence rule', PERMANENT),
  'DELETE /api/units/:id': removal('the unit, its own prices and parking bays', PERMANENT),
  'DELETE /api/units/:id/channels/:rowId': removal('this channel connection, so the unit no longer updates on that channel', KEPT),
  'DELETE /api/table-layouts/:id': removal('this saved column layout of yours', PERMANENT),
  // meetings (passed on to the Meetings hub)
  'POST /api/meetings/meetings/:id/cancel': removal('the meeting, and the hub tells everyone invited', KEPT, WHY.messages),

  /* ----- 2. accounts, roles, access, PINs and door codes ----- */
  // Reopened 24 Dec 2026 with its card. Giving an account its sign-in, or changing who a person is, ends every
  // session they have open (_lib/auth.ts revokeSessions), and changing their position drops the extra desk roles that
  // came with the old one. Nothing of theirs is lost: they sign in again, and the card says so.
  // A create has no record to read first, so it carries no card: what it clears is written down in
  // mcpWriteOverrides.ts instead (a new id can hold no sign-in of anyone's).
  'POST /api/users': action(WHY.accounts),
  // Only switching the login off ends the sign-ins (functions/api/users/[id].ts).
  'PATCH /api/users/:id': { ...signsOut('every sign-in this person has open right now on their phone and computer, and, if this also makes them Management, the extra desk roles they held', body => (body as { isActive?: unknown } | null)?.isActive === false), why: WHY.accounts },
  'PUT /api/users/access': action(WHY.accounts),
  // 'PUT /api/users/:id/access' is further down, with the card that names each permission it takes away.
  'PUT /api/users/:id/category-access': action(WHY.accounts),
  'PUT /api/users/org-chart': run(WHY.accounts),
  'POST /api/users/:id/resend-invite': { ...run(WHY.accounts), replySecret: true },
  // Shut 26 Dec 2026: the new link is masked out of the reply and is not emailed, so it would reach nobody. Same for
  // the new PIN of a cleaner or technician below, which also stops the old one. On the screen the person sees it.
  // 'POST /api/users/:id/reset-link'
  // Owner, 23 Dec 2026: SHUT. It clears someone's two-step verification and puts a temporary password on their
  // account, and that password is masked out of the reply, so it reaches nobody: the account is locked and no one can
  // open it again from here. Do it in the ERP. (Reopening it means one line here, and a way to hand the password over.)
  // 'POST /api/users/:id/security': { ...run(WHY.accounts), replySecret: true },
  'POST /api/departments': action(WHY.accounts),
  // Reopened 24 Dec 2026 with its card: turning a department into Management drops the extra desk roles held in its
  // positions and by its people, since Management has Full everywhere (functions/api/departments/[id].ts).
  'PATCH /api/departments/:id': { ...signsOut('the extra desk roles held in this department\'s positions and by its people, if this change makes the department Management; otherwise nothing'), why: WHY.accounts },
  'DELETE /api/departments/:id': removal('the department, and the access rules written on it', PERMANENT, WHY.accounts),
  'POST /api/departments/:id/positions': action(WHY.accounts),
  'PATCH /api/departments/positions/:id': run(WHY.accounts),
  'PUT /api/departments/:id/category-access': action(WHY.accounts),
  'POST /api/owners/:id/invite': { ...run(WHY.accounts), replySecret: true },
  'POST /api/owners/:id/resend-invite': { ...run(WHY.accounts), replySecret: true },
  'POST /api/owners/:id/reset-email': { ...run(WHY.accounts), replySecret: true },
  'PUT /api/settings': action(WHY.accounts),
  // Unit access codes and field PINs: the code is typed on the approval card, never by the AI.
  'POST /api/access-credentials': {
    open: true, why: WHY.accounts, replySecret: true,
    secret: { kind: 'code', key: 'secret', label: 'Door code or pass key', min: 3 },
  },
  'PATCH /api/access-credentials/:id': {
    open: true, why: WHY.accounts, replySecret: true,
    // The handler keeps the code it has when the field is not sent, so the person types one only to change it
    // (second recheck, 23 Dec 2026: relabelling an entry used to force a new code onto it).
    secret: { kind: 'code', key: 'secret', label: 'New door code or pass key', min: 3, optional: true },
  },
  'DELETE /api/access-credentials/:id': { ...removal('this access code for the unit (its code is never shown or sent)', PERMANENT, WHY.accounts), replySecret: true },
  // 'POST /api/housekeeping/cleaners/:id/access': shut, see reset-link above.
  'POST /api/employees/renovators/:id/access': { ...run(WHY.accounts), replySecret: true },
  // 'POST /api/maintenance/technicians/:id/access': shut, see reset-link above.

  /* ----- 3. messages to guests and owners ----- */
  'POST /api/statements/send': action(WHY.messages),
  'POST /api/reviews/guest-reviews': action(WHY.messages),
  'POST /api/reviews/guest-reviews/bad-guest': action(WHY.messages),
  'POST /api/reviews/guest-reviews/run': run(WHY.messages),
  'POST /api/it-support/tickets': run(WHY.messages),
  'POST /api/it-support/tickets/:code/replies': action(WHY.messages),
  'PATCH /api/it-support/tickets/:code': action(WHY.messages),
  'POST /api/meetings/links': action(WHY.messages),
  'PATCH /api/meetings/links/:id': action(WHY.messages),
  'POST /api/meetings/meet-link': action(WHY.messages),
  'POST /api/meetings/meetings': action(WHY.messages),
  'PATCH /api/meetings/meetings/:id': action(WHY.messages),
  'POST /api/meetings/meetings/:id/end': action(WHY.messages),
  'POST /api/meetings/meetings/:id/start': action(WHY.messages),
  'POST /api/meetings/notifications/read': action(WHY.messages),
  'POST /api/meetings/rooms': action(WHY.messages),
  'PATCH /api/meetings/rooms/:id': action(WHY.messages),

  /* ----- 4. job sign-off (from the desk; the phone's own buttons are not a desk account's to press) ----- */
  'POST /api/maintenance/issues/:id/complete': action(WHY.signoff),
  'PUT /api/maintenance/issues/:id/items': action(WHY.signoff),

  /* ----- 5. money: payouts, statements, refunds, pay and bank details ----- */
  'POST /api/payouts': run(WHY.money),
  'PATCH /api/payouts': run(WHY.money),
  'POST /api/payouts/run': run(WHY.money),
  'POST /api/statements/generate': run(WHY.money),
  'POST /api/statements/finalise': run(WHY.money),
  'POST /api/statements/unlock-final': run(WHY.money),
  'POST /api/owner-close/lock': run(WHY.money),
  'POST /api/owner-close/unlock': run(WHY.money),
  'POST /api/airbnb-recon/decisions': run(WHY.money),
  'POST /api/airbnb-recon/undo': run(WHY.money),
  'POST /api/airbnb-recon/journal': action(WHY.money),
  'POST /api/airbnb-recon/journal-accounts': run(WHY.money),
  'POST /api/airbnb-recon/income-types': run(WHY.money),
  'POST /api/airbnb-recon/upload': run(WHY.money),
  'POST /api/expenses': run(WHY.money),
  'POST /api/expenses/clean-charges': run(WHY.money),
  'POST /api/expenses/utilities': run(WHY.money),
  'POST /api/expenses/utilities/payment-requests': run(WHY.money),
  'POST /api/expenses/utilities/scan': run(WHY.money),
  'POST /api/expenses/utilities/scan/record': run(WHY.money),
  'POST /api/finance/payables': run(WHY.money),
  'PUT /api/finance/unit-pnl-limits': run(WHY.money),
  'POST /api/reservations/mark-paid-out': run(WHY.money),
  'POST /api/reservations': run(WHY.money),
  'POST /api/blocks': run(WHY.money),
  'POST /api/contracts': run(WHY.money),
  'POST /api/payment-vouchers': run(WHY.money),
  'POST /api/purchase-invoices': run(WHY.money),
  'POST /api/payroll/generate': run(WHY.money),
  'PUT /api/payroll/rules': action(WHY.money),
  'PUT /api/employees': run(WHY.money),
  'POST /api/penalties': run(WHY.money),
  'POST /api/holidays': run(WHY.money),
  'POST /api/holidays/load': run(WHY.money),
  // Reopened 24 Dec 2026 with its card. Each area the person holds in their own right is a row of
  // access_rules; "resetAll" deletes every one of them, and a change with level null deletes that one, putting the
  // area back on their position or department (functions/api/users/[id]/access.ts). The card names each area that
  // goes, the level they hold now, and what they would fall back to. Their own PASSWORD, two-step verification and
  // invites are untouched by this route and stay on the red line.
  'PUT /api/users/:id/access': {
    open: true, why: WHY.accounts,
    removal: {
      takes: "the permissions this person holds in their own right, which this takes off them",
      permanent: KEPT,
      part: true,
      set: {
        key: 'label', label: "this person's own permissions", list: a => listIn(a, 'areas'),
        saves: (body, a) => {
          const areas = new Map((listIn(a, 'areas') ?? []).map(r => [str(r.key), r]));
          const b = body && typeof body === 'object' && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
          return [
            ...(b.resetAll === undefined ? [] : [{ field: 'resetAll', now: 'not set', after: b.resetAll }]),
            ...asRows(b, 'changes').filter(c => c.level !== null && c.level !== undefined).map(c => ({ field: str(areas.get(str(c.area))?.label) || str(c.area), now: areas.get(str(c.area))?.override ?? 'from their position or department', after: c.level })),
          ];
        },
        scope: r => r.override !== null && r.override !== undefined,
        scopeNote: 'an area they get from their position or department, which this never changes',
        goes: (r, body) => {
          const b = body && typeof body === 'object' && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
          if (b.resetAll === true) return true;
          return asRows(b, 'changes').some(c => str(c.area) === str(r.key) && (c.level === null || c.level === undefined));
        },
      },
    },
  },

  // Reopened 24 Dec 2026 with its card. The grid saves what it is sent and DELETES every row whose id is in
  // "removed" (functions/_lib/workingHours.ts saveHours), so the card names each of those rows: whose hours, which
  // day, how many. A row the save merely rewrites is not a removal and is not on that list.
  'PUT /api/working-hours': {
    open: true, why: WHY.removal,
    removal: {
      takes: 'the saved working-hour rows this save removes',
      permanent: PERMANENT,
      part: true,
      set: {
        key: 'id', label: 'the working-hours grid', named: body => idsSent(body, 'removed'),
        // Each row with whose hours they are: the grid keeps the person's id beside the list of people.
        list: a => {
          const people = new Map((listIn(a, 'people') ?? []).map(p => [str(p.id), str(p.name)]));
          return listIn(a, 'entries')?.map(({ employeeId, ...r }) => ({ ...r, employee: people.get(str(employeeId)) || str(employeeId) })) ?? null;
        },
        goes: (r, body) => idsSent(body, 'removed').includes(str(r.id)),
        saves: (body, a) => {
          const people = listIn(a, 'people') ?? [], entries = listIn(a, 'entries') ?? [];
          return asRows(body, 'rows').map(r => {
            const who = people.find(p => (r.employeeId ? p.id === r.employeeId : r.cleanerId ? p.cleanerId === r.cleanerId : !!r.technicianId && p.technicianId === r.technicianId));
            const was = who ? entries.find(x => x.employeeId === who.id && x.date === r.date && x.department === r.department) : undefined;
            const { employeeId, cleanerId, technicianId, date, department, ...rest } = r;
            return { field: `${str(who?.name) || str(employeeId ?? cleanerId ?? technicianId)}, ${str(date)}, ${str(department)}`, now: was ? `hours: ${str(was.hours)}` : '(no hours yet)', after: Object.entries(rest).map(([k, v]) => `${k}: ${typeof v === 'object' ? JSON.stringify(v) : str(v)}`).join(', ') };
          });
        },
      },
    },
  },

  // Reopened 24 Dec 2026 with its card. The handler keeps the state holidays and sets the all-state ones to exactly
  // the list sent, so every all-state holiday whose date is NOT in that list is deleted
  // (functions/api/leaves/holidays.ts). The card names each of those days with its name, before anyone approves it.
  'PUT /api/leaves/holidays': {
    open: true, why: WHY.removal,
    removal: {
      takes: 'the staff holidays this list leaves out',
      permanent: PERMANENT,
      part: true,
      set: {
        key: 'date', label: 'the staff holiday list', list: a => listIn(a, 'data'),
        scope: r => r.state === null || r.state === undefined,
        scopeNote: 'a holiday that belongs to one state only, which this never changes',
        // Every all-state holiday whose date is not in the list sent is deleted.
        goes: (r, body) => !asRows(body).some(x => str(x.date) === str(r.date)),
      },
    },
  },
  'PUT /api/penalties/:id': action(WHY.money),
  // An owner's bank account number is never sent by the AI: the person types it on the approval card.
  'POST /api/owners/:id/accounts': {
    open: true, why: WHY.money, replySecret: true,
    // A new account has no number yet, so one must be typed (ownerBank.ts refuses a create without it).
    secret: { kind: 'code', key: 'accountNumber', label: 'Bank account number', min: 5 },
  },
  'PATCH /api/owners/:id/accounts/:accountId': {
    open: true, why: WHY.money, replySecret: true,
    // The handler keeps the number it has when the field is not sent, so the person types one only to change it.
    secret: { kind: 'code', key: 'accountNumber', label: 'New bank account number', min: 5, optional: true },
  },
  'PATCH /api/units/:id/bank-account': action(WHY.money),
  'POST /api/housekeeping/cleaning-invoices': run(WHY.money),
  'POST /api/housekeeping/clean-prices': run(WHY.money),
  'PUT /api/housekeeping/prices': run(WHY.money),
  'PUT /api/housekeeping/unit-prices': run(WHY.money),
  'POST /api/housekeeping/price-raise': run(WHY.money),
  'POST /api/housekeeping/plan': run(WHY.money),
  'POST /api/housekeeping/assign-building': run(WHY.money),
  'POST /api/tasks/bulk-assign': run(WHY.money),
  'POST /api/operations/service-prices': run(WHY.money),
  'PUT /api/maintenance/approval-rules': action(WHY.money),
  'PATCH /api/automations': run(WHY.money),
  'POST /api/pricing/batch': run(WHY.money),
  'POST /api/rates/bulk': run(WHY.money),
  'PUT /api/rates': run(WHY.money),

  /* ----- 6. the imports and the channel syncs ----- */
  'POST /api/reservations/import': run(WHY.imports),
  'POST /api/import/hostplatform': run(WHY.imports),
  'POST /api/import/hostplatform-api': run(WHY.imports),
  'POST /api/operations/service-prices/import': run(WHY.imports),
  'PATCH /api/integrations': run(WHY.imports),
  'POST /api/integrations/sync': run(WHY.imports),
  'POST /api/integrations/:provider/sync': run(WHY.imports),
  'POST /api/integrations/channex/full-sync': run(WHY.imports),
};

/** The rule for one route, or null. */
export function openRuleFor(method: string, path: string): OpenRule | null {
  if (mustNeverOpen(path)) return null;
  return OPEN_RULES[`${String(method ?? '').toUpperCase()} ${path}`] ?? null;
}

/**
 * The field app's own buttons. These are not shut by the connector: the ERP's own routes refuse anyone but the cleaner
 * or technician whose job it is (functions/api/field/*: `session.role !== 'technician'`, and the same for cleaners), so
 * a desk account the AI connects as can never run them, approval or not. Signing a job off from the desk is open
 * instead: POST /api/maintenance/issues/:id/complete, PUT /api/maintenance/issues/:id/items and POST /api/tasks/:id/complete.
 */
export const FIELD_APP_ONLY: readonly string[] = [
  'PATCH /api/field/tasks/:id/kind',
  'POST /api/field/tasks/:id/pick',
  'POST /api/field/repairs/:id/pick',
  'POST /api/field/repairs/:id/drop',
  'POST /api/field/repairs/:id/note',
  'POST /api/field/clock',
  'POST /api/field/leave',
  'POST /api/field/leave/:id/cancel',
];

/**
 * Opened in spirit but still shut, because no page shows the AI which row would go, so it could not be read and put in
 * front of the person before it ran (owner, 22 Dec 2026: a removal is only ever proposed when the row can be shown).
 * Each keeps its own reason in the catalog. Give any of them a read that finds the row and it can be opened here.
 */
export const STAYS_SHUT_FLUSHES_ROWS: ReadonlyArray<readonly [string, string]> = [
  ['POST /api/units/:id/channex-setup', 'Setting a unit up on Channex also empties the channel queue and the call log for every unit, not only this one. Nothing can be read and shown first, so it stays shut.'],
];

export const REMOVALS_WITH_NO_READABLE_ROW: ReadonlyArray<readonly [string, string]> = [
  ['DELETE /api/maintenance/issues/:id/windows/:wid', 'a visit window is its own row and no page reads one back, so the card could only have shown the job above it'],
  // vocab-ok: the routes' own addresses
  ['POST /api/housekeeping/cancel', 'it takes away a list of cleaning jobs at once, and no page reads those jobs back as one row'],
  // vocab-ok: the route's own address
  ['POST /api/housekeeping/overdue', 'it closes or takes away a list of overdue cleaning jobs at once, with no row to read'],
  ['DELETE /api/housekeeping/unit-prices', 'the scheduled price is found by unit, item and date in the address, not by an id any page reads'],
  ['DELETE /api/departments/positions/:id', 'positions are read inside their department, so the position row itself cannot be read and shown'],
  ['DELETE /api/employees', 'it takes away a list of employees at once, with no row to read'],
  ['DELETE /api/operations/job-invoices/:id', 'there is no page that reads one job invoice back'],
  ['DELETE /api/tasks/:id/photos/:docId', 'there is no page that reads a cleaning job\'s photos back'],
  ['DELETE /api/maintenance/issues/:id/photos/:docId', 'there is no page that reads a maintenance job\'s photos back'],
  ['POST /api/field/leave/:id/cancel', 'there is no page that reads one field leave request back'],
];

/** Every key in OPEN_RULES, for the catalog test. */
export const OPEN_KEYS: readonly string[] = Object.keys(OPEN_RULES);
