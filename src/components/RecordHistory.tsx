import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { api, errorMessage } from '../lib/api';
import { rm, date, dateTime, humanize, monthLabel, count, plural, personName } from '../lib/format';
import { ROLE_LABEL, CHANNEL } from '../lib/vocabulary';
import { Skeleton } from './States';
import { StaleBanner } from './DataState';
import Icon from './Icon';
import { Drawer } from './Dialog';
import { CATEGORY as REPAIR_CATEGORY } from './ops/OpsUi';
import { PAYER_LABEL, CATEGORY_LABEL, MODEL, typeOf, codeName, type ContractType } from '../lib/revenueModel';
import { useContractTypes } from '../lib/useContractTypes';
import { statusLabel, type StatusEntity } from '../lib/status';
import { TASK_CATEGORY_LABEL, TASK_FLAG_LABEL, isTaskCategory } from '../lib/maintenanceTaskTypes';
import { RENT_BY, tenantBillsText } from '../lib/managedRent';
import { CloseButton } from './CloseButton';
import { useMedia } from '../lib/useMedia';

/* ------------------------------------------------------------------ *
 * The History panel on every detail view: who changed what and when, field by field,
 * read from the audit trail (GET /api/audit?entityTable=&entityId=). A person's change
 * shows their initials; a change made by the system (Channex, the scheduled job) or by an
 * import is marked as such so nobody mistakes it for someone's edit.
 * ------------------------------------------------------------------ */

export interface HistoryEntry {
  id: number; actorId: string | null; actorLabel: string; actorRole: string | null; actorKind: 'person' | 'system' | 'import';
  action: string; entityTable: string; entityId: string; before: unknown; after: unknown; source: string | null; occurredAt: string;
}
interface Payload { data: HistoryEntry[]; total: number; page: number; pageSize: number; names?: Record<string, string> }

/** What happened, as a phrase after the person's name. Anything not listed reads from its code. The System health
 *  feed reads the same words (src/lib/auditFeedWords.ts). */
