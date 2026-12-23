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
const AUTO_JOBS = 'The automatic pass-key and cleaning jobs the reservation made are re-planned from it: only one nobody has touched (open, no cleaner or technician, not started, no photo) is removed, and a job someone is on is kept.';

export const WRITE_OVERRIDES: Readonly<Record<string, WriteOverride>> = {
  // internal recompute
  // Carding the 34, 24 Dec 2026: these end the person's own sign-ins exactly as the three PATCH routes below do, and
  // were shut only because nobody had written them down here. Their cards say in plain words that the person is
  // signed out everywhere and must sign in again.
  'POST /api/users': { allowDelete: { tables: ['user_sessions'], why: 'internal recompute', reason: `${SESSIONS} A new account has none yet: the call is made all the same, so the id can never carry an old one.` } },
  'PATCH /api/users/:id': { allowDelete: { tables: ['user_roles', 'user_sessions'], why: 'internal recompute', reason: `${SESSIONS} The extra desk roles are written again from the position this saves.` } },
  'POST /api/housekeeping/cleaners/:id/access': { allowDelete: { tables: ['user_sessions'], why: 'internal recompute', reason: SESSIONS } },
  'POST /api/maintenance/technicians/:id/access': { allowDelete: { tables: ['user_sessions'], why: 'internal recompute', reason: SESSIONS } },
  'PATCH /api/employees/renovators/:id': { allowDelete: { tables: ['user_sessions'], why: 'internal recompute', reason: SESSIONS } },
  'PATCH /api/housekeeping/cleaners/:id': { allowDelete: { tables: ['user_sessions'], why: 'internal recompute', reason: SESSIONS } },
  'PATCH /api/maintenance/technicians/:id': { allowDelete: { tables: ['user_sessions'], why: 'internal recompute', reason: SESSIONS } },
  'PATCH /api/expenses/utilities/bills/:id': { allowDelete: { tables: ['owner_adjustments'], why: 'internal recompute', reason: 'The owner\'s share of the bill (its one charge adjustment) is written again from the new owner part; the bill itself is kept.' } },
  'PATCH /api/properties/:id': { allowDelete: { tables: ['maintenance_issues'], why: 'internal recompute', reason: AUTO_JOBS } },
  'PATCH /api/reservations/:id': { allowDelete: { tables: ['maintenance_issues', 'tasks'], why: 'internal recompute', reason: AUTO_JOBS } },
  'PATCH /api/reservations/:id/dates': { allowDelete: { tables: ['maintenance_issues', 'tasks'], why: 'internal recompute', reason: AUTO_JOBS } },
  'PATCH /api/reservations/:id/details': { allowDelete: { tables: ['maintenance_issues'], why: 'internal recompute', reason: AUTO_JOBS } },
  'POST /api/reservations/:id/cancel': { allowDelete: { tables: ['maintenance_issues', 'tasks'], why: 'internal recompute', reason: `A cancel, not a delete: the reservation is kept. ${AUTO_JOBS}` } },
  'POST /api/reservations/:id/duplicate': { allowDelete: { tables: ['maintenance_issues'], why: 'internal recompute', reason: AUTO_JOBS } },
  'POST /api/reservations/:id/unit-move': { allowDelete: { tables: ['company_late_changes', 'owner_adjustments'], why: 'internal recompute', reason: 'The late changes of a locked month are worked out again for the old and the new unit (ownerLocks.ts syncLate); the reservation is kept.' } },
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
