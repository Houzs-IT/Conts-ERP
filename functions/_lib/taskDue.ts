import { CLEAN_KINDS_SQL } from './cleaning';

/** The one definition of "a task the overdue sweep marks", shared by the sweep (cronJobs.ts) and the
 *  Background jobs health card (systemHealth.ts). They used to carry two hand-written copies: the sweep
 *  required an ISO timestamp (`...T...`) in due_at while the card accepted any string, so a task whose
 *  due_at had no time part was counted by the card forever and never marked by the sweep — the card read
 *  "1 job past due and not marked overdue" every day about a row the sweep could not see.
 *
 *  due_at is text in the schema. Three shapes exist:
 *  - an ISO timestamp: due when that moment has passed;
 *  - a bare date (no time): due when that day is over in Malaysia;
 *  - anything else: unreadable — counted by UNREADABLE_DUE_TASKS_SQL so it reaches a person instead of
 *    sitting invisible to both the sweep and the card.
 */
export const OPEN_TASK_STATES_SQL = `('open','assigned','in_progress','reopened')`;

const ISO_TS = `~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T'`;
const DATE_ONLY = `~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'`;

/** The states the sweep turns into Overdue, and so the only ones the health card can call unmarked. A job someone
 *  has started is left "in progress": moving it put Start back on the cleaner's phone and hid Mark complete while
 *  they were cleaning (31 Dec 2026). Every screen reads lateness from the deadline, so it still shows as overdue. */
export const SWEEP_MARKS_STATES = ['open', 'assigned', 'reopened'];

/** WHERE fragment; bind two parameters in this order: an ISO timestamp, then a Malaysia day (YYYY-MM-DD). */
export const OVERDUE_TASKS_SQL = `state IN ${OPEN_TASK_STATES_SQL} AND kind NOT IN ${CLEAN_KINDS_SQL} AND due_at IS NOT NULL
      AND ((due_at ${ISO_TS} AND due_at::timestamptz < ?::timestamptz) OR (due_at ${DATE_ONLY} AND due_at::date < ?::date))`;

/** WHERE fragment, no parameters: open tasks whose due_at neither shape can read. */
export const UNREADABLE_DUE_TASKS_SQL = `state IN ${OPEN_TASK_STATES_SQL} AND kind NOT IN ${CLEAN_KINDS_SQL} AND due_at IS NOT NULL
      AND NOT (due_at ${ISO_TS}) AND NOT (due_at ${DATE_ONLY})`;

/** The Malaysia calendar day an ISO moment falls on. */
export const mytDayOf = (iso: string): string => new Date(Date.parse(iso) + 8 * 3600e3).toISOString().slice(0, 10);