export const ACTION: Record<string, string> = {
  'reservation.create': 'created this reservation', 'reservation.duplicate': 'created this reservation as a copy',
  'reservation.status': 'changed the status', 'reservation.cancel': 'cancelled the reservation', 'reservation.dates': 'changed the dates',
  'reservation.amount': 'changed the guest total',
  'reservation.details': 'changed the details', 'reservation.prepare': 'prepared the check-in', 'reservation.payment': 'recorded a payment',
  'reservation.late_checkout': 'requested a late checkout', 'reservation.late_checkout_paid': 'recorded a paid late checkout',
  'reservation.late_checkout_cancelled': 'cancelled a late checkout request',
  'reservation.payment_removed': 'removed a payment', 'reservation.block_released': 'released the calendar block',
  'reservation.side_effect_failed': 'hit a problem finishing a status change',
  'reservation.block': 'held these dates', 'document.issue': 'issued a document', 'document.void': 'voided a document', 'message.send': 'sent a message',
  'channex.booking_created': 'received this reservation from the channel', 'channex.booking_updated': 'received a change from the channel',
  'channex.booking_cancelled': 'received a cancellation from the channel', 'channex.booking_clash': 'found it clashes with another reservation',
  'channex.availability_failed': 'could not update the channels',
  'guest.create': 'added this guest', 'guest.update': 'edited the guest', 'guest.merge': 'merged a duplicate guest into this one', 'guest.id_revealed': 'viewed the full ID number',
  'unit.create': 'added this unit', 'unit.update': 'edited the unit', 'unit.block': 'blocked the unit', 'unit.readiness_change': 'changed readiness',
  'unit.channex_map': 'linked the unit to Channex', 'unit.channex_unmap': 'unlinked the unit from Channex', 'unit.channex_setup': 'set the unit up on Channex',
  'channel.connect': 'connected a channel', 'channel.disconnect': 'disconnected a channel', 'channex.enqueue_failed': 'could not send an update to the channels',
  'owner.create': 'added this owner', 'owner.update': 'edited the owner', 'owner.invite': 'invited the owner to the portal', 'owner.notify': 'messaged the owner', 'owner.delete': 'deleted the owner', 'owner.view_as': 'opened the owner portal as this owner',
  'contract.create': 'created the contract', 'contract.update': 'edited the contract', 'contract.renew': 'started a new contract', 'contract.extend': 'extended the contract',
  'statement.generate': 'generated the statement', 'statement.finalise': 'marked the statement final', 'statement.send': 'sent the statement', 'statement.adjust': 'adjusted the statement',
  'owner_ledger.record': 'recorded what owners are owed in the books',
  'owner_ledger.pay': 'recorded owners as paid',
  'payout.create': 'created the owner payout', 'payout.run': 'started an owner payout run', 'payout.processing': 'marked it processing', 'payout.paid': 'marked it paid', 'payout.failed': 'marked it failed',
  'expense.create': 'recorded the expense', 'expense.update': 'edited the expense', 'expense.delete': 'deleted the expense',
  'task.assign': 'assigned the cleaning job', 'task.assign_cleaner': 'assigned the cleaning job', 'task.start': 'started the cleaning job', 'task.complete': 'finished the cleaning job',
  'task.edit': 'edited the cleaning job', 'task.reschedule': 'moved the cleaning job', 'task.photo': 'added a photo', 'task.checklist_add': 'added a checklist item',
  'task.guest_left': 'marked the guest as left', 'task.guest_left_undo': 'undid "guest left"', 'task.remove': 'removed the cleaning job', 'task.overdue': 'marked it overdue',
  'housekeeping.create': 'created the cleaning job', 'expense.clean_charge_failed': 'could not charge for the cleaning job',
  'maintenance.create': 'reported the problem', 'maintenance.assign': 'assigned the job', 'maintenance.edit': 'edited the job', 'maintenance.start': 'started the job',
  'maintenance.end': 'finished the work', 'maintenance.complete': 'closed the job', 'maintenance.reopen': 'reopened the job',
  'maintenance.request_approval': "asked for the owner's approval", 'maintenance.approve': 'approved the quote', 'maintenance.decline': 'declined the quote',
  'maintenance.window_add': 'planned a visit', 'maintenance.window_remove': 'removed a visit', 'maintenance.photo': 'added a photo', 'maintenance.document': 'added a document',
  'maintenance.exchange': 'swapped a part', 'maintenance.block_released': 'gave the blocked nights back',
  'maintenance.support': 'asked the office for support', 'maintenance.support_given': 'cleared the support request',
  'maintenance.no_job': 'closed the report: no job needed', 'maintenance.need_outsource': 'finished the check: it needs a contractor',
  'maintenance.job_list.add': 'added this job to the job list', 'maintenance.job_list.update': 'edited the job', 'maintenance.job_list.retire': 'retired the job',
  'maintenance.job_list.price': 'set the prices', 'maintenance.job_list.price_remove': 'took away a dated price',
  'user.invite': 'invited this person', 'user.update': 'edited the account', 'user.reset_link': 'made a password reset link', 'user.resend_invite': 'resent the invitation',
  'user.permission_change': 'changed permissions', 'user.category_access_change': 'changed the product categories they can see', 'department.category_access_change': 'changed the product categories this department can see', 'user.view_as': 'viewed the system as this person',
  'account.password_changed': 'changed the password', 'account.password_reset_completed': 'reset the password',
};

