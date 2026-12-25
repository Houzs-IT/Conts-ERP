/**
 * The first line of a card: THIS change on THIS record, in the screen's words. A catalog summary tells the AI app all
 * an action can do; the person reads only what this one does. Braces mark where the record goes:
 * "Change {a reservation}" reads "Change reservation HMABC123 (guest name, unit)". An action with no line here already
 * has a summary that names one change.
 */
import type { CatalogEntry } from './mcpCatalog';
import { valueWords } from './mcpWords';

type Sent = Record<string, unknown>;
type Title = string | ((sent: Sent, action: string) => string);

const given = (s: Sent, ...keys: string[]) => keys.filter(k => s[k] !== undefined);
const only = (s: Sent, ...keys: string[]) => Object.keys(s).length > 0 && Object.keys(s).every(k => keys.includes(k));
const word = (v: unknown) => String(v ?? '').toLowerCase();
/** A list entry that can be renamed, hidden or shown. */
const listEntry = (noun: string): Title => s =>
  only(s, 'name') ? `Rename {a ${noun}}` : only(s, 'isActive') ? (s.isActive ? `Show {a ${noun}} on the list` : `Hide {a ${noun}} from the list`) : `Change {a ${noun}}`;

export const TITLES: Readonly<Record<string, Title>> = {
  reservation_status: s => {
    const to = word(s.status ?? s.state);
    return to === 'checked_in' ? 'Check in {a reservation}' : to === 'checked_out' ? 'Check out {a reservation}'
      : to === 'no_show' ? 'Mark {a reservation} as a no-show' : to === 'cancelled' ? 'Cancel {a reservation}'
        : to === 'confirmed' ? 'Put {a reservation} back to confirmed' : 'Change the status of {a reservation}';
  },
  reservation_details: s => only(s, 'staffNotes') ? 'Change the staff notes on {a reservation}' : only(s, 'selfCheckIn') ? 'Change self check-in for {a reservation}'
    : only(s, 'checkInTime', 'checkOutTime') ? 'Change the check-in or checkout time of {a reservation}' : 'Change details of {a reservation}',
  cleaning_job_update: s => only(s, 'day', 'scheduledFor', 'dueAt') ? 'Move {a cleaning job} to another time' : 'Change {a cleaning job}',
  maintenance_job_update: s => word(s.state) === 'reopened' ? 'Reopen {a repair job}' : 'Change {a repair job}',
  approvals_create: s => given(s, 'decision').length ? (/^approv/.test(word(s.decision)) ? 'Approve {a payment request}' : 'Reject {a payment request}') : 'Decide {a payment request}',
  leaves_decide: s => word(s.decision) === 'approve' ? 'Approve {a leave request}' : word(s.decision) === 'reject' ? 'Reject {a leave request}' : 'Decide {a leave request}',
  payroll_status: s => { const a = word(s.action); return /^approv/.test(a) ? 'Approve {a pay slip}' : /^(pay|paid)/.test(a) ? 'Mark {a pay slip} as paid' : /^reopen/.test(a) ? 'Reopen {a pay slip}' : 'Change {a pay slip}'; },
  penalties_decide: (_s, a) => a === 'submit' ? 'Send {a pay penalty} for approval' : a === 'approve' ? 'Approve {a pay penalty}' : a === 'reject' ? 'Reject {a pay penalty}' : a === 'revoke' ? 'Withdraw {a pay penalty}' : 'Change {a pay penalty}',
  reviews_guest_reviews_decide: (_s, a) => a === 'approve' ? 'Approve and send {a review of a guest}' : a === 'retry' ? 'Send {a review of a guest} again' : a === 'discard' ? 'Discard {a review of a guest}' : 'Decide {a review of a guest}',
  payouts_update: s => word(s.state) === 'paid' ? 'Mark {a payout} as paid' : word(s.state) === 'failed' ? 'Mark {a payout} as failed' : 'Change {a payout}',
  banks_update: listEntry('bank'),
  unit_bed_sizes_update: listEntry('bed size'),
  unit_layout_types_update: listEntry('layout type'),
  punch_sites_update: s => only(s, 'radiusM') ? 'Change the radius of {a clock-in site}' : only(s, 'isActive') ? (s.isActive ? 'Switch on {a clock-in site}' : 'Switch off {a clock-in site}') : 'Change {a clock-in site}',
  reviews_settings_set: s => s.aiDrafts === false ? 'Switch AI review drafts off' : s.aiDrafts === true ? 'Switch AI review drafts on' : 'Change the AI review draft setting',
  reviews_guest_reviews_run: 'Run the guest review rules now',
  maintenance_task_types_prices_set: 'Set the prices of {a job kind}',
  operations_service_prices_update: 'Change {a service item}',
  reservations_dates_update: 'Change the dates of {a reservation}',
  departments_positions: 'Add a position to a department',
  units_readiness_update: 'Set the readiness of {a unit}',
  units_update: 'Change the details of {a unit}',
  units_bank_account_update: 'Choose the owner bank account {a unit} pays out to',
  units_contract_set: 'Change the owner contract of {a unit}',
  units_channels_lookup: 'Look up a channel hotel ID for {a unit}',
  properties_channels_lookup: 'Look up a channel hotel ID for {a building}',
  properties_update: 'Change {a building}',
  owners_create: 'Add an owner',
  owners_update: 'Change the details of {an owner}',
  owners_adjustments_update: 'Change a charge or credit on the statement of {an owner}',
  contracts_update: 'Change the terms of {an owner contract}',
  guests_update: 'Change the profile of {a guest}',
  guests_merge: 'Merge {a guest} into the one you keep',
  housekeeping_guest_left: 'Mark that the guest has left',
  housekeeping_cleaners_access: 'Give {a cleaner} app access or a new PIN',
  maintenance_technicians_access: 'Give {a technician} app access or a new PIN',
  housekeeping_tasks_checklist_create: 'Tick a checklist item on {a cleaning job}',
  airbnb_recon_upload: 'Load Airbnb transaction files',
  expenses_update: 'Change {an expense}',
  maintenance_issues_complete: 'Close {a repair job} with its final amount',
  employees_set: 'Save the HR record of {an employee}',
  messages_create: 'Send a message to a guest',
  messages_threads_draft: 'Draft a reply to a guest',
  reviews_draft: 'Draft a reply to a review',
  statements_send: 'Email owner statements to the owners',
  owners_invite: 'Invite {an owner} to the owner portal',
  users_resend_invite: 'Send the invitation of {a user} again',
  rate_cards_compute: 'Price a trip against a rate card',
  rate_cards_update: 'Change {a carrier rate card}',
  departments_delete: 'Delete {a department}',
  departments_update: 'Change {a department}',
  users_update: 'Change {a user}',
  user_access_set: 'Change the permissions of {a user}',
  access_credentials_create: 'Add a door code or pass key to a unit',
  access_credentials_update: 'Change a door code or pass key',
  working_hours_set: 'Save the working hours table',
  leaves_holidays_set: 'Replace the staff holiday list',
};

