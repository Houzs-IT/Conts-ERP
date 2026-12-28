/**
 * The AI Connector never deletes anything (owner rule, 15 Dec 2026). A write route whose handler, or a helper it calls,
 * runs DELETE FROM or a soft delete (functions/_lib/mcpDeleteScanData.ts, scripts/gen-mcp-delete-scan.mjs) is
 * never offered, unless it is named here with the tables it may clear and the reason. Only two kinds of reason count:
 *
 *   own lines           the record's own child lines inside a whole-record edit (or the lines of the new record a
 *                       create makes: a fresh id, nothing to drop). `ownLines` names the body key and the field of the
 *                       record read before the change: a proposal that would leave fewer lines than the record has
 *                       now (a dropped line is a delete), or that cannot be checked, is refused (mcpCatalog.ts
 *                       ownLinesRefusal).
 *   internal recompute  derived rows the route rebuilds itself (an automatic job nobody has touched, a queue, the
 *                       person's sign-in sessions when they are deactivated): no record anyone keeps is removed.
 *
 * An override can never lift the rule itself: an HTTP DELETE, or a route whose address says delete, remove, destroy,
 * purge, trash, hide or archive (and the like), is never whatever this file says (mcpCatalog.ts isDeleteRoute).
 * Mirrors Houzs-IT/hookka-erp-testing src/api/lib/mcp-write-overrides.json (allowDelete).
 */
/** One list of lines a whole-record edit replaces: `body` is the key sent, `before` the key in the record read.
 *  `written` mirrors the handler: true for a sent line the handler writes. A line it would skip is a dropped line
 *  (the old ones are gone by then), so ownLinesRefusal refuses it (review of #1765, 15 Dec 2026). */
import { isRateRuleType } from './rate-cards';

export interface OwnLines { readonly body: string; readonly before: string; readonly written: (line: unknown) => boolean }
const isObj = (l: unknown): l is Record<string, unknown> => !!l && typeof l === 'object' && !Array.isArray(l);
export interface AllowDelete {
  readonly tables: readonly string[];
  readonly soft?: boolean;
  readonly why: 'own lines' | 'internal recompute';
  readonly reason: string;
  readonly ownLines?: readonly OwnLines[];
}
export interface WriteOverride { readonly allowDelete: AllowDelete }

const SESSIONS = 'Deactivating the person signs them out (their sign-in sessions end); no record of theirs is removed.';
const PIN_REQUEST = 'Their waiting request for a new PIN is cleared, because this gives them one.';
const CATEGORY_CHOICE = 'The categories this person or department may see are kept as rows: saving writes them again from the choice sent, which the card shows in full, before and after.';
const AUTO_JOBS = 'The automatic pass-key and cleaning jobs the reservation made are re-planned from it: only one nobody has touched (open, no cleaner or technician, not started, no photo) is removed, and a job someone is on is kept.';