/** How a field is called on screen, and how its value is shown. */
type Kind = 'money' | 'pct' | 'date' | 'when' | 'state' | 'role' | 'channel' | 'bool' | 'name' | 'text';
const FIELD: Record<string, [string, Kind?]> = {
  state: ['Status', 'state'], status: ['Status', 'state'], readiness: ['Readiness', 'state'], reason: ['Reason'],
  checkIn: ['Check-in', 'date'], checkOut: ['Checkout', 'date'], checkInTime: ['Check-in time'], checkOutTime: ['Checkout time'],
  grossBookingValue: ['Guest total', 'money'], amount: ['Amount', 'money'], finalAmount: ['Final amount', 'money'], quotedAmount: ['Quote', 'money'], contractorAmount: ['Amount owed', 'money'],
  // vocab-ok: Net Payout to Owner is the owner report's exact wording
  netPayout: ['Net Payout to Owner', 'money'], grossSen: ['Guest total', 'money'], feeSen: ['Service fee', 'money'], managementFee: ['Operator share', 'money'],
  expensesTotal: ['Expenses', 'money'], adjustmentsTotal: ['Owner Adjustments', 'money'],
  fee: ['Operator share', 'pct'], managementFeePct: ['Operator share', 'pct'], defaultManagementFeePct: ['Default operator share', 'pct'],
  receivedOn: ['Received on', 'date'], incurredOn: ['Date', 'date'], renewsOn: ['Renews on', 'date'], startsOn: ['Starts on', 'date'],
  contractStartsOn: ['Contract starts', 'date'], contractRenewsOn: ['Contract renews', 'date'],
  startsAt: ['From', 'when'], endsAt: ['Until', 'when'], scheduledFor: ['Scheduled for', 'when'], dueAt: ['Due', 'when'], guestLeftAt: ['Guest left', 'when'], endedAt: ['Work finished', 'when'], startedAt: ['Started', 'when'], supportRequestedAt: ['Support asked', 'when'],
  role: ['Role', 'role'], channel: ['Channel', 'channel'], isActive: ['Active', 'bool'], photoWaived: ['Photo waived', 'bool'], blocksUnit: ['Blocks the unit', 'bool'],
  assigneeId: ['Assigned to', 'name'], cleanerId: ['Cleaner', 'name'], managerId: ['Reports to', 'name'], unitId: ['Unit', 'name'], ownerId: ['Owner', 'name'], buildingId: ['Building', 'name'],
  movedFrom: ['Moved from', 'name'], movedTo: ['Moved to', 'name'],
  assignee: ['Assigned to'], assigneeKind: ['In-house or contractor', 'state'], chargeTo: ['Paid by', 'state'], category: ['Category', 'state'], urgency: ['Urgency', 'state'],
  fullName: ['Name'], displayName: ['Name'], email: ['Email'], phone: ['Phone'], title: ['Title'], detail: ['Details'], note: ['Note'], notes: ['Notes'], staffNotes: ['Staff notes'],
  model: ['Contract type', 'state'], period: ['Period'], kind: ['Kind', 'state'], method: ['Method', 'state'], reference: ['Reference'], externalRef: ['Booking reference'],
  listingName: ['Listing name'], unitNumber: ['Unit number'], unitCode: ['Unit code'], building: ['Building'], owner: ['Owner'], package: ['Package'], term: ['Term'],
  split: ['Split'], splitValue: ['Split value'], guaranteePeriod: ['Guarantee period'], bedrooms: ['Bedrooms'], address: ['Address'],
  ownerBankOrId: ['Owner bank or ID details'], monthlyCosts: ['Monthly costs'], tasksRemoved: ['Unstarted jobs removed'], run: ['Owner payout run'], failureReason: ['Why it failed'],
  quantity: ['Quantity'], stockOnHand: ['Left in stock'],
  employment: ['In-house or outsourced', 'state'], via: ['Through', 'state'], label: ['Item'], ownerApprovalRequired: ['Needs owner approval', 'bool'], released: ['Released', 'state'],
  blockFrom: ['From', 'date'], blockTo: ['Until', 'date'], copiedFrom: ['Copied from', 'name'], otaName: ['Channel'],
  type: ['Document', 'state'], docNo: ['Document number'], voided: ['Voided', 'bool'],
  // A contract's terms (contract.update / renew / extend).
  contractCode: ['Contract type'], code: ['Code'], revenueModel: ['Income model'], agentPct: ['Agent share', 'pct'], agentName: ['Agent'],
  rent: ['Rent', 'money'], guarantee: ['Monthly minimum', 'money'], yearlyGuarantee: ['Yearly minimum', 'money'], tenantName: ['Tenant'],
  endsOn: ['Ends on', 'date'], notRenewed: ['Not renewed', 'bool'], agreement: ['Agreement'],
  rentCollectedBy: ['Rent collected by'], tenantPays: ['Bills the tenant pays'],
  countryCode: ['Nationality'], idType: ['ID type'], idNumber: ['ID number'], dateOfBirth: ['Date of birth'], language: ['Language'],
  // A kind of job on the maintenance job list (migration 0459).
  name: ['Name'], deptCharge: ['Department charge', 'money'], techPay: ['Technician pay', 'money'], effectiveFrom: ['From', 'date'],
  asksOutsource: [TASK_FLAG_LABEL.asksOutsource, 'bool'], needsCheckTarget: [TASK_FLAG_LABEL.needsCheckTarget, 'bool'], needsFreeText: [TASK_FLAG_LABEL.needsFreeText, 'bool'],
  directOutsource: [TASK_FLAG_LABEL.directOutsource, 'bool'], withHelper: [TASK_FLAG_LABEL.withHelper, 'bool'], sortOrder: ['Place in the list'], active: ['Active', 'bool'],
  // A job added from the job list (migration 0461): the kind, by name.
  taskType: ['Job list'],
  // Why a job waits for the office (migration 0462): Damage report until the office makes it a job.
  officeReason: ['Waiting for office', 'state'],
  // The phone's Done, Need outsource and Hand to the office (migration 0465).
  helper: ['Helped by'], handedOverBy: ['Handed to the office by'], categories: ['Repairs needed'],
};
const ID_TYPE: Record<string, string> = { mykad: 'MyKad', passport: 'Passport', other: 'Other ID' };
const countryLabel = (code: string) => { try { return new Intl.DisplayNames(['en'], { type: 'region' }).of(code) ?? code; } catch { return code; } };
/** Kept in the record for the system's own use; nothing a person needs to read. */
const HIDDEN = new Set(['taskTypeId', 'helperTechnicianId', 'fromIssueId', 'jobs', 'moveId', 'documentId', 'windowId', 'channexBookingId', 'statementId', 'amountSource', 'sourceTaskId', 'reservationId', 'maintenanceIssueId', 'issueId', 'paymentId', 'otaBookingId', 'clashingReservationId', 'checked', 'created', 'fields', 'hasEmail', 'hasPhone', 'overlaps', 'splitFrom', 'previous', 'sharedPrevious']);