/** Who or where the record is about, as the record that was read names them: the guest and the unit first. */
const WHO = [['guestName', 'guest_name'], ['unitName', 'unit_name', 'unitCode', 'unit_code'], ['ownerName', 'owner_name'], ['supplierName', 'supplier_name'], ['customerName', 'customer_name'], ['employeeName', 'employee_name']];
function parties(before: Sent | null, not: string): string[] {
  if (!before) return [];
  const nested = Object.values(before).filter((v): v is Sent => !!v && typeof v === 'object' && !Array.isArray(v));
  const out: string[] = [];
  for (const keys of WHO) {
    const v = [before, ...nested].flatMap(r => keys.map(k => r[k])).find((x): x is string => typeof x === 'string' && !!x.trim());
    const said = v ? valueWords('name', v.trim()) : '';
    if (said && !not.includes(said) && !out.includes(said) && out.length < 2) out.push(said);
  }
  return out;
}

/** The first line. `record` is the number or name staff use, "" for a new record. */
export function titleLine(e: Pick<CatalogEntry, 'id' | 'summary'>, a: { record: string; before: Sent | null; body: unknown; path: string }): string {
  const sent = a.body && typeof a.body === 'object' && !Array.isArray(a.body) ? a.body as Sent : {};
  const t = TITLES[e.id];
  const title = typeof t === 'function' ? t(sent, a.path.split('?')[0].split('/').pop() ?? '') : t ?? e.summary;
  const who = parties(a.before, a.record);
  const named = a.record ? [a.record, who.length ? `(${who.join(', ')})` : ''].filter(Boolean).join(' ') : '';
  const slot = /\{an? ([^}]*)\}/;
  if (slot.test(title)) return title.replace(slot, (all, noun: string) => (named ? `${noun} ${named}` : all.slice(1, -1)));
  return named ? `${title}: ${named}` : title;
}