export const WRITE_OVERRIDES: Readonly<Record<string, WriteOverride>> = {
  // internal recompute
  // Carding the 34, 24 Dec 2026: these end the person's own sign-ins exactly as the three PATCH routes below do, and
  // were shut only because nobody had written them down here. Their cards say in plain words that the person is
  // signed out everywhere and must sign in again.
  'POST /api/users': { allowDelete: { tables: ['pin_requests', 'user_sessions'], why: 'internal recompute', reason: `${SESSIONS} ${PIN_REQUEST} A new account has neither yet: the call is made all the same, so the id can never carry an old one.` } },
  'PATCH /api/users/:id': { allowDelete: { tables: ['user_roles', 'user_sessions'], why: 'internal recompute', reason: `${SESSIONS} The extra desk roles are written again from the position this saves.` } },
  'POST /api/housekeeping/cleaners/:id/access': { allowDelete: { tables: ['pin_requests', 'user_sessions'], why: 'internal recompute', reason: `${SESSIONS} ${PIN_REQUEST}` } },
  'POST /api/maintenance/technicians/:id/access': { allowDelete: { tables: ['pin_requests', 'user_sessions'], why: 'internal recompute', reason: `${SESSIONS} ${PIN_REQUEST}` } },
  'PATCH /api/employees/renovators/:id': { allowDelete: { tables: ['user_sessions'], why: 'internal recompute', reason: SESSIONS } },
  'PATCH /api/housekeeping/cleaners/:id': { allowDelete: { tables: ['user_sessions'], why: 'internal recompute', reason: SESSIONS } },
  'PATCH /api/maintenance/technicians/:id': { allowDelete: { tables: ['user_sessions'], why: 'internal recompute', reason: SESSIONS } },
  'PATCH /api/owners/:id': { allowDelete: { tables: ['user_sessions'], why: 'internal recompute', reason: 'Only a new sign-in email ends the owner\'s portal sessions, and no AI app may send that field (NEVER_FIELDS); no record of theirs is removed.' } },
  'PATCH /api/expenses/utilities/bills/:id': { allowDelete: { tables: ['owner_adjustments'], why: 'internal recompute', reason: 'The owner\'s share of the bill (its one charge adjustment) is written again from the new owner part; the bill itself is kept.' } },
  // Carding the 34, 24 Dec 2026: the same re-planning the PATCH routes below are already vetted for. A new stay, or
  // an imported one, plans its own pass-key and cleaning jobs; what the re-plan clears is a job nobody has touched.
  'POST /api/reservations': { allowDelete: { tables: ['maintenance_issues'], why: 'internal recompute', reason: AUTO_JOBS } },
  'POST /api/reservations/import': { allowDelete: { tables: ['maintenance_issues'], why: 'internal recompute', reason: AUTO_JOBS } },
  'POST /api/import/hostplatform-api': { allowDelete: { tables: ['maintenance_issues', 'tasks'], why: 'internal recompute', reason: AUTO_JOBS } },
  // Nights held for the owner's own stay plan their cleaning job the same way (28 Dec 2026); a repair block plans none.
  'POST /api/blocks': { allowDelete: { tables: ['maintenance_issues'], why: 'internal recompute', reason: `Only for an owner's own stay, which has just been made and has no job yet. ${AUTO_JOBS}` } },
  // The job's own cost line is written again from what it is signed off with; the job and its items are kept.
  'POST /api/maintenance/issues/:id/complete': { allowDelete: { tables: ['expenses'], why: 'internal recompute', reason: 'The one cost line this job put on the owner is written again from the amount it is signed off with; the job itself, its items and every other cost are kept.' } },
  // A penalty's lines are its own: the draft is saved by writing them again, and a create has none to drop.
  'POST /api/penalties': { allowDelete: { tables: ['worker_penalty_lines'], why: 'own lines', reason: 'A new penalty: its lines are written as it is made, and a fresh id can hold none of anyone else\'s.' } },
  'PUT /api/penalties/:id': { allowDelete: { tables: ['worker_penalty_lines'], why: 'own lines', reason: 'The draft\'s own lines are written again as it is saved; this route takes no line of its own (it sends only submit and reason), so none can be dropped.' } },
  // A person's or a department's category choice is kept as rows: saving writes them again from the choice sent,
  // and the card shows that choice in full, before and after. No record of anyone's is removed.
  'PUT /api/users/:id/category-access': { allowDelete: { tables: ['person_category_access'], why: 'internal recompute', reason: CATEGORY_CHOICE } },
  'PUT /api/departments/:id/category-access': { allowDelete: { tables: ['department_category_access'], why: 'internal recompute', reason: CATEGORY_CHOICE } },
  // A unit's own price for one service is a row: sending that price empty puts the unit back on the standard price,
  // which the card shows as the field going empty. Nothing else of the unit is touched.
  'PUT /api/housekeeping/unit-prices': { allowDelete: { tables: ['unit_cleaning_prices', 'unit_service_prices'], why: 'internal recompute', reason: "A unit's own price for one service is kept as a row: an empty price puts that service back on the standard price, and the card shows the price going empty. No other price of the unit is touched." } },
  'PATCH /api/properties/:id': { allowDelete: { tables: ['maintenance_issues'], why: 'internal recompute', reason: AUTO_JOBS } },
  'PATCH /api/reservations/:id': { allowDelete: { tables: ['maintenance_issues', 'tasks'], why: 'internal recompute', reason: AUTO_JOBS } },
  'PATCH /api/reservations/:id/dates': { allowDelete: { tables: ['maintenance_issues', 'tasks'], why: 'internal recompute', reason: AUTO_JOBS } },
  'PATCH /api/reservations/:id/details': { allowDelete: { tables: ['maintenance_issues'], why: 'internal recompute', reason: AUTO_JOBS } },
  'POST /api/reservations/:id/cancel': { allowDelete: { tables: ['maintenance_issues', 'tasks'], why: 'internal recompute', reason: `A cancel, not a delete: the reservation is kept. ${AUTO_JOBS}` } },
  'POST /api/reservations/:id/duplicate': { allowDelete: { tables: ['maintenance_issues'], why: 'internal recompute', reason: AUTO_JOBS } },
  'POST /api/reservations/:id/unit-move': { allowDelete: { tables: ['company_late_changes', 'owner_adjustments'], why: 'internal recompute', reason: 'The late changes of a locked month are worked out again for the old and the new unit (ownerLocks.ts syncLate); the reservation is kept.' } },
  // Make final, 28 Dec 2026: the balance of a unit that is short is one charge the system writes on a later month
  // (carryOver.ts), as the late changes above are. Nothing of it exists before the first Make final of a month.
  'POST /api/statements/finalise': { allowDelete: { tables: ['owner_adjustments'], why: 'internal recompute', reason: 'The balance a month carried to a later one is written again from the new figures when that month is made final once more. Only that charge of the system\'s own is replaced, and only while no final statement or O2 lock has it: one that somebody typed is never touched.' } },
  // POST /api/units/:id/channex-setup is not allowed: its queue flush also deletes sent rows and the call log for every
  // unit (review of #1765), so it is never through the AI Connector.
  // the lines of a new record (a fresh id: nothing to drop)
  'POST /api/housekeeping/tasks': { allowDelete: { tables: ['task_cleaners'], why: 'own lines', reason: 'The new job\'s own cleaner list, written as it is made.' } },
  'POST /api/maintenance/issues': { allowDelete: { tables: ['maintenance_job_items'], why: 'own lines', reason: 'The new job\'s own item lines, written as it is made.' } },
  'POST /api/units': { allowDelete: { tables: ['unit_expenses', 'unit_parking_bays'], why: 'own lines', reason: 'The new unit\'s own expense and parking bay lines, written as it is made.' } },
  // own lines inside a whole-record edit
  'POST /api/housekeeping/tasks/:id/assign': { allowDelete: { tables: ['task_cleaners'], why: 'own lines', reason: 'Assign or unassign: the job\'s own cleaner list is replaced by the one sent (cleanerIds: [] unassigns everyone). Who is on the job changes; no job or person is removed.' } },
  'PATCH /api/rate-cards/:id': { allowDelete: { tables: ['delivery_rate_rules'], why: 'own lines', reason: 'The rate card\'s own rules, replaced when rules are sent: never fewer than it has now.', ownLines: [{ body: 'rules', before: 'rules', written: l => isObj(l) && isRateRuleType(l.ruleType) }] } },
  'PATCH /api/units/:id': { allowDelete: { tables: ['channex_outbox', 'unit_expenses', 'unit_parking_bays'], why: 'own lines', reason: 'The unit\'s own expense and parking bay lines, replaced when sent (never fewer than it has now), and its unsent channel queue when its purpose changes.', ownLines: [{ body: 'expenses', before: 'expenses', written: l => isObj(l) && typeof l.category === 'string' && l.category.trim() !== '' }, { body: 'parkingBays', before: 'parkingBays', written: l => isObj(l) && typeof l.lotNumber === 'string' && l.lotNumber.trim() !== '' }] } },
};