/** Who reported a repair, in the words the Maintenance screen uses. */
const REPORTED_BY: Record<string, string> = { guest: 'Guest', cleaner: 'Cleaner', inspection: 'Inspection', staff: 'Office' };

const labelOf = (k: string) => FIELD[k]?.[0] ?? humanize(k.replace(/([a-z])([A-Z])/g, '$1_$2'));

/** Which status vocabulary a record's state reads from, so History says what that record's own screen says. */
const STATE_OF: Record<string, StatusEntity> = {
  reservations: 'booking', units: 'readiness', owner_statements: 'statement', payouts: 'payout', tasks: 'task', maintenance_issues: 'task',
};
const ASSIGNEE_KIND: Record<string, string> = { in_house: 'In-house', contractor: 'Contractor' };

/** A stored code in the words the rest of the app uses for it; null when the field has no list of its own. */
/** A cleaning job's kind in the words the Cleaning board uses. */
const CLEAN_KIND: Record<string, string> = { turnover: 'Basic clean', deep_clean: 'Deep clean', light_clean: 'Light clean' };

function known(k: string, v: string, table: string, types: readonly ContractType[]): string | null {
  if (table === 'tasks' && k === 'kind' && CLEAN_KIND[v]) return CLEAN_KIND[v];
  if (table === 'tasks' && (k === 'state' || k === 'status') && v === 'resolved') return 'Done';
  if (k === 'chargeTo') return PAYER_LABEL[v] ?? null;
  if (k === 'rentCollectedBy') return RENT_BY.find(r => r.value === v)?.label ?? null;
  if (k === 'category' && table === 'maintenance_task_types') return isTaskCategory(v) ? TASK_CATEGORY_LABEL[v] : null;
  if (k === 'category') return (table === 'expenses' ? CATEGORY_LABEL[v] : REPAIR_CATEGORY[v] ?? CATEGORY_LABEL[v]) ?? null;
  if (k === 'assigneeKind') return ASSIGNEE_KIND[v] ?? null;
  if (k === 'model' || k === 'revenueModel') return MODEL[v as keyof typeof MODEL]?.label ?? null;
  if ((k === 'contractCode' || (k === 'code' && table === 'owner_contracts')) && typeOf(types, v)) return codeName(types, v);
  if (k === 'readiness') return statusLabel('readiness', v);
  if (k === 'state' || k === 'status') return statusLabel(STATE_OF[table] ?? 'task', v);
  return null;
}

function show(k: string, v: unknown, names: Record<string, string>, types: readonly ContractType[], table = ''): string {
  if (v === null || v === undefined || v === '') return 'none';
  const kind = FIELD[k]?.[1] ?? (typeof v === 'number' && /(amount|total|payout|price|cost|deposit|rate)$/i.test(k) ? 'money' : 'text');
  if (k === 'countryCode' && typeof v === 'string' && /^[A-Z]{2}$/.test(v)) return countryLabel(v);
  if (k === 'idType' && typeof v === 'string') return ID_TYPE[v] ?? humanize(v);
  if (k === 'tags' && typeof v === 'string') return v.split(',').filter(Boolean).map(t => t === 'vip' ? 'VIP' : humanize(t)).join(', ') || 'none';
  if (typeof v === 'boolean' || kind === 'bool') return v === true || v === 1 || v === '1' ? 'Yes' : 'No';
  if (kind === 'money' && typeof v === 'number') return rm(v);
  if (kind === 'pct' && (typeof v === 'number' || typeof v === 'string') && v !== '') return `${Number(v)}%`;
  if (kind === 'name' && typeof v === 'string') return names[v] ?? 'a record no longer here';
  if (kind === 'role' && typeof v === 'string') return ROLE_LABEL[v] ?? humanize(v);
  if (k === 'source' && typeof v === 'string' && REPORTED_BY[v]) return REPORTED_BY[v];
  if (kind === 'channel' && typeof v === 'string') return CHANNEL[v as keyof typeof CHANNEL]?.label ?? humanize(v);
  if (typeof v === 'string') { const word = known(k, v, table, types); if (word) return word; }
  if (kind === 'state' && typeof v === 'string') return humanize(v);
  if (typeof v === 'string') {
    if (/^\d{4}-\d{2}$/.test(v)) return monthLabel(v);
    if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return date(v);
    if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(v)) return dateTime(v);
    if (kind === 'text' && /^[a-z]+(_[a-z]+)+$/.test(v)) return humanize(v);
    return v.length > 160 ? `${v.slice(0, 160)}...` : (k === 'owner' || k === 'displayName' ? personName(v) : v);
  }
  if (k === 'tenantPays' && Array.isArray(v)) return tenantBillsText(v) || 'none';
  if (Array.isArray(v)) return v.map(x => (typeof x === 'string' ? x : JSON.stringify(x))).join(', ') || 'none';
  if (typeof v === 'number') return count(v);
  return JSON.stringify(v);
}

type Line = { key: string; label: string; from?: string; to: string };

/** Field-by-field lines: a changed field shows old -> new; a field only in "after" shows its value. */
export function historyLines(e: Pick<HistoryEntry, 'before' | 'after'> & { entityTable?: string }, names: Record<string, string> = {}, types: readonly ContractType[] = []): Line[] {
  const b = (e.before && typeof e.before === 'object' && !Array.isArray(e.before) ? e.before : {}) as Record<string, unknown>;
  const a = (e.after && typeof e.after === 'object' && !Array.isArray(e.after) ? e.after : {}) as Record<string, unknown>;
  const table = e.entityTable ?? '';
  const out: Line[] = [];
  for (const k of new Set([...Object.keys(b), ...Object.keys(a)])) {
    // Older contract entries carry the record's own id in "before"; it means nothing on screen.
    if (HIDDEN.has(k) || (table === 'owner_contracts' && k === 'id')) continue;
    const inBefore = k in b, inAfter = k in a;
    if (inBefore && inAfter) {
      if (JSON.stringify(b[k]) === JSON.stringify(a[k])) continue;
      out.push({ key: k, label: labelOf(k), from: show(k, b[k], names, types, table), to: show(k, a[k], names, types, table) });
    } else if (inAfter) {
      if (a[k] === null || a[k] === undefined || a[k] === '' || a[k] === false) continue;
      out.push({ key: k, label: labelOf(k), to: show(k, a[k], names, types, table) });
    } else {
      out.push({ key: k, label: labelOf(k), from: show(k, b[k], names, types, table), to: 'removed' });
    }
  }
  // An assignment records both the roster cleaner and the account behind it; one name is enough on screen.
  const cleaner = out.find(l => l.key === 'cleanerId');
  return cleaner ? out.filter(l => !((l.key === 'assigneeId' || l.key === 'assignee') && l.to === cleaner.to)) : out;
}

export function actionPhrase(action: string) {
  if (ACTION[action]) return ACTION[action];
  const tail = action.split('.').slice(1).join(' ') || action;
  return humanize(tail).toLowerCase();
}

const SOURCE: Record<string, string> = { field_app: 'Field app', owner_portal: 'Owner portal', import: 'Import', system: 'Automatic', cron: 'Automatic' };
const tagOf = (e: HistoryEntry) => e.actorKind === 'import' ? 'Import' : e.actorKind === 'system' ? 'Automatic' : SOURCE[e.source ?? ''] ?? null;

/** One entry per saved change, newest first: the Houzs ERP layout (one line per action, changes folded underneath). */
interface Run { key: number; entries: HistoryEntry[] }
export function groupRuns(rows: HistoryEntry[]): Run[] {
  return rows.map(e => ({ key: e.id, entries: [e] }));
}

/** "5 min ago", "3 h ago", "2 days ago"; past two weeks the date says enough on its own. */
function ago(iso: string, now = Date.now()) {
  const m = Math.round((now - Date.parse(iso)) / 60_000);
  if (!Number.isFinite(m)) return '';
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  const d = Math.round(h / 24);
  return d < 14 ? `${d} ${d === 1 ? 'day' : 'days'} ago` : '';
}

/** The same person always gets the same colour, so a long history can be scanned by who did what. */
function hue(s: string) { let h = 0; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return Math.abs(h) % 360; }

function Avatar({ kind, label }: { kind: HistoryEntry['actorKind']; label: string }) {
  if (kind === 'person') {
    const parts = label.trim().split(/\s+/).filter(Boolean);
    const initials = (parts.length > 1 ? (parts[0][0] ?? '') + (parts[parts.length - 1][0] ?? '') : (parts[0] ?? '?').slice(0, 2)).toUpperCase();
    return <span aria-hidden className="w-7 h-7 flex-none rounded-full grid place-items-center text-caption leading-none font-bold text-white" style={{ background: `hsl(${hue(label)} 45% 52%)` }}>{initials}</span>;
  }
  return (
    <span aria-hidden className="w-7 h-7 flex-none rounded-full border border-dashed border-line bg-page text-muted-ink grid place-items-center">
      <Icon name={kind === 'import' ? 'FileInput' : 'Cog'} size="sm" />
    </span>
  );
}

function Changes({ lines }: { lines: Line[] }) {
  return (
    <div className="mt-1.5 rounded-control border border-solid border-line-soft bg-page px-2.5 py-2 flex flex-col gap-1">
      {lines.map((l, i) => (
        <div key={`${l.key}-${i}`} className="grid grid-cols-[minmax(84px,max-content)_1fr] gap-x-3 items-baseline [font-variant-numeric:tabular-nums]">
          <span className="text-caption font-semibold uppercase tracking-[0.04em] text-muted-ink">{l.label}</span>
          <span className="text-meta text-ink min-w-0 [overflow-wrap:anywhere]">
            {l.from !== undefined && l.from !== 'none' && <><span className="text-muted-ink line-through">{l.from}</span><span aria-label="changed to" className="text-faint px-1">→</span></>}
            <span className="font-medium">{l.to}</span>
          </span>
        </div>
      ))}
    </div>
  );
}

const capital = (s: string) => s.replace(/^./, c => c.toUpperCase());

export function HistoryRun({ run, names, types }: { run: Run; names: Record<string, string>; types: readonly ContractType[]; last?: boolean }) {
  const [open, setOpen] = useState(false);
  const e = run.entries[0];
  const lines = historyLines(e, names, types);
  const tag = tagOf(e);
  const who = e.actorKind === 'person' ? e.actorLabel : e.actorLabel || 'System';
  const role = e.actorKind === 'person' && e.actorRole ? ROLE_LABEL[e.actorRole] ?? humanize(e.actorRole) : null;
  const rel = ago(e.occurredAt);
  return (
    <li className="grid grid-cols-[28px_1fr] gap-x-2.5 px-4 py-3 [&+&]:[border-top:1px_solid_var(--color-line-soft)]">
      <Avatar kind={e.actorKind} label={e.actorLabel} />
      <div className="min-w-0 flex flex-col">
        <span className="text-copy text-ink leading-snug [overflow-wrap:anywhere]">
          <strong className="font-semibold">{who}</strong>
          {role && <span className="text-meta text-muted-ink"> · {role}</span>}
        </span>
        <span className="text-copy font-semibold text-ink leading-snug">{capital(actionPhrase(e.action))}</span>
        <span className="text-meta text-muted-ink [font-variant-numeric:tabular-nums]">
          <time dateTime={e.occurredAt}>{dateTime(e.occurredAt)}</time>{rel && ` · ${rel}`}{tag && ` · via ${tag}`}
        </span>
        {lines.length > 0 && (
          <>
            <button type="button" onClick={() => setOpen(v => !v)} aria-expanded={open}
              className="self-start mt-1 p-0 border-0 bg-transparent flex items-center gap-1 text-caption font-semibold uppercase tracking-[0.06em] text-gold-ink cursor-pointer hover:underline">
              <Icon name={open ? 'ChevronDown' : 'ChevronRight'} size="sm" />Changes ({lines.length})
            </button>
            {open && <Changes lines={lines} />}
          </>
        )}
      </div>
    </li>
  );
}
/**
 * Drop into any detail view. `entity` is the table, `id` the record; `also` adds more records to the same history
 * (a unit's contract, say). `refreshKey` reloads it after a save. `origin` adds the record's first appearance when
 * no create entry exists (records brought in by an import before every change was recorded).
 */
export function RecordHistory({ entity, id, also, alsoActions, title = 'History', bare = false, pageSize = 20, refreshKey, origin }: {
  entity: string; id: string; also?: [string, string][]; alsoActions?: string[]; title?: string; bare?: boolean; pageSize?: number; refreshKey?: unknown;
  origin?: { at: string; label: string };
}) {
  const [rows, setRows] = useState<HistoryEntry[]>([]);
  const [names, setNames] = useState<Record<string, string>>({});
  const types = useContractTypes();
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const alsoParam = (also ?? []).map(([t, i]) => `${t}:${i}`).join(',');
  const actionsParam = (alsoActions ?? []).join(',');

  useEffect(() => { setPage(1); }, [entity, id, alsoParam, actionsParam, refreshKey]);
  useEffect(() => {
    let live = true;
    setLoading(true);
    api.get<Payload>('/audit', { entityTable: entity, entityId: id, also: alsoParam || undefined, alsoActions: actionsParam || undefined, page, pageSize })
      .then(r => {
        if (!live) return;
        setRows(prev => page === 1 ? r.data : [...prev, ...r.data.filter(x => !prev.some(p => p.id === x.id))]);
        setNames(prev => ({ ...(page === 1 ? {} : prev), ...(r.names ?? {}) }));
        setTotal(r.total); setError(null);
      })
      .catch(e => { if (live) setError(errorMessage(e, 'The history could not load. Check your connection and try again.')); })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [entity, id, alsoParam, actionsParam, page, pageSize, refreshKey, attempt]);

  const first = loading && page === 1 && rows.length === 0;
  const done = rows.length >= total;
  const runs = useMemo(() => groupRuns(rows), [rows]);
  // The origin line stands in for a create entry, so it is left out when the record's own creation was recorded.
  const created = rows.some(r => r.entityTable === entity && r.entityId === id && /\.(create|plan)$/.test(r.action));
  const showOrigin = !!origin && done && !error && !first && !created;
  const body = (
    <>
      {!bare && (
        <div className="py-3 px-5 [border-bottom:1px_solid_var(--color-line-soft)] flex items-baseline justify-between gap-3 flex-wrap">
          <span className="text-heading font-semibold">{title}</span>
          {total > 0 && <span className="text-meta text-muted-ink">{plural(total, 'change')}</span>}
        </div>
      )}
      {first && <div className="py-4 px-5 flex flex-col gap-3" aria-busy="true">{[0, 1, 2].map(i => <Skeleton key={i} height={34} />)}</div>}
      {error && <div className="py-4 px-5"><StaleBanner message={error} onRetry={() => setAttempt(n => n + 1)} /></div>}
      {!first && !error && rows.length === 0 && !origin && <div className="py-4 px-5 text-copy text-muted-ink">No changes recorded yet. Every edit from now on shows here, with who made it.</div>}
      {(runs.length > 0 || showOrigin) && (
        <ul className="list-none m-0 py-1 px-0">
          {runs.map(r => <HistoryRun key={r.key} run={r} names={names} types={types} />)}
          {showOrigin && origin && (
            <li className="grid grid-cols-[28px_1fr] gap-x-2.5 px-4 py-3 [&+&]:[border-top:1px_solid_var(--color-line-soft)]">
              <Avatar kind="system" label="" />
              <div className="min-w-0 flex flex-col">
                <span className="text-copy font-semibold text-ink leading-snug">{origin.label}</span>
                <span className="text-meta text-muted-ink [font-variant-numeric:tabular-nums]"><time dateTime={origin.at}>{dateTime(origin.at)}</time>{ago(origin.at) && ` · ${ago(origin.at)}`}</span>
              </div>
            </li>
          )}
        </ul>
      )}
      {!done && !error && (
        <div className="py-3 px-5 [border-top:1px_solid_var(--color-line-soft)] flex items-center justify-between gap-3">
          <span className="text-meta text-muted-ink">Showing {count(rows.length)} of {count(total)}</span>
          <button type="button" onClick={() => setPage(p => p + 1)} disabled={loading}
            className="h-9 px-3 rounded-control border border-solid border-line bg-card text-copy text-ink cursor-pointer hover:bg-muted disabled:opacity-60 disabled:cursor-default">
            {loading ? 'Loading…' : 'Show older'}
          </button>
        </div>
      )}
    </>
  );
  if (bare) return <section aria-label={title}>{body}</section>;
  return <section aria-label={title} className="bg-card border border-solid border-line rounded-card overflow-hidden flex-none">{body}</section>;
}

/** A folded "History" for forms and drawers with little room: loads only when opened. */
export function HistoryDisclosure({ entity, id, also, refreshKey, label = 'History' }: {
  entity: string; id: string; also?: [string, string][]; refreshKey?: unknown; label?: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <details onToggle={e => setOpen((e.currentTarget as HTMLDetailsElement).open)} className="rounded-card border border-solid border-line bg-card overflow-hidden group">
      <summary className="list-none [&::-webkit-details-marker]:hidden cursor-pointer select-none py-3 px-4 flex items-center justify-between gap-3 text-copy font-medium text-ink hover:bg-muted">
        <span className="flex items-center gap-2"><Icon name="History" size="sm" />{label}</span>
        <Icon name="ChevronDown" size="sm" style={{ transition: 'transform 120ms ease-out' }} />
      </summary>
      {open && <div className="[border-top:1px_solid_var(--color-line-soft)]"><RecordHistory entity={entity} id={id} also={also} refreshKey={refreshKey} bare pageSize={10} title={label} /></div>}
    </details>
  );
}

/**
 * A detail sheet's History on a phone: folded to a small "View history" link, since the audit trail filled the sheet
 * there (owner, 20 Oct 2026). Tablet and up show `children` as before. `phone` is what opens on a phone, when that
 * differs from the desktop form.
 */
export function PhoneHistory({ children, phone }: { children: ReactNode; phone?: ReactNode }) {
  const narrow = useMedia('(max-width: 767.98px)');
  const [open, setOpen] = useState(false);
  if (!narrow) return <>{children}</>;
  const link = 'self-start min-h-11 inline-flex items-center gap-1.5 bg-transparent border-0 p-0 cursor-pointer text-meta font-medium text-gold-ink underline-offset-2 hover:underline [font-family:inherit]';
  if (!open) return <button type="button" onClick={() => setOpen(true)} aria-expanded={false} className={link}><Icon name="History" size="sm" />View history</button>;
  return (
    <div className="flex flex-col gap-1">
      <button type="button" onClick={() => setOpen(false)} aria-expanded className={link}><Icon name="History" size="sm" />Hide history</button>
      {phone ?? children}
    </div>
  );
}

/** A record's history in a side drawer, for lists whose rows have no detail view of their own (payouts, expenses). */
export function HistoryDrawer({ target, onClose }: {
  target: { entity: string; id: string; title: string; sub?: string; also?: [string, string][] } | null; onClose: () => void;
}) {
  useEffect(() => {
    if (!target) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [target, onClose]);
  return (
    <Drawer open={!!target} onClose={onClose} width={480}>
      {target && <>
        <div className="flex items-start justify-between gap-3 p-5 [border-bottom:1px_solid_var(--color-line)] sticky top-0 bg-card z-[1]">
          <div className="flex flex-col gap-1 min-w-0">
            <span className="text-caption font-semibold uppercase tracking-[0.06em] text-muted-ink">History</span>
            <h2 className="m-0 text-title font-semibold [overflow-wrap:anywhere]">{target.title}</h2>
            {target.sub && <span className="text-meta text-muted-ink">{target.sub}</span>}
          </div>
          <CloseButton onClick={onClose} />
        </div>
        <RecordHistory key={`${target.entity}:${target.id}`} entity={target.entity} id={target.id} also={target.also} bare title={`History of ${target.title}`} />
      </>}
    </Drawer>
  );
}

export default RecordHistory;
