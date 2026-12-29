import { maySee, mayWork } from '../lib/areaAccess';
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { useStepParams } from '../lib/useStepParams';
import PageHeader from '../components/PageHeader';
import { Button } from '../components/Button';
import { DateField, DateTimeField, MoneyInput } from '../components/inputs';
import Icon from '../components/Icon';
import { SearchSelect, type SelectOption } from '../components/Select';
import { StaleBanner } from '../components/DataState';
import { Skeleton } from '../components/States';
import { AttachmentLabel, MediaGallery, FileList, FileDropRow, PhotosPdfButton } from '../components/Attachments';
import { DataTable, type Column, type FilterOption, type RangeBounds } from '../components/DataTable';
import SplitPane from '../components/SplitPane';
import { useToast } from '../components/Toast';
import { useConfirm } from '../components/ConfirmDialog';
import { useApi } from '../lib/useApi';
import { shownFor, type JustGiven } from '../lib/justGiven';
import { useSeedOnce } from '../lib/useSeedOnce';
import { refreshNavCounts } from '../lib/navBadges';
import { api, ApiFailure, errorMessage } from '../lib/api';
import { useSession } from '../lib/session';
import { useUnitRoster } from '../lib/useUnitRoster';
import { cx } from '../lib/design-tokens';
import { rm, plural, dateShort, date, monthLabel, buildingName } from '../lib/format';
import { runEach, skippedNote } from '../lib/bulk';
import {
  Segmented, OpsModal, FormRow, INPUT, CloseButton, uploadTo, CATEGORY, stamp, hm, mytDay, type MediaItem, AssigneePicker, useTechnicians, KIND_WORD, PASS_KEY_URGENCY_HINT,
  windowEndFor, type Technician } from '../components/ops/OpsUi';
import type { AnyTone } from '../lib/status';
import { StatusBadge } from '../components/StatusBadge';
import { Segmented as MetricSegmented } from '../components/Metric';
import { ChoiceChips } from '../components/ChoiceChips';
import { PhoneCard, ToolbarSearch } from '../components/ListToolbar';
import { CatalogPanel, ExchangeModal, type Sku, type SkuPayload, type CatalogInput } from './MaintenanceCatalog';
import { MaintenanceJobList } from './MaintenanceJobList';
import { MaintenanceTechnicianPay } from './MaintenanceTechnicianPay';
import { AddJobForm } from './MaintenanceAddJob';
import { ServicePrices } from './ServicePrices';
import { PriceChangePanel } from './units/PriceChangePanel';
import { JobMoneyPanel, JobProfitView } from '../components/ops/JobMoney';
import { JobClaimBox } from '../components/ops/JobClaimBox';
import { PORTAL_ENGLISH } from '../lib/portalI18n';
import type { Me } from '../lib/claims';
import { HistoryDisclosure, PhoneHistory, RecordHistory } from '../components/RecordHistory';
import { passKeyStatus, passKeyDay, type PassKeyStatus, type PassKeyDay } from '../lib/passKeyStatus';
import { TASK_CATEGORY_LABEL, PASS_KEY_CODE, type TaskCategory } from '../lib/maintenanceTaskTypes';
import { typeOf, isUrgent, needsSupport, awaitingOwner, isOffDayPassKey as offDayPassKey, openOrder, waitingFor, onOfficeTab, isContractorJob, isOpenJob, type JobType, type WaitingReason } from '../lib/maintenanceOrder';

/* ---------- the API's shape (functions/api/maintenance/issues.ts) ---------- */

interface Overlap { reservationId: string; guestName: string; checkIn: string; checkOut: string; checkInTime: string; checkOutTime: string }
interface RepairWin { id: string; startsAt: string; endsAt: string; note: string | null; overlaps: Overlap[] }
type ChargeTo = 'owner' | 'the_conts' | 'guest_deposit' | 'warranty';
interface Issue {
  id: string; unitId: string | null; unitNumber: string | null; propertyName: string; buildingId: string; title: string; detail: string | null; state: string;
  category: string; urgency: 'normal' | 'urgent'; source: string; sourceTaskId: string | null; reservationId?: string | null;
  vendorName: string | null; assigneeKind: 'in_house' | 'contractor' | null; reportedAt: string; resolvedAt: string | null;
  blocksUnit: boolean; ownerApprovalRequired: boolean; ownerApprovedAt: string | null; chargeTo: ChargeTo; reporter: string | null;
  startedAt: string | null; endedAt: string | null; photoCount: number; documentCount: number; windows: RepairWin[];
  quotedAmount: number | null; finalAmount: number | null; expensed: number | null; expensedOn: string | null; skuId: string | null; skuName: string | null; skuCode: string | null;
  ownerHasLogin: boolean; billingDate: string | null; collectedAt: string | null; contractorAmount: number | null; contractorPaidAt: string | null; staffPurchasesSen?: number | null;
  /** Migration 0126: job type, severity, parts and due date; approvalStatus is Needs owner approval / Approved / Not needed. */
  jobType?: JobType; severity?: 'minor' | 'major'; dueOn?: string | null; needsParts?: boolean; partsArrivedAt?: string | null;
  approvalStatus?: 'needed' | 'approved' | 'not_needed';
  supportRequestedAt?: string | null; supportNote?: string | null; urgentByHand?: boolean;
  /** Migration 0461: the kind on Maintenance > Job list the job was added as; null for repairs, reports and Pass key. The
   *  office can name it later (stage 6: what the technician is paid for). */
  taskTypeId?: string | null; taskTypeName?: string | null;
  /** Migration 0462: why it waits for the office (a damage report from a clean...); a finished job that still has one was
   *  closed with No job needed. contractorOnly: a kind only a contractor does (Pest control). */
  officeReason?: WaitingReason | null; contractorOnly?: boolean;
  /** Migration 0465 (stage 5): the technician's check this job came from (his Need outsource), the technician who helped
   *  on a "Big item + helper" job, and who handed a problem over to the office. */
  fromIssue?: { id: string; title: string | null; by: string | null } | null; helperName?: string | null; handedOverBy?: string | null;
}
const JOB_TYPE: Record<JobType, string> = { urgent: 'Urgent', pass_key: 'Pass key', normal: 'Normal' };
const APPROVAL: Record<string, { label: string; tone: AnyTone }> = {
  needed: { label: 'Needs owner approval', tone: 'warning' }, approved: { label: 'Approved', tone: 'success' }, not_needed: { label: 'Not needed', tone: 'neutral' },
};
const jobBadge = (i: Issue): { label: string; tone: 'critical' | 'info' | 'neutral' } => {
  const type = typeOf(i);
  if (type === 'pass_key' && isUrgent(i)) return { label: 'Pass key · Urgent', tone: 'critical' };
  return { label: JOB_TYPE[type], tone: type === 'urgent' ? 'critical' : type === 'pass_key' ? 'info' : 'neutral' };
};
const isOffDayPassKey = (i: Issue): boolean => offDayPassKey(i, mytDay(1));
/** Approved, but the parts it waits for have not come: still hidden from the technicians. */
const waitingParts = (i: Issue) => i.state !== 'resolved' && i.approvalStatus === 'approved' && !!i.needsParts && !i.partsArrivedAt;
/** `billing` is false until migration 0108 is applied; billing date, collected and contractor payment are then hidden. */
interface Payload { billing?: boolean; jobTypes?: boolean; data: Issue[] }
/** ?view=open: the Open tab's first rows and the counts, which show while the full list is still on its way. */
interface FirstView extends Payload { partial: true; summary: { open: number; toWork: number; urgent: number; support: number; office?: number; approval: number; passKeys: number; monthCost: number | null } }
interface FileItem extends MediaItem { stage: 'before' | 'after' | null; uploadedAt: string; byteSize?: number }

const TABS = ['open', 'pass_key', 'office', 'approval', 'done', 'history', 'catalog', 'rules', 'profit', 'job_list', 'tech_pay'] as const;
type Tab = (typeof TABS)[number];
type JobTab = Exclude<Tab, 'catalog' | 'rules' | 'profit' | 'job_list' | 'tech_pay'>;
const PAYER: Record<ChargeTo, string> = { owner: 'Owner (sharing)', the_conts: 'Company', guest_deposit: 'Guest (from the deposit)', warranty: 'Warranty' };
const PAYER_SHORT: Record<ChargeTo, string> = { owner: 'owner pays', the_conts: 'company pays', guest_deposit: 'guest pays', warranty: 'warranty' };
const SOURCE: Record<string, string> = { guest: 'Guest', cleaner: 'Cleaner', inspection: 'Inspection', staff: 'Office', booking: 'Reservation' };
const checkInAt = (i: Issue): string => i.windows[0]?.startsAt ?? i.dueOn ?? i.reportedAt;
// The item catalog: staff pick an item (or Other) on a job; management and operations keep the list (request M3).
const SHOW_CATALOG = true;
/* The job's two boxes (chew, 12 Nov 2026): a claim handed in (purchase) and the second box (pod). The other kinds are no
   longer offered; files already on jobs keep them. */
const DOC_KIND: Record<string, string> = { purchase: 'Claim', pod: 'Receipt / Proof of work and product', claim: 'Claim from the technician or contractor', invoice: 'Invoice to the payer', receipt: 'Receipt', other: 'File' };
/** Who the money is collected from; the company and a warranty pay their own share, so nothing is collected. */
const COLLECT_FROM: Partial<Record<ChargeTo, string>> = { owner: 'the owner', guest_deposit: "the guest's deposit" };
const FIELD_ROLES = ['housekeeper', 'technician'];

const PASS_KEY_STATUS: Record<PassKeyStatus, { label: string; tone: AnyTone }> = {
  new: { label: 'New', tone: 'neutral' }, assigned: { label: 'Assigned', tone: 'neutral' }, needs_support: { label: 'Needs support', tone: 'critical' },
  missed: { label: 'Missed', tone: 'critical' }, done: { label: 'Pass key done', tone: 'success' },
};
/** Why a job waits for the office, on screen (Waiting for office, step 3 of the task flow). */
const WAITING: Record<WaitingReason, { label: string; body: (i: Issue) => string }> = {
  damage_report: { label: 'Damage report', body: i => `Reported from a clean${i.reporter ? ` by ${i.reporter}` : ''}. Make it a job for a technician or a contractor, or close it if nothing needs doing.` },
  need_outsource: { label: 'Needs a contractor', body: i => `${i.fromIssue?.by ?? 'A technician'} checked it${i.fromIssue?.title ? ` (${i.fromIssue.title})` : ''}: it needs a contractor. Arrange one below, make it a job, or close it if nothing needs doing.` },
  hand_over: { label: 'Handed to the office', body: i => `${i.handedOverBy ?? 'A technician'} found it and handed it to the office. Make it a job, or close it if nothing needs doing.` },
  contractor: { label: 'Needs a contractor', body: () => 'Only a contractor does this job, and none is named yet. Arrange one below: until then it waits here, and the technicians do not see it.' },
};
function statusOf(i: Issue): { label: string; tone: AnyTone } {
  if (typeOf(i) === 'pass_key') return PASS_KEY_STATUS[passKeyStatus({ state: i.state, assigneeName: i.vendorName, dueOn: i.dueOn ?? null, supportRequestedAt: i.supportRequestedAt ?? null }, mytDay(0))];
  // A report closed straight from Waiting for office keeps its reason: nothing was done.
  if (i.state === 'resolved') return i.officeReason ? { label: 'No job needed', tone: 'neutral' } : { label: i.finalAmount ? `Done · ${PAYER_SHORT[i.chargeTo]}` : 'Done', tone: 'success' };
  const why = waitingFor(i);
  if (why) return { label: WAITING[why].label, tone: 'warning' };
  if (awaitingOwner(i)) return { label: 'Awaiting owner approval', tone: 'warning' };
  if (waitingParts(i)) return { label: 'Waiting for parts', tone: 'warning' };
  if (needsSupport(i)) return { label: 'Needs support', tone: 'critical' };
  if (i.state === 'in_progress' || i.startedAt) return { label: i.endedAt ? 'Repair finished' : 'In progress', tone: 'info' };
  if (i.vendorName) return { label: 'Assigned', tone: 'neutral' };
  return { label: 'New', tone: 'neutral' };
}

/** How many of the Open tab's jobs the first view brings (the table's first page). */
const FIRST_ROWS = 50;

export default function MaintenancePage() {
  const toast = useToast();
  const { user } = useSession();
  const money = maySee(user, 'finance');
  /* Spend: the month's receipts handed in for maintenance (chew, 4 Dec 2026), the engine's Maintenance spend screen at
     /operations/maintenance/spend. Shown to those Ledger lets open it, where the engine is set up. */
  const engine = useApi<{ enabled: boolean }>('/supply-chain/engine');
  const spend = money && maySee(user, 'ledger') && !!engine.data?.enabled;
  const [params, setParams] = useStepParams();
  const navigate = useNavigate();
  // ?tab=office: the bell's "waiting for the office" opens that tab.
  const askedTab = TABS.find(key => key === params.get('tab')) ?? 'open';
  const isAskedTabHidden = (askedTab === 'profit' && !money) || (askedTab === 'tech_pay' && FIELD_ROLES.includes(user!.role)) || (askedTab === 'catalog' && !SHOW_CATALOG);
  const tab: Tab = isAskedTabHidden ? 'open' : askedTab;
  const setTab = (nextTab: Tab, options?: { replace: boolean }) => setParams(current => {
    if (nextTab === 'open') current.delete('tab'); else current.set('tab', nextTab);
    return current;
  }, options);
  const [passKeyDayShown, setPassKeyDayShown] = useState<PassKeyDay>('today');
  const [q, setQ] = useState('');
  const selected = params.get('id');
  const setSelected = (id: string | null) => setParams(current => { const next = new URLSearchParams(current); if (id) next.set('id', id); else next.delete('id'); return next; });
  const [creating, setCreating] = useState(false);

  const { data, loading, error, reload: reloadData, fromSnapshot } = useApi<Payload>('/maintenance/issues');
  // Asked at the same time as the full list and much smaller, so the header, the tab counts and the Open tab's first rows
  // show before every job has arrived (performance, 12 Nov 2026); the full list replaces it the moment it lands.
  const first = useApi<FirstView>(data ? null : `/maintenance/issues?view=open&limit=${FIRST_ROWS}`);
  const early = !data && first.data ? first.data : null;
  // The side menu's counts (open jobs, today's work) follow what was just done here.
  const reload = () => { reloadData(); void refreshNavCounts(); };
  const issues = data?.data ?? [];
  const sku = useApi<SkuPayload>(tab === 'catalog' || selected ? '/maintenance/skus' : null);

  // A link from a clean (?id=) opens the right tab.
  useEffect(() => {
    const it = issues.find(i => i.id === selected);
    if (it && it.state !== 'resolved' && isOffDayPassKey(it)) { setTab('history', { replace: true }); return; }
    if (it && tab !== 'history' && tab !== 'catalog' && tab !== 'rules' && tab !== 'profit' && tab !== 'job_list' && tab !== 'tech_pay' && tab !== 'pass_key') setTab(it.state === 'resolved' ? 'done' : awaitingOwner(it) ? 'approval' : waitingFor(it) ? 'office' : tab === 'office' && needsSupport(it) ? 'office' : 'open', { replace: true });
  }, [data]); // eslint-disable-line react-hooks/exhaustive-deps

  const monthStart = mytDay(0).slice(0, 7);
  // Open is every job not done, as on the Dashboard and the unit page; the tabs below are its parts.
  const open = issues.filter(isOpenJob);
  const approval = open.filter(awaitingOwner);
  const recentDone = issues.filter(i => i.state === 'resolved' && i.resolvedAt && Date.parse(i.resolvedAt) > Date.now() - 30 * 864e5);
  // To work on: a job waiting for its owner or for the office sits under that tab instead (the same rule as onOpenTab,
  // which counts the first view on the server).
  const openTab = open.filter(i => !awaitingOwner(i) && !isOffDayPassKey(i) && !waitingFor(i));
  const urgent = open.filter(isUrgent).length;
  const passKeys = openTab.filter(i => typeOf(i) === 'pass_key');
  const passKeysOn = (day: PassKeyDay): Issue[] => passKeys.filter(i => passKeyDay(i.dueOn ?? null, mytDay(1)) === day);
  const support = openTab.filter(needsSupport);
  // Waiting for office: reports to sort, jobs that need a contractor, technicians asking for support (the menu's count).
  const office = open.filter(onOfficeTab);
  const monthCost = issues.filter(i => i.state === 'resolved' && (i.resolvedAt ?? '').slice(0, 7) === monthStart).reduce((s, i) => s + (i.finalAmount ?? 0), 0);

  const base = tab === 'open' ? openTab : tab === 'pass_key' ? passKeysOn(passKeyDayShown) : tab === 'office' ? office : tab === 'approval' ? approval : tab === 'done' ? recentDone : issues;
  const ql = q.trim().toLowerCase();
  const rows = base.filter(i => (!ql || `${unitText(i)} ${i.propertyName} ${i.title} ${i.vendorName ?? ''}`.toLowerCase().includes(ql)))
    // Open jobs in the order they are worked: Urgent, Pass key, then Normal one by one by due date (the day reported when none).
    .sort((a, b) => tab === 'pass_key' ? checkInAt(a).localeCompare(checkInAt(b))
      : tab === 'open' || tab === 'office' ? openOrder(a, b)
      : b.reportedAt.localeCompare(a.reportedAt));
  // Every building with units, not only those with a job loaded (request M1): a filter that lists a building with no
  // jobs simply shows none.
  const roster = useUnitRoster();
  const buildingOptions: SelectOption[] = useMemo(() => {
    const m = new Map<string, string>([...roster.filter(u => u.propertyId).map(u => [u.propertyId!, buildingName(u.propertyName)] as [string, string]), ...issues.map(i => [i.buildingId, buildingName(i.propertyName)] as [string, string])]);
    return [...m.entries()].sort((a, b) => a[1].localeCompare(b[1], 'en', { numeric: true })).map(([value, label]) => ({ value, label }));
  }, [issues, roster]);
  const unitOptions: FilterOption[] = useMemo(() => {
    const byId = new Map<string, FilterOption>([
      ...issues.flatMap(({ unitId, unitNumber, propertyName }) => unitId && unitNumber ? [[unitId, { value: unitId, label: unitNumber, group: propertyName }] as const] : []),
      ...roster.map(({ id, unitCode, unitNumber, propertyName }) => [id, { value: id, label: unitCode || unitNumber, group: propertyName }] as const),
    ]);
    const collator = new Intl.Collator('en', { numeric: true });
    return [...byId.values()].sort((a, b) => collator.compare(a.group ?? '', b.group ?? '') || collator.compare(a.label, b.label));
  }, [issues, roster]);
  const sel = issues.find(i => i.id === selected) ?? early?.data.find(i => i.id === selected) ?? null;
  const historySpend = tab === 'history' ? rows.reduce((s, i) => s + (i.finalAmount ?? 0), 0) : 0;

  // Until the full list lands, the counts are the first view's (the same rules, counted on the server).
  const counts = data ? { open: open.length, toWork: openTab.length, urgent, support: support.length, office: office.length, approval: approval.length, passKeys: passKeys.length, monthCost }
    : early ? { ...early.summary, toWork: early.summary.toWork ?? early.summary.open, office: early.summary.office ?? early.summary.support, monthCost: early.summary.monthCost ?? 0 } : null;
  const sub = counts
    ? `${counts.open} open · ${counts.toWork} to work on${counts.office ? ` · ${counts.office} waiting for the office` : ''} · ${counts.approval} awaiting owner approval · ${counts.urgent} urgent${money && !fromSnapshot && !first.fromSnapshot ? ` · this month ${rm(counts.monthCost)}` : ''}`
    : 'Maintenance jobs on every unit';
  // The first view only fills the To work on tab with no search; any other view waits for the full list.
  const earlyRows = early && tab === 'open' && !ql ? early.data : null;

  async function createSku(input: CatalogInput) {
    try { await api.post('/maintenance/skus', input); toast({ tone: 'success', title: 'Item added.' }); sku.reload(); return null; }
    catch (e) { return errorMessage(e, 'Not saved. Try again.'); }
  }
  async function updateSku(id: string, delta: Partial<Sku>) {
    try { await api.patch(`/maintenance/skus/${id}`, delta); toast({ tone: 'success', title: 'Catalog updated.' }); sku.reload(); return null; }
    catch (e) { const msg = errorMessage(e, 'Not saved. Try again.'); toast({ tone: 'critical', title: 'Not saved.', body: msg }); return msg; }
  }

  const list = (
    <>
      {error && data && <StaleBanner message={`Showing the last jobs we have. ${error}`} onRetry={reload} />}
      <IssueTable tab={tab} rows={data ? rows : earlyRows} loading={loading} error={data || earlyRows ? null : error} onRetry={reload} selected={selected} onSelect={setSelected}
        money={money} canBulk={!FIELD_ROLES.includes(user!.role)} onChanged={reload} buildingOptions={buildingOptions} unitOptions={unitOptions}
        toolbar={<>
          <ToolbarSearch value={q} onChange={setQ} placeholder="Search unit, building, problem or technician" label="Search jobs" />
          {tab === 'pass_key' && (
            <MetricSegmented<PassKeyDay> label="Check-in day" value={passKeyDayShown} onChange={setPassKeyDayShown} options={[
              { key: 'today', label: 'Today', count: passKeysOn('today').length },
              { key: 'tomorrow', label: 'Tomorrow', count: passKeysOn('tomorrow').length },
            ]} />
          )}
        </>}
        filtered={!!q} onClearFilters={() => setQ('')}
        above={tab === 'history' && rows.length > 0 && money ? (
          <div className="text-copy text-muted-ink py-2 px-[22px] max-md:px-4 [border-bottom:1px_solid_var(--color-line-soft)]">{rows.length} {rows.length === 1 ? 'job' : 'jobs'} · {rm(historySpend)} spent{q ? ` matching "${q}"` : ''}</div>
        ) : undefined}
        empty={{ title: tab === 'pass_key' ? `No pass key handovers ${passKeyDayShown}.` : tab === 'office' ? 'Nothing is waiting for the office.' : tab === 'approval' ? 'Nothing is waiting for an owner.' : tab === 'done' ? 'No job finished in the last 30 days.' : tab === 'history' ? 'No jobs yet.' : 'Nothing to work on.',
          action: tab === 'open' ? { label: 'Add maintenance job', onClick: () => setCreating(true) } : undefined }} />
    </>
  );

  return (
    <div className="flex flex-col gap-4 flex-1 lg:min-h-0">
      <PageHeader title="Maintenance" sub={sub}
        actions={<>
          <Button size="sm" variant="secondary" icon={<Icon name="Users" size="sm" />} onClick={() => navigate('/hr/employees?tab=employee-master')}>Technicians</Button>
          {(data ?? early)?.jobTypes && <Button size="sm" variant={tab === 'rules' ? 'primary' : 'secondary'} icon={<Icon name="ShieldCheck" size="sm" />} onClick={() => setTab(tab === 'rules' ? 'open' : 'rules')}>Approval rules</Button>}
          <Button size="sm" variant={tab === 'job_list' ? 'primary' : 'secondary'} icon={<Icon name="ListChecks" size="sm" />} onClick={() => setTab(tab === 'job_list' ? 'open' : 'job_list')}>Job list</Button>
          {!FIELD_ROLES.includes(user!.role) && <Button size="sm" variant={tab === 'tech_pay' ? 'primary' : 'secondary'} icon={<Icon name="Wallet" size="sm" />} onClick={() => setTab(tab === 'tech_pay' ? 'open' : 'tech_pay')}>Technician pay</Button>}
          {money && <Button size="sm" variant={tab === 'profit' ? 'primary' : 'secondary'} icon={<Icon name="TrendingUp" size="sm" />} onClick={() => setTab(tab === 'profit' ? 'open' : 'profit')}>Profit by job</Button>}
          {spend && <Button size="sm" variant="secondary" icon={<Icon name="Receipt" size="sm" />} onClick={() => navigate('/operations/maintenance/spend')}>Spend</Button>}
          {SHOW_CATALOG && <Button size="sm" variant={tab === 'catalog' ? 'primary' : 'secondary'} icon={<Icon name="Package" size="sm" />} onClick={() => setTab(tab === 'catalog' ? 'open' : 'catalog')}>Item catalog</Button>}
        </>}
        primary={<>
          <Button size="sm" variant="primary" icon={<Icon name="Plus" size="sm" />} onClick={() => setCreating(true)}>Add maintenance job</Button>
        </>} />

      {tab === 'rules' ? <ApprovalRulesPanel /> : tab === 'job_list' ? <MaintenanceJobList /> : tab === 'tech_pay' ? <MaintenanceTechnicianPay onOpenJob={id => { setTab('history'); setSelected(id); }} /> : tab === 'profit' ? <div className="flex-1 min-h-0 overflow-y-auto"><JobProfitView kind="maintenance" onOpen={id => { setTab('history'); setSelected(id); }} /></div> : tab === 'catalog' ? (
        <MaintenanceItems fallback={<CatalogPanel skus={sku.data?.data ?? []} loading={sku.loading} canWrite={mayWork(user, 'maintenance')} onCreate={createSku} onUpdate={updateSku} />} onChanged={sku.reload} />
      ) : (
        <SplitPane open={!!sel} onClose={() => setSelected(null)} width={580}
          detail={sel ? <IssueDetail key={sel.id} issue={sel} billing={!!(data ?? early)?.billing} money={money} skus={sku.data?.data ?? []} onClose={() => setSelected(null)} onChanged={reload} /> : null}
          list={<>
          {/* The job tabs as one Segmented track with counts; search, Filters (with counts) and chips sit in the table's own toolbar. */}
          <div className="flex items-center gap-2 flex-wrap">
            <MetricSegmented<JobTab> label="Jobs" value={tab as JobTab} onChange={t => { setTab(t); setSelected(null); }} options={[
              { key: 'open', label: 'To work on', count: counts?.toWork },
              ...((data ?? early)?.jobTypes ? [{ key: 'pass_key' as const, label: 'Pass key', count: counts?.passKeys ?? 0 }] : []),
              { key: 'office', label: 'Waiting for office', short: 'For office', count: counts?.office, tone: counts?.office ? 'warning' as const : undefined },
              { key: 'approval', label: 'Awaiting owner approval', short: 'Owner approval', count: counts?.approval },
              { key: 'done', label: 'Done' },
              { key: 'history', label: 'History' },
            ]} />
          </div>
          {list}
        </>} />
      )}

      {/* One Add screen (step 2 of the task flow): a job from the job list, Pass key, or the repair form one link away. */}
      {creating && <AddJobForm units={roster} onClose={() => setCreating(false)} onDone={id => { setCreating(false); reload(); setTab('open'); setSelected(id); }} />}
    </div>
  );
}

/* ---------- the list ---------- */

const unitText = ({ unitNumber }: Pick<Issue, 'unitNumber'>): string => unitNumber ?? 'Building (no unit)';
const jobLabel = (i: Issue) => `${buildingName(i.propertyName)} ${unitText(i)}`;
// Some rows are in progress without a start time (set before Start repair recorded one), so the state counts too.
const started = (i: Issue) => !!i.startedAt || i.state === 'in_progress';
type Move = 'start' | 'end' | 'reopen' | 'done';
/** Why a ticked job is left alone by a move, or null when the move applies. */
function moveSkip(i: Issue, move: Move): string | null {
  if (move === 'reopen') return i.state === 'resolved' ? null : 'Not finished';
  if (i.state === 'resolved') return 'Already finished';
  /* Done in bulk (chew, 25 Nov 2026: a button to tick many done at once): a repair finished with no cost closes at RM 0; one with a
     quote or an amount is closed on its own, with the amount and who pays. */
  if (move === 'done') {
    if (typeOf(i) === 'pass_key') return 'A pass key job: use Done on it';
    if (!i.endedAt) return 'Repair not finished yet';
    if ((i.quotedAmount ?? 0) > 0 || (i.finalAmount ?? 0) > 0 || (i.contractorAmount ?? 0) > 0) return 'Has a cost: close it on its own with the amount';
    return null;
  }
  if (move === 'start') return started(i) ? 'Already started' : awaitingOwner(i) ? "Waiting for the owner's approval" : null;
  return !i.startedAt ? 'Not started' : i.endedAt ? 'Repair already finished' : null;
}
const collectedText = (i: Issue) => (i.collectedAt ? `Collected ${dateShort(i.collectedAt)}` : COLLECT_FROM[i.chargeTo] && (i.finalAmount ?? i.quotedAmount) ? 'Not yet' : '');
const paidText = (i: Issue) => (i.contractorPaidAt ? `Paid ${dateShort(i.contractorPaidAt)}` : i.contractorAmount != null ? 'Not yet' : '');
const MOVE_DONE: Record<Move, string> = { start: 'started', end: 'marked repair finished', reopen: 'reopened', done: 'closed as done (no cost)' };
const COST_SLIDER_START: RangeBounds = { lowest: 0, highest: 1000 };

function IssueTable({ tab, rows, loading, error, onRetry, selected, onSelect, money, canBulk, onChanged, buildingOptions, unitOptions, toolbar, filtered, onClearFilters, empty, above }: {
  tab: Tab; rows: Issue[] | null; loading: boolean; error: string | null; onRetry: () => void; selected: string | null; onSelect: (id: string) => void;
  money: boolean; canBulk: boolean; onChanged: () => void; buildingOptions: SelectOption[]; unitOptions: FilterOption[]; toolbar?: ReactNode; filtered: boolean; onClearFilters: () => void;
  empty: { title: string; action?: { label: string; onClick: () => void } }; above?: ReactNode;
}) {
  const toast = useToast();
  const [assigning, setAssigning] = useState<{ rows: Issue[]; clear: () => void } | null>(null);
  const [busy, setBusy] = useState<Move | 'delete' | null>(null);
  const [confirmUi, ask] = useConfirm();

  async function deleteJobs(picked: Issue[], clear?: () => void) {
    const deletable = picked.filter(isOpenJob);
    const one = deletable.length === 1 ? deletable[0] : null;
    const fromReservations = deletable.filter(i => typeOf(i) === 'pass_key' && i.reservationId).length;
    const ok = await ask({ title: one ? `Delete ${jobLabel(one)}?` : `Delete ${plural(deletable.length, 'job')}?`, confirmLabel: one ? 'Delete job' : `Delete ${plural(deletable.length, 'job')}`, cancelLabel: 'Keep', danger: true,
      body: fromReservations
        ? `They are removed for everyone. ${plural(fromReservations, 'reservation')} ${fromReservations === 1 ? 'is' : 'are'} marked "Guest checks in by themselves", so no new Pass key job is made. Untick that on a reservation to bring its job back.`
        : 'They are removed for everyone, with their photos, files and windows. This cannot be undone.',
      meta: one ? <>{one.title}</> : picked.length > deletable.length ? <>{plural(picked.length - deletable.length, 'finished job')} {picked.length - deletable.length === 1 ? 'is' : 'are'} kept: a finished job stays in History.</> : undefined });
    if (ok === null) return;
    setBusy('delete');
    const res = await runEach(deletable, i => api.del(`/maintenance/issues/${i.id}`), jobLabel);
    setBusy(null);
    toast({
      tone: res.ok === 0 ? 'critical' : res.failed.length ? 'warning' : 'success',
      title: res.ok ? `${plural(res.ok, 'job')} deleted.` : 'No job deleted.',
      body: skippedNote(res.failed) || undefined,
    });
    clear?.(); onChanged();
  }

  async function bulkMove(picked: Issue[], move: Move, clear: () => void) {
    const todo = picked.filter(i => !moveSkip(i, move));
    const left = picked.filter(i => moveSkip(i, move)).map(i => ({ label: jobLabel(i), reason: moveSkip(i, move)! }));
    if (move === 'done') {
      const ok = await ask({ title: `Close ${plural(todo.length, 'job')} as done?`, confirmLabel: `Close ${plural(todo.length, 'job')}`, cancelLabel: 'Keep open',
        body: 'Each is closed with no cost (RM 0) and moves to Done. A job with a quote or an amount is left for you to close on its own.',
        meta: left.length ? <>{plural(left.length, 'ticked job')} {left.length === 1 ? 'is' : 'are'} left as they are.</> : undefined });
      if (ok === null) return;
    }
    setBusy(move);
    const res = await runEach(todo, i => (move === 'start' ? api.post(`/maintenance/issues/${i.id}/start`, {})
      : move === 'end' ? api.post(`/maintenance/issues/${i.id}/end`, {})
      : move === 'done' ? api.post(`/maintenance/issues/${i.id}/complete`, { finalAmount: 0 })
      : api.patch(`/maintenance/issues/${i.id}`, { state: 'reopened' })), jobLabel);
    setBusy(null);
    const failed = [...res.failed, ...left];
    toast({
      tone: res.ok === 0 ? 'critical' : failed.length ? 'warning' : 'success',
      title: res.ok ? `${plural(res.ok, 'job')} ${MOVE_DONE[move]}.` : 'No job changed.',
      body: skippedNote(failed) || undefined,
    });
    clear(); onChanged();
  }

  const technicians = useTechnicians();
  const [given, setGiven] = useState<JustGiven<Issue, string> | null>(null);
  async function assignOne(issue: Issue, name: string) {
    if (name === shownFor(given, issue, issue.vendorName ?? '')) return;
    setGiven({ row: issue, value: name });
    try { await api.patch(`/maintenance/issues/${issue.id}`, { assigneeName: name }); toast({ tone: 'success', title: `${jobLabel(issue)} assigned to ${name}.` }); onChanged(); }
    catch (e) { setGiven(g => (g?.row === issue ? null : g)); toast({ tone: 'critical', title: 'Not assigned.', body: errorMessage(e, 'Try again in a moment.') }); }
  }
  const assigneeOptions = useMemo<FilterOption[]>(() => {
    const groupOf = (kind: string | null | undefined): string => (kind === 'in_house' ? 'In-house' : 'Contractors');
    const byName = new Map(technicians.map(t => [t.name, { value: t.name, label: t.name, group: groupOf(t.kind) }]));
    for (const issue of rows ?? []) {
      if (issue.vendorName && !byName.has(issue.vendorName)) byName.set(issue.vendorName, { value: issue.vendorName, label: issue.vendorName, group: groupOf(issue.assigneeKind) });
    }
    const named = [...byName.values()].sort((a, b) => a.group.localeCompare(b.group) || a.label.localeCompare(b.label));
    return [{ value: 'Unassigned', label: 'Unassigned' }, ...named];
  }, [technicians, rows]);

  // Each option in the Filters panel says how many jobs of this tab it would show.
  const n = (f: (i: Issue) => boolean) => (rows ? rows.filter(f).length : null);
  const showsMoney = money && tab !== 'pass_key';
  const columns = useMemo<Column<Issue>[]>(() => [
    { key: 'building', label: 'Building', value: i => i.buildingId, text: i => buildingName(i.propertyName), width: 150, hidden: true,
      filter: { kind: 'select', options: buildingOptions.map(o => ({ value: o.value, label: String(o.label), count: n(i => i.buildingId === o.value) })) } },
    { key: 'unit', label: 'Unit', value: i => i.unitId, text: i => `${unitText(i)} ${buildingName(i.propertyName)}`, sub: i => buildingName(i.propertyName), hideable: false, width: 120,
      filter: { kind: 'select', display: 'menu', options: unitOptions },
      render: i => <b className="text-ink font-mono">{unitText(i)}</b> },
    { key: 'issue', label: 'Problem', value: i => i.title, width: 240, filter: false,
      sub: i => i.source === 'booking'
        ? <>Guest check-in {stamp(checkInAt(i))}</>
        : <>From {SOURCE[i.source] ?? i.source}{i.reporter ? ` (${i.reporter})` : ''} · {stamp(i.reportedAt)}{i.windows.length > 0 && ` · window ${stamp(i.windows[0].startsAt)}`}{i.blocksUnit && ' · unit blocked'}</>,
      render: i => <span className="block whitespace-normal text-ink">{i.title}</span> },
    { key: 'urgency', label: 'Type', type: 'status', value: i => typeOf(i),
      status: jobBadge, width: 140, phone: 'meta',
      filter: { kind: 'select', options: Object.entries(JOB_TYPE).map(([value, label]) => ({ value, label, count: n(i => typeOf(i) === value) })) } },
    { key: 'status', label: 'Status', type: 'status', value: i => statusOf(i).label, status: i => { const s = statusOf(i); return { label: s.label, tone: s.tone === 'gold' ? 'neutral' : s.tone }; }, width: 160 },
    { key: 'category', label: 'Category', value: i => i.category, text: i => CATEGORY[i.category] ?? i.category, width: 120, hidden: true,
      filter: { kind: 'select', options: Object.entries(CATEGORY).map(([value, label]) => ({ value, label, count: n(i => i.category === value) })) } },
    { key: 'assignee', label: 'Assigned to', value: i => i.vendorName ?? 'Unassigned', text: i => (i.vendorName ? `${i.vendorName} ${i.assigneeKind === 'in_house' ? '(in-house)' : '(contractor)'}` : 'Unassigned'), width: 160,
      filter: { kind: 'select', display: 'menu', options: assigneeOptions },
      render: i => {
        const who = shownFor(given, i, i.vendorName ?? '');
        return canBulk && i.state !== 'resolved'
          ? <span className="block" onClick={e => e.stopPropagation()}>
              <SearchSelect label={`Assign ${jobLabel(i)}`} value={who} onChange={name => void assignOne(i, name)} allLabel={who || 'Unassigned'}
                placeholder="Search technicians and contractors" buttonClassName={cx('max-sm:h-11', !who && '[&>span]:text-danger!')}
                options={technicians.map(t => ({ value: t.name, label: t.name, group: t.kind === 'in_house' ? 'In-house' : 'Contractors' }))} />
            </span>
          : i.vendorName
          ? <span className="block truncate">{i.vendorName}<span className="text-muted-ink"> {i.assigneeKind === 'in_house' ? '(in-house)' : '(contractor)'}</span></span>
          : <span className="text-danger">Unassigned</span>;
      } },
    { key: 'due', label: 'Due', type: 'date', value: i => i.dueOn ?? null, width: 110, hidden: true, filter: false },
    { key: 'approval', label: 'Owner approval', type: 'status', value: i => i.approvalStatus ?? 'not_needed',
      filter: { kind: 'select', options: Object.entries(APPROVAL).map(([value, { label }]) => ({ value, label, count: n(i => (i.approvalStatus ?? 'not_needed') === value) })) },
      status: i => { const a = APPROVAL[i.approvalStatus ?? 'not_needed']; return { label: a.label, tone: a.tone === 'gold' ? 'neutral' : a.tone }; }, width: 150 },
    ...(showsMoney ? [{ key: 'cost', label: 'Cost', type: 'money' as const, value: (i: Issue) => i.finalAmount ?? i.quotedAmount, width: 110, title: 'The final cost, or the quote while the job is open.',
      filter: { kind: 'number' as const, bounds: COST_SLIDER_START },
      render: (i: Issue) => { const c = i.finalAmount ?? i.quotedAmount; return c == null ? <span className="text-faint">—</span> : <span className="tabular-nums whitespace-nowrap">{rm(c)}{i.finalAmount == null && <span className="text-muted-ink text-meta"> quote</span>}</span>; } }] : []),
    ...(showsMoney ? [
      { key: 'billing', label: 'Billing date', type: 'date' as const, value: (i: Issue) => i.billingDate, hidden: true, width: 130, filter: false as const },
      { key: 'collected', label: 'Collected', value: (i: Issue) => i.collectedAt, hidden: true, width: 130, title: 'When the money from the payer came in.', filter: false as const,
        text: collectedText, render: (i: Issue) => <span className={i.collectedAt ? 'text-ink' : 'text-warning'}>{collectedText(i)}</span> },
      { key: 'owed', label: 'Owed to technician', type: 'money' as const, value: (i: Issue) => i.contractorAmount, hidden: true, width: 150, filter: false as const },
      { key: 'paid', label: 'Technician paid', value: (i: Issue) => i.contractorPaidAt, hidden: true, width: 140, filter: false as const,
        text: paidText, render: (i: Issue) => <span className={i.contractorPaidAt ? 'text-ink' : 'text-warning'}>{paidText(i)}</span> },
    ] : []),
    { key: 'reported', label: 'Reported', type: 'datetime', value: i => i.reportedAt, hidden: true, width: 150, filter: false },
    { key: 'resolved', label: 'Finished', type: 'datetime', value: i => i.resolvedAt, hidden: true, width: 150, filter: false },
    ...(canBulk ? [{ key: 'delete', label: '', width: 56, align: 'right' as const, sortable: false, filter: false as const, noExport: true, hideable: false, phone: 'hide' as const,
      render: (i: Issue) => (
        <span className="flex justify-end pr-2">
          <button type="button" aria-label="Delete row" title={isOpenJob(i) ? 'Delete' : 'A finished job stays in History'} disabled={!isOpenJob(i)}
            onClick={e => { e.stopPropagation(); void deleteJobs([i]); }}
            className="p-1.5 rounded-md bg-transparent border-none text-faint transition-colors cursor-pointer hover:text-danger hover:bg-danger-bg disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-transparent disabled:hover:text-faint">
            <Icon name="Trash2" size="sm" />
          </button>
        </span>
      ) }] : []),
  ], [showsMoney, buildingOptions, unitOptions, assigneeOptions, canBulk, technicians, rows, given]); // rows: the filter counts

  return (
    <>
      <DataTable<Issue>
        id="maintenance.jobs" columns={columns} rows={rows} rowKey={i => i.id} loading={loading} error={error} onRetry={onRetry}
        renderCard={i => <JobCard i={i} money={showsMoney} />}
        onRowClick={i => onSelect(i.id)} rowTone={i => (i.id === selected ? 'gold' : i.state === 'resolved' ? 'muted' : null)}
        noun={['job', 'jobs']} exportName="maintenance-jobs" selectionKey={tab} above={above}
        filtered={filtered} onClearFilters={onClearFilters} toolbar={toolbar}
        empty={{ title: empty.title, icon: 'Wrench', action: empty.action }}
        selectable={canBulk}
        bulkActions={(picked, clear) => {
          const can = (m: Move) => picked.some(i => !moveSkip(i, m));
          return <>
            <Button size="sm" variant="secondary" icon={<Icon name="UserPlus" size="sm" />} onClick={() => setAssigning({ rows: picked, clear })}>Assign</Button>
            {can('start') && <Button size="sm" variant="secondary" icon={<Icon name="Play" size="sm" />} loading={busy === 'start'} onClick={() => void bulkMove(picked, 'start', clear)}>Start repair</Button>}
            {can('end') && <Button size="sm" variant="secondary" icon={<Icon name="Flag" size="sm" />} loading={busy === 'end'} onClick={() => void bulkMove(picked, 'end', clear)}>Repair finished</Button>}
            {money && can('done') && <Button size="sm" variant="primary" icon={<Icon name="CheckCheck" size="sm" />} loading={busy === 'done'} onClick={() => void bulkMove(picked, 'done', clear)}>Done (no cost)</Button>}
            {money && can('reopen') && <Button size="sm" variant="secondary" icon={<Icon name="RotateCcw" size="sm" />} loading={busy === 'reopen'} onClick={() => void bulkMove(picked, 'reopen', clear)}>Reopen</Button>}
            {picked.some(isOpenJob) && <Button size="sm" variant="danger" icon={<Icon name="Trash2" size="sm" />} loading={busy === 'delete'} onClick={() => void deleteJobs(picked, clear)}>Delete</Button>}
          </>;
        }}
      />
      {confirmUi}
      {assigning && <BulkAssignModal rows={assigning.rows} onClose={() => setAssigning(null)}
        onDone={() => { assigning.clear(); setAssigning(null); onChanged(); }} />}
    </>
  );
}

/** The phone card (two lines): the problem and the cost (or its type), then unit, building and who has it, status on the right. */
function JobCard({ i, money }: { i: Issue; money: boolean }) {
  const s = statusOf(i);
  const cost = i.finalAmount ?? i.quotedAmount;
  const type = typeOf(i) !== 'normal' ? jobBadge(i) : null;
  const right = money && cost != null ? <>{rm(cost)}{i.finalAmount == null && <span className="text-meta text-muted-ink font-normal"> quote</span>}</>
    : type ? <span className={type.tone === 'critical' ? 'text-danger' : 'text-ink-2'}>{type.label}</span> : null;
  const meta = [
    `${unitText(i)} · ${buildingName(i.propertyName)}`,
    i.source === 'booking' ? `Guest check-in ${stamp(checkInAt(i))}` : CATEGORY[i.category] ?? i.category,
    i.vendorName ?? 'Unassigned',
    i.blocksUnit && i.state !== 'resolved' ? 'unit blocked' : null,
    i.dueOn && typeOf(i) === 'normal' && i.state !== 'resolved' ? `due ${dateShort(i.dueOn)}` : null,
  ].filter(Boolean).join(' · ');
  return (
    <PhoneCard title={i.title} right={right} meta={meta}
      badge={<StatusBadge tone={s.tone === 'gold' ? 'neutral' : s.tone} size="sm">{s.label}</StatusBadge>} />
  );
}

/** One technician or contractor for every ticked job (PATCH each job, as the detail panel does). */
function BulkAssignModal({ rows, onClose, onDone }: { rows: Issue[]; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const techs = useTechnicians();
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function save() {
    if (!name.trim()) { setError('Pick who does the jobs.'); return; }
    setBusy(true); setError(null);
    const todo = rows.filter(i => i.state !== 'resolved');
    const left = rows.filter(i => i.state === 'resolved').map(i => ({ label: jobLabel(i), reason: 'Finished, reopen it first' }));
    const res = await runEach(todo, i => api.patch(`/maintenance/issues/${i.id}`, { assigneeName: name.trim() }), jobLabel);
    const failed = [...res.failed, ...left];
    toast({
      tone: res.ok === 0 ? 'critical' : failed.length ? 'warning' : 'success',
      title: res.ok ? `${plural(res.ok, 'job')} assigned to ${name.trim()}.` : 'No job assigned.',
      body: skippedNote(failed) || undefined,
    });
    onDone();
  }
  return (
    <OpsModal title="Assign jobs" eyebrow="Maintenance" size="sm" sub={`${plural(rows.length, 'job')} ticked. Each goes to the same technician or contractor.`} onClose={onClose} busy={busy}
      footer={footer(onClose, busy, 'Assign', () => void save())}>
      <FormRow label="Assign to" error={error}><AssigneePicker value={name} onChange={v => { setName(v); setError(null); }} techs={techs} /></FormRow>
    </OpsModal>
  );
}

/* ---------- the detail panel ---------- */

function IssueDetail({ issue: i, billing, money, skus, onClose, onChanged }: { issue: Issue; billing: boolean; money: boolean; skus: Sku[]; onClose: () => void; onChanged: () => void }) {
  const toast = useToast();
  const files = useApi<{ data: FileItem[] }>(`/maintenance/issues/${i.id}/documents`);
  // Whether the signed-in person has petty cash: without it, the Claim box offers Direct Claim to Me only.
  const me = useApi<Me>(money && typeOf(i) !== 'pass_key' ? '/claims/me' : null);
  const techs = useTechnicians();
  const [confirmUi, ask] = useConfirm();
  const [busy, setBusy] = useState<string | null>(null);
  const [assignee, setAssignee] = useState(i.vendorName ?? '');
  const [item, setItem] = useState(i.skuId ?? 'other');
  const [quoteSen, setQuoteSen] = useState<number | null>(i.quotedAmount);
  const [billingDate, setBillingDate] = useState(i.billingDate ?? '');
  const [payer, setPayer] = useState<ChargeTo>(i.chargeTo);
  const [owedSen, setOwedSen] = useState<number | null>(i.contractorAmount);
  const [stage, setStage] = useState<'before' | 'after'>(i.endedAt || i.state === 'resolved' ? 'after' : 'before');
  const [windowOpen, setWindowOpen] = useState(false);
  const [blockOpen, setBlockOpen] = useState(false);
  const [completeOpen, setCompleteOpen] = useState(false);
  const [exchange, setExchange] = useState(false);
  const [makingJob, setMakingJob] = useState(false);
  // The fields start from the job and follow it when it changes under them (Arrange a contractor, the items, someone
  // else), so a later Save never sends back an old figure. Adjusted while rendering, so nothing shows the old one.
  const [seen, setSeen] = useState(i);
  if (seen !== i) {
    setSeen(i);
    if (i.vendorName !== seen.vendorName) setAssignee(i.vendorName ?? '');
    if (i.skuId !== seen.skuId) setItem(i.skuId ?? 'other');
    if (i.quotedAmount !== seen.quotedAmount) setQuoteSen(i.quotedAmount);
    if (i.billingDate !== seen.billingDate) setBillingDate(i.billingDate ?? '');
    if (i.chargeTo !== seen.chargeTo) setPayer(i.chargeTo);
    if (i.contractorAmount !== seen.contractorAmount) setOwedSen(i.contractorAmount);
  }
  const done = i.state === 'resolved';
  // Waiting for office (0462): a report is made a job or closed first; a contractor-only job waits for its contractor.
  const why = waitingFor(i);
  const isReport = !!why && why !== 'contractor';
  const isTypedAssignee = !!assignee.trim() && !techs.some(t => t.name === assignee);
  const media = (files.data?.data ?? []).filter(f => f.kind === 'photo' || f.kind === 'video');
  const docs = (files.data?.data ?? []).filter(f => f.kind !== 'photo' && f.kind !== 'video');
  const claimDocs = docs.filter(f => f.kind === 'purchase');
  const otherDocs = docs.filter(f => f.kind !== 'purchase');
  const shownMedia = media.filter(m => (m.stage ?? 'before') === stage);
  const counts = { before: media.filter(m => (m.stage ?? 'before') === 'before').length, after: media.filter(m => m.stage === 'after').length };
  const charge = i.finalAmount ?? i.quotedAmount;
  const collectFrom = COLLECT_FROM[i.chargeTo];
  const isPassKey = typeOf(i) === 'pass_key';
  const { user } = useSession();
  const canDeletePassKey = isPassKey && !done && !!user && !FIELD_ROLES.includes(user.role) && user.role !== 'owner';
  // Arrange a contractor (stage 4 of the task flow): a job waiting for one has its own box in place of Assigned to.
  const arranging = !done && (why === 'contractor' || why === 'need_outsource');
  // On a contractor job, what we pay the contractor, the quote and who pays are management's (maintenanceOutsource).
  const mayPrice = mayWork(user, 'maintenanceOutsource');
  const priceLocked = isContractorJob(i) && !mayPrice;
  const doneWhy = priceLocked ? 'Only management marks a contractor job done: it sets the final amount and who pays.'
    : awaitingOwner(i) ? "Waiting for the owner's approval." : counts.after === 0 ? 'Add a photo of the fixed job first (Photos, Fixed).' : null;

  const refresh = useCallback(() => { files.reload(); onChanged(); }, [files, onChanged]);
  // Inside its own box a file shows its date only; an older kind (a claim, invoice or receipt) keeps its name too.
  const docRow = (d: FileItem) => ({ id: d.id, name: d.fileName, href: d.url, size: d.byteSize ?? null,
    label: d.kind === 'purchase' || d.kind === 'pod' ? dateShort(d.uploadedAt) : `${DOC_KIND[d.kind] ?? 'File'} · ${dateShort(d.uploadedAt)}`,
    // A claim was also handed in to finance as a receipt: it is cancelled there, not here.
    onRemove: done || d.kind === 'purchase' ? undefined : () => void removeFile(d) });
  const assignTo = (name: string) => act('assign', () => api.patch(`/maintenance/issues/${i.id}`, { assigneeName: name }), `Assigned to ${name}.`);
  function pickAssignee(name: string) {
    setAssignee(name);
    if (name !== (i.vendorName ?? '') && techs.some(t => t.name === name)) void assignTo(name).then(ok => { if (!ok) setAssignee(i.vendorName ?? ''); });
  }
  async function act(key: string, fn: () => Promise<unknown>, ok: string, body?: string) {
    setBusy(key);
    try { await fn(); toast({ tone: 'success', title: ok, body }); refresh(); return true; }
    catch (e) { toast({ tone: 'critical', title: 'Not saved.', body: errorMessage(e, 'Try again in a moment.') }); return false; }
    finally { setBusy(null); }
  }
  async function removeFile(f: FileItem) {
    const ok = await ask({ title: 'Remove this file?', body: 'It is deleted from the job for everyone.', confirmLabel: 'Remove', danger: true });
    if (ok === null) return;
    void act('remove', () => api.del(`/maintenance/issues/${i.id}/documents/${f.id}`), 'File removed.');
  }
  async function removePhoto(m: MediaItem) {
    const ok = await ask({ title: `Remove this ${m.kind === 'video' ? 'video' : 'photo'}?`, body: 'It is deleted from the job for everyone.', confirmLabel: 'Remove', danger: true });
    if (ok === null) return;
    void act('remove', () => api.del(`/maintenance/issues/${i.id}/photos/${m.id}`), m.kind === 'video' ? 'Video removed.' : 'Photo removed.');
  }
  // A unit with a pass key fee charges its owner when the job is done (functions/_lib/passKeyJobs.ts): the toast says so.
  async function passKeyDone() {
    setBusy('passKeyDone');
    try {
      const r = await api.post<{ charged?: { amount: number; incurredOn: string } | null }>(`/maintenance/issues/${i.id}/pass-key-done`, {});
      toast({ tone: 'success', title: 'Pass key done.', body: r?.charged ? `${rm(r.charged.amount)} charged to the owner, dated ${date(r.charged.incurredOn)}, the check-in day.` : undefined });
      refresh();
    } catch (e) { toast({ tone: 'critical', title: 'Not saved.', body: errorMessage(e, 'Try again in a moment.') }); }
    finally { setBusy(null); }
  }
  async function noJobNeeded() {
    const ok = await ask({ title: 'Close this report with no job?', confirmLabel: 'No job needed',
      body: 'Nothing is done and nobody is charged. The report and its photos stay under History, and Reopen brings it back here.',
      meta: <>{jobLabel(i)} · {i.title}</> });
    if (ok === null) return;
    void act('noJob', () => api.post(`/maintenance/issues/${i.id}/no-job`, {}), 'Report closed: no job needed.');
  }
  async function deletePassKeyJob() {
    const ok = await ask({ title: 'Delete this Pass key job?', confirmLabel: 'Delete job', danger: true,
      body: i.reservationId
        ? 'It is removed for everyone. The reservation is marked "Guest checks in by themselves", so no new Pass key job is made. Untick that on the reservation to bring the job back.'
        : 'It is removed for everyone, with its photos. This cannot be undone.',
      meta: <>{jobLabel(i)} · {i.title}</> });
    if (ok === null) return;
    setBusy('delete');
    try { await api.del(`/maintenance/issues/${i.id}`); toast({ tone: 'success', title: 'Pass key job deleted.' }); onClose(); onChanged(); }
    catch (e) { toast({ tone: 'critical', title: 'Not deleted.', body: errorMessage(e, 'Try again in a moment.') }); setBusy(null); }
  }
  // Approval and collection are money decisions, so each asks once with the unit, job and amount in view.
  async function recordApproval() {
    const ok = await ask({ title: "Record the owner's approval?", confirmLabel: 'Record approval',
      body: 'Only do this once the owner has said yes. The job can then go ahead.',
      meta: <>{jobLabel(i)} · {i.title}<br />Quote: {i.quotedAmount != null ? rm(i.quotedAmount) : 'no amount yet'}</> });
    if (ok === null) return;
    void act('approve', () => api.post(`/maintenance/issues/${i.id}/approve`, { approved: true, quotedAmount: i.quotedAmount }), 'Approval recorded.', 'The job can go ahead.');
  }
  async function markCollected(day: string | null) {
    if (day) {
      const ok = await ask({ title: `Mark collected from ${collectFrom}?`, confirmLabel: 'Mark collected',
        meta: <>{jobLabel(i)} · {i.title}<br />{charge != null ? rm(charge) : '—'}, collected {date(day)}</> });
      if (ok === null) return;
    }
    void act('collected', () => api.patch(`/maintenance/issues/${i.id}`, { collectedAt: day }), day ? 'Marked collected.' : 'Marked not collected.');
  }
  async function uploadDocs(list: FileList) {
    const picked = Array.from(list);
    setBusy('docs');
    const res = await runEach(picked, f => uploadTo(`/maintenance/issues/${i.id}/documents`, { kind: 'pod' })(f), f => f.name);
    setBusy(null);
    toast({ tone: res.ok === 0 ? 'critical' : res.failed.length ? 'warning' : 'success', title: res.ok ? `${plural(res.ok, 'file')} attached.` : 'Nothing attached.', body: skippedNote(res.failed) || undefined });
    refresh();
  }

  // One Save for the quote, the billing date and who pays: only what changed is sent.
  const billingDelta: Record<string, unknown> = {};
  if (!done && quoteSen !== i.quotedAmount) billingDelta.quotedAmount = quoteSen;
  if (billing && (billingDate || null) !== i.billingDate) billingDelta.billingDate = billingDate || null;
  if (!done && payer !== i.chargeTo) billingDelta.chargeTo = payer;

  const steps: { label: string; at: string | null; on: boolean; note?: string }[] = [
    { label: 'Reported', at: i.reportedAt, on: true, note: `${SOURCE[i.source] ?? i.source}${i.reporter ? `, ${i.reporter}` : ''}` },
    { label: 'Assigned', at: null, on: !!i.vendorName, note: i.vendorName ? `${i.vendorName}${i.assigneeKind ? ` (${KIND_WORD[i.assigneeKind].toLowerCase()})` : ''}` : undefined },
    { label: 'Quote', at: null, on: i.quotedAmount != null, note: money && i.quotedAmount != null ? `${rm(i.quotedAmount)}${i.billingDate ? `, billed ${date(i.billingDate)}` : ''}` : undefined },
    { label: i.ownerApprovalRequired ? (i.ownerApprovedAt ? 'Owner approved' : 'Owner approval') : 'Approval', at: i.ownerApprovedAt, on: !!i.ownerApprovedAt || (i.quotedAmount != null && !awaitingOwner(i)), note: awaitingOwner(i) ? 'Waiting for the owner' : !i.ownerApprovalRequired && i.quotedAmount != null ? 'Not needed' : undefined },
    { label: 'In progress', at: i.startedAt, on: started(i) },
    { label: 'Done', at: i.resolvedAt, on: done, note: done && money && i.finalAmount != null ? `${rm(i.finalAmount)}, ${PAYER_SHORT[i.chargeTo]}` : undefined },
  ];
  // "Next" is the first step not done AFTER the furthest one that is done, so a skipped step (no assignee, no quote) never shows as next.
  const lastOn = steps.reduce((n, s, k) => (s.on ? k : n), -1);
  const current = done ? -1 : steps.findIndex((s, k) => k > lastOn && !s.on);

  return (
    <div className="ops-detail flex flex-col gap-4 p-5 text-copy">
      {confirmUi}
      <div className="sticky top-0 z-[2] -mx-5 -mt-5 px-5 pt-4 pb-4 bg-black text-white flex items-start gap-3">
        <div className="flex-1 min-w-0 flex flex-col gap-1">
          <div className="text-caption font-semibold tracking-[0.12em] uppercase text-gold">{buildingName(i.propertyName)} · {unitText(i)}</div>
          <div className="text-title leading-tight font-semibold">{i.title}</div>
          <div className="mt-1.5 flex items-center gap-1.5 flex-wrap">
            {steps.map((s, k) => (
              <span key={s.label} title={s.label} className={cx('h-1.5 rounded-full flex-1 min-w-[18px]', s.on ? 'bg-gold' : k === current ? 'bg-faint' : 'bg-charcoal')} />
            ))}
          </div>
          <div className="text-meta text-on-dark">{current < 0 ? 'Done' : `Next: ${steps[current].label}`}</div>
        </div>
        <span className="[&_button]:text-white [&_button]:border-charcoal [&_button]:bg-transparent"><CloseButton onClick={onClose} /></span>
      </div>
      <div className="flex gap-1.5 flex-wrap">
        <StatusBadge tone={jobBadge(i).tone}>{jobBadge(i).label}</StatusBadge>
        {i.approvalStatus === 'approved' && <StatusBadge tone="success">Owner approved</StatusBadge>}
        <StatusBadge tone="neutral">{CATEGORY[i.category] ?? i.category}</StatusBadge>
        <StatusBadge tone={statusOf(i).tone}>{statusOf(i).label}</StatusBadge>
        {i.blocksUnit && <StatusBadge tone="critical">Unit blocked</StatusBadge>}
        {money && billing && collectFrom && (done || i.collectedAt) && charge != null && charge > 0 && (i.collectedAt
          ? <StatusBadge tone="success">Collected</StatusBadge>
          : <StatusBadge tone="warning">Not collected</StatusBadge>)}
      </div>
      {i.detail && <p className="m-0 text-ink whitespace-pre-wrap">{i.detail}</p>}
      {(i.fromIssue || i.helperName || (i.handedOverBy && !why)) && (
        <div className="flex flex-col gap-0.5 text-meta text-muted-ink">
          {i.fromIssue && <span>From {i.fromIssue.by ? `${i.fromIssue.by}'s check` : 'a check'}{i.fromIssue.title ? `: ${i.fromIssue.title}` : ''}</span>}
          {i.handedOverBy && !why && <span>Handed to the office by {i.handedOverBy}</span>}
          {i.helperName && <span>Helped by {i.helperName}</span>}
        </div>
      )}

      <ol className="m-0 p-0 list-none flex flex-col">
        {steps.map((s, n) => (
          <li key={s.label} className="flex gap-2.5 min-h-[30px]">
            <span className="flex flex-col items-center flex-none w-4 pt-1">
              <span className={cx('w-2.5 h-2.5 rounded-full', s.on ? 'bg-black' : n === current ? 'bg-gold' : 'bg-line')} />
              {n < steps.length - 1 && <span className={cx('w-px flex-1 mt-0.5', s.on ? 'bg-black' : 'bg-line')} />}
            </span>
            <span className={cx('pb-2', s.on ? 'text-ink' : n === current ? 'text-ink font-medium' : 'text-faint')}>
              {s.label}{s.at && <span className="text-muted-ink"> · {stamp(s.at)}</span>}{s.note && <span className="text-muted-ink"> · {s.note}</span>}
            </span>
          </li>
        ))}
      </ol>

      {why && (
        <div className="rounded-control bg-warning-bg text-warning p-3 flex flex-col gap-2">
          <span className="font-semibold">{WAITING[why].label} · waiting for the office</span>
          <span>{WAITING[why].body(i)}</span>
          {isReport && <div className="flex gap-2 flex-wrap">
            <Button size="sm" variant="primary" className="max-sm:min-h-11" onClick={() => setMakingJob(true)}>Make it a job</Button>
            <Button size="sm" variant="secondary" className="max-sm:min-h-11" loading={busy === 'noJob'} onClick={() => void noJobNeeded()}>No job needed</Button>
          </div>}
        </div>
      )}
      {arranging && <ArrangeContractor issue={i} techs={techs} billing={billing} mayPrice={mayPrice} onDone={refresh} />}
      {makingJob && <AddJobForm units={[]} report={{ id: i.id, place: `${buildingName(i.propertyName)} ${unitText(i)}`, title: i.title, category: i.category, urgent: isUrgent(i) }}
        onClose={() => setMakingJob(false)} onDone={() => { setMakingJob(false); toast({ tone: 'success', title: 'Made a job.', body: 'It is under Open now.' }); refresh(); }} />}

      {awaitingOwner(i) && (
        <div className="rounded-control bg-warning-bg text-warning p-3 flex flex-col gap-2">
          <span>The quote{money && i.quotedAmount != null ? ` of ${rm(i.quotedAmount)}` : ''} is waiting for the owner's approval. Work cannot start until then.</span>
          <span className="text-meta">{i.ownerHasLogin ? 'The owner has been told and can approve it on the owner portal.' : 'This owner has no owner portal login, so they cannot approve it there. Ask them, then record their answer here.'}</span>
          {money && <div className="flex gap-2 flex-wrap">
            <Button size="sm" variant="secondary" loading={busy === 'approve'}
              onClick={() => void recordApproval()}>Record owner's approval</Button>
            {i.ownerHasLogin && <Button size="sm" variant="tertiary" loading={busy === 'resend'}
              onClick={() => void act('resend', () => api.post(`/maintenance/issues/${i.id}/request-approval`, {}), 'Sent to the owner again.')}>Send again</Button>}
          </div>}
        </div>
      )}

      {needsSupport(i) && (
        <div className="rounded-control bg-critical-bg text-critical p-3 flex flex-col gap-2">
          <span className="font-semibold">{i.vendorName ?? 'The technician'} needs support · {stamp(i.supportRequestedAt ?? '')}</span>
          <span className="whitespace-pre-wrap [overflow-wrap:anywhere]">Tried: {i.supportNote}</span>
          <Button size="sm" variant="secondary" className="self-start max-sm:min-h-11" loading={busy === 'support'}
            onClick={() => void act('support', () => api.del(`/maintenance/issues/${i.id}/support`), 'Support request cleared.')}>Support given</Button>
        </div>
      )}

      {!done && i.jobType && <JobPlan i={i} busy={busy} act={act} />}
      {waitingParts(i) && <div className="rounded-control bg-warning-bg text-warning p-3">The owner approved. The technicians see this job once the parts are ticked as arrived.</div>}

      {!done && !arranging && (
        <section className="flex flex-col gap-2">
          <h3 className="m-0 text-copy font-semibold">Assigned to</h3>
          <div className="max-sm:[&>div>span:last-child>button]:min-h-11"><AssigneePicker key={i.vendorName ?? ''} value={assignee} onChange={pickAssignee} techs={techs} /></div>
          {isTypedAssignee && <Button size="sm" variant="secondary" className="self-start" disabled={assignee.trim() === (i.vendorName ?? '')} disabledReason="Type a different name."
            loading={busy === 'assign'} onClick={() => void assignTo(assignee.trim())}>Save</Button>}
        </section>
      )}
      {!isPassKey && <section className="flex flex-col gap-2 rounded-card border border-solid border-line p-3.5">
        <h3 className="m-0 text-copy font-semibold">Items, cost and profit</h3>
        <JobMoneyPanel key={[i.quotedAmount, i.contractorAmount, i.finalAmount, i.chargeTo, i.state].join('|')} kind="maintenance" jobId={i.id} unitId={i.unitId} catalog={skus} onChanged={onChanged}
          itemsLocked={done ? 'The job is finished; reopen it to change its items.' : priceLocked ? 'Only management changes the items of a contractor job: their total is its quote.'
            : i.ownerApprovedAt && i.chargeTo === 'owner' ? 'The owner approved this quote, so its items stay as they are.' : null}
          fallback={<>
      {!done && (
          <section className="flex flex-col gap-2">
            <h3 className="m-0 text-copy font-semibold">Item</h3>
            <SearchSelect label="Item" size="md" value={item} onChange={setItem} placeholder="Search items by name or code"
              options={[...skus.filter(s => s.active || s.id === i.skuId).map(s => ({ value: s.id, label: s.name, hint: s.code, group: CATEGORY[s.category] ?? 'Other' })), { value: 'other', label: 'Other (not on the list)', group: 'Not in the catalog' }]} />
            <Button size="sm" variant="secondary" className="self-start" disabled={item === (i.skuId ?? 'other')} disabledReason="Pick a different item."
              loading={busy === 'item'} onClick={() => void act('item', () => api.patch(`/maintenance/issues/${i.id}`, { skuId: item === 'other' ? null : item }), 'Item saved.')}>Save</Button>
          </section>
        )}
        {done && <p className="m-0 text-muted-ink">Item: {i.skuName ? `${i.skuName}${i.skuCode ? ` (${i.skuCode})` : ''}` : 'Other (not on the list)'}.</p>}
              {done && <p className="m-0 text-muted-ink">Item: {i.skuName ? `${i.skuName}${i.skuCode ? ` (${i.skuCode})` : ''}` : 'Other (not on the list)'}.</p>}
          </>} />
      </section>}
      {done && i.vendorName && <p className="m-0 text-muted-ink">Done by {i.vendorName}{i.assigneeKind ? ` (${KIND_WORD[i.assigneeKind].toLowerCase()})` : ''}.</p>}

      {isPassKey || arranging ? null : money ? (
        <section className="flex flex-col gap-2.5 rounded-card border border-solid border-line p-3.5">
          <h3 className="m-0 text-copy font-semibold">Quote and billing</h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <FormRow label={done ? 'Final amount' : 'Quote, RM'}>
              {done || priceLocked ? <span className="h-10 flex items-center tabular-nums">{(done ? i.finalAmount : i.quotedAmount) != null ? rm((done ? i.finalAmount : i.quotedAmount)!) : '—'}</span>
                : <MoneyInput prefix className={INPUT} valueSen={quoteSen} onChangeSen={setQuoteSen} aria-label="Quote in RM" />}
            </FormRow>
            {billing && <FormRow label="Billing date" hint="The cost goes on the unit in this month.">
              <DateField aria-label="Billing date" className={INPUT} value={billingDate} onChange={setBillingDate} />
            </FormRow>}
            {done || !i.unitId || priceLocked
              ? <FormRow label="Who pays"><span className="h-10 flex items-center">{PAYER[i.chargeTo]}</span></FormRow>
              : <ChoiceChips<ChargeTo> label="Who pays" value={payer} onChange={setPayer}
                  options={(['owner', 'the_conts', 'guest_deposit'] as ChargeTo[]).concat(i.chargeTo === 'warranty' ? ['warranty'] : []).map(p => ({ value: p, label: PAYER[p] }))} />}
          </div>
          {priceLocked && <span className="text-meta text-muted-ink">Only management sets the contractor's price, the quote and who pays on a contractor job.</span>}
          {(billing || (!done && !priceLocked)) && <Button size="sm" variant="secondary" className="self-start" disabled={!Object.keys(billingDelta).length} disabledReason="Change something first."
            loading={busy === 'billing'} onClick={() => void act('billing', () => api.patch(`/maintenance/issues/${i.id}`, billingDelta), 'Saved.',
              done && billingDelta.billingDate ? 'The cost on the unit moved to the new billing date.' : undefined)}>Save</Button>}

          {!done && i.chargeTo === 'owner' && i.quotedAmount != null && !awaitingOwner(i) && (
            <div className="flex items-center gap-3 flex-wrap pt-2.5 [border-top:1px_solid_var(--color-line-soft)]">
              <span className="flex-1 min-w-[180px] flex flex-col">
                <span className="font-medium">Owner approval</span>
                <span className="text-meta text-muted-ink">{i.ownerApprovedAt ? `Approved ${stamp(i.ownerApprovedAt)}.`
                  : 'Not sent. Send the quote if the owner should agree before work starts.'}</span>
              </span>
              {!i.ownerApprovedAt && <Button size="sm" variant="secondary" icon={<Icon name="Send" size="sm" />} loading={busy === 'ask'}
                onClick={() => void act('ask', () => api.post(`/maintenance/issues/${i.id}/request-approval`, {}), 'Sent to the owner for approval.',
                  i.ownerHasLogin ? 'They see it on the owner portal. Work waits until they approve.' : 'This owner has no portal login: ask them, then record their answer here.')}>Send to owner for approval</Button>}
            </div>
          )}

          {billing && (
            <div className="flex flex-col gap-2.5 pt-2.5 [border-top:1px_solid_var(--color-line-soft)]">
              {collectFrom ? (
                <DateMark label={`Collected from ${collectFrom}`} amount={charge} at={i.collectedAt} busy={busy === 'collected'} markLabel="Mark collected"
                  note={charge == null ? 'Add the quote first.' : i.chargeTo === 'owner' ? 'Taken off the owner statement for the billing month, or paid by the owner directly.' : undefined}
                  onSet={day => void markCollected(day)} />
              ) : <span className="text-meta text-muted-ink">{PAYER[i.chargeTo]} pays: nothing to collect.</span>}
              <div className="flex flex-col gap-1.5">
                <span className="font-medium">Owed to {i.vendorName ?? 'the technician or contractor'}</span>
                {priceLocked ? <span className="tabular-nums">{i.contractorAmount != null ? rm(i.contractorAmount) : '—'}</span> : <div className="flex gap-2">
                  <div className="flex-1 min-w-0"><MoneyInput prefix className={INPUT} valueSen={owedSen} onChangeSen={setOwedSen} aria-label="Amount owed to the technician or contractor in RM" /></div>
                  <Button size="sm" variant="secondary" className="h-10" disabled={owedSen === i.contractorAmount} disabledReason="Change the amount first."
                    loading={busy === 'owed'} onClick={() => void act('owed', () => api.patch(`/maintenance/issues/${i.id}`, { contractorAmount: owedSen }), 'Amount owed saved.')}>Save</Button>
                </div>}
                <span className="text-meta text-muted-ink">What their claim says. Attach the claim below so accounts can pay it.</span>
              </div>
              {!!i.staffPurchasesSen && (
                <span className="text-meta">Bought by staff for this job: <strong>{rm(i.staffPurchasesSen)}</strong>, handed in as receipts and paid back to them. Part of the job's cost; the owner pays the quote only.</span>
              )}
              <DateMark label="Paid to the technician or contractor" amount={i.contractorAmount} at={i.contractorPaidAt} busy={busy === 'paid'} markLabel="Mark paid"
                note={i.contractorAmount == null ? 'Enter the amount owed first.' : undefined}
                onSet={day => void act('paid', () => api.patch(`/maintenance/issues/${i.id}`, { contractorPaidAt: day }), day ? 'Marked paid.' : 'Marked not paid.')} />
            </div>
          )}

          <span className="text-meta text-muted-ink pt-2.5 [border-top:1px_solid_var(--color-line-soft)]">
            {done
              ? (i.expensed ? `On the unit's costs: ${rm(i.expensed)}${i.expensedOn ? `, ${monthLabel(i.expensedOn)} (dated ${date(i.expensedOn)})` : ''}.` : "Nothing was put on the unit's costs.")
              : `When the job is marked done, the final amount goes on the unit's costs${billing && i.billingDate ? ` for ${monthLabel(i.billingDate)}` : ' on the billing date'}.`}
          </span>
        </section>
      ) : (
        <p className="m-0 text-muted-ink">Paid by {PAYER[i.chargeTo].toLowerCase()}.</p>
      )}

      {!isPassKey && <section className="flex flex-col gap-2">
        <div className="flex items-center gap-2">
          <h3 className="m-0 text-copy font-semibold flex-1">Repair windows</h3>
          {!done && <Button size="sm" variant="secondary" icon={<Icon name="CalendarClock" size="sm" />} onClick={() => setWindowOpen(true)}>Add window</Button>}
        </div>
        {i.windows.length === 0 ? <span className="text-muted-ink">{done ? "No window was recorded." : "No time agreed yet. Add when the technician may enter: between guests, or a slot the guest agreed."}</span>
          : i.windows.map(w => (
            <div key={w.id} className={cx('rounded-control p-2.5 flex flex-col gap-1', w.overlaps.length ? 'bg-critical-bg' : 'bg-muted')}>
              <div className="flex items-center gap-2">
                <b className="flex-1 [font-variant-numeric:tabular-nums]">{stamp(w.startsAt)} – {w.startsAt.slice(0, 10) === w.endsAt.slice(0, 10) ? hm(w.endsAt) : stamp(w.endsAt)}</b>
                {!done && <button type="button" aria-label="Remove window" className="text-muted-ink cursor-pointer hover:text-danger" onClick={() => void act(`w-${w.id}`, () => api.del(`/maintenance/issues/${i.id}/windows/${w.id}`), 'Window removed.')}><Icon name="Trash2" size="sm" /></button>}
              </div>
              {w.note && <span className="text-muted-ink">{w.note}</span>}
              {w.overlaps.map(o => <span key={o.reservationId} className="text-meta text-danger">Overlaps the reservation of {o.guestName} ({dateShort(o.checkIn)} {o.checkInTime} to {dateShort(o.checkOut)} {o.checkOutTime}). Make sure the guest agreed.</span>)}
            </div>
          ))}
      </section>}

      {isPassKey ? (
        <section className="flex flex-col gap-2.5">
          <AttachmentLabel title="Proof" count={media.length}
            hint={<PhotosPdfButton items={media} title={jobLabel(i)} sub={`Maintenance: ${i.title}`} fileStem={jobLabel(i)} label={() => 'Proof'} />} />
          <span className="text-meta text-muted-ink">Needed before Pass key done.</span>
          {files.loading && !files.data ? <Skeleton height={96} /> : (
            <MediaGallery items={media} upload={done ? undefined : uploadTo(`/maintenance/issues/${i.id}/photos`, { kind: 'after' }, jobLabel(i))} onDone={refresh} onRemove={done ? undefined : m => void removePhoto(m)}
              addLabel="Add proof" emptyText="No proof yet." />
          )}
        </section>
      ) : (
      <section className="flex flex-col gap-2.5">
        <AttachmentLabel title="Photos and videos" count={media.length}
          hint={<PhotosPdfButton items={[...media].sort((a, b) => Number(a.stage === 'after') - Number(b.stage === 'after'))} title={jobLabel(i)} sub={`Maintenance: ${i.title}`} fileStem={jobLabel(i)}
            label={m => (m.stage === 'after' ? 'Fixed' : 'The problem')} />} />
        <Segmented label="Problem or fixed" value={stage} onChange={setStage} options={[
          { value: 'before', label: <>The problem <span className="text-muted-ink tabular-nums">{counts.before}</span></> },
          { value: 'after', label: <>Fixed <span className="text-muted-ink tabular-nums">{counts.after}</span></> },
        ]} />
        <span className="text-meta text-muted-ink">{stage === 'before' ? 'What was wrong, as reported.' : 'Proof the job is settled. Needed before the job can be marked done.'}</span>
        {files.loading && !files.data ? <Skeleton height={96} /> : (
          <MediaGallery key={stage} items={shownMedia} upload={done ? undefined : uploadTo(`/maintenance/issues/${i.id}/photos`, { kind: stage }, jobLabel(i))} onDone={refresh} onRemove={done ? undefined : m => void removePhoto(m)}
            addLabel={stage === 'before' ? 'Add photo of the problem' : 'Add proof it is fixed'} emptyText={stage === 'before' ? 'No photo of the problem yet.' : 'No proof yet. Add one when the job is settled.'} />
        )}
      </section>
      )}

      {money && !isPassKey && (
        <>
          <section className="flex flex-col gap-2">
            <AttachmentLabel title="Claim" count={claimDocs.length} hint="The invoice for something you paid for this job, handed in to be paid back." />
            <FileList files={claimDocs.map(docRow)} />
            {!done && <JobClaimBox jobId={i.id} route={me.data?.route ?? null} t={PORTAL_ENGLISH} onDone={refresh} />}
          </section>
          <section className="flex flex-col gap-2">
            <AttachmentLabel title="Receipt / Proof of work and product" count={otherDocs.length} hint="Receipts, and photos or PDFs of the work and the products. Kept on the job." />
            <FileList files={otherDocs.map(docRow)} />
            <FileDropRow label="Add files" hint="Photos or PDFs, several at once" accept="image/*,application/pdf" multiple busy={busy === 'docs'} onPick={fl => void uploadDocs(fl)} />
          </section>
        </>
      )}

      {done ? (
        <section className="flex flex-col gap-3 pt-4 [border-top:1px_solid_var(--color-line-soft)]">
          {money && i.finalAmount != null && <p className="m-0">Final cost {rm(i.finalAmount)}, {PAYER[i.chargeTo].toLowerCase()}{i.expensed ? '. Recorded as an expense on the unit.' : '.'}</p>}
          {money && <Button variant="secondary" loading={busy === 'reopen'} onClick={() => void act('reopen', () => api.patch(`/maintenance/issues/${i.id}`, { state: 'reopened' }), 'Job reopened.')}>Reopen</Button>}
        </section>
      ) : (
        <>
          {(!i.blocksUnit || skus.some(s => s.trackStock && s.active && s.stockOnHand > 0)) && (
            <section className="flex flex-col rounded-card border border-solid border-line overflow-hidden">
              {!i.blocksUnit && i.unitId && (
                <div className="flex items-center gap-3 px-3.5 py-3">
                  <span className="w-8 h-8 flex-none grid place-items-center rounded-full bg-muted text-muted-ink"><Icon name="Ban" size="sm" /></span>
                  <span className="flex-1 min-w-0 flex flex-col">
                    <span className="font-medium text-ink">Unit can still be booked</span>
                    <span className="text-meta text-muted-ink">Block it if guests cannot stay until this is fixed.</span>
                  </span>
                  <Button size="sm" variant="secondary" onClick={() => setBlockOpen(true)}>Block unit</Button>
                </div>
              )}
              {skus.some(s => s.trackStock && s.active && s.stockOnHand > 0) && (
                <div className={cx('flex items-center gap-3 px-3.5 py-3', !i.blocksUnit && i.unitId && '[border-top:1px_solid_var(--color-line-soft)]')}>
                  <span className="w-8 h-8 flex-none grid place-items-center rounded-full bg-muted text-muted-ink"><Icon name="PackageMinus" size="sm" /></span>
                  <span className="flex-1 min-w-0 flex flex-col">
                    <span className="font-medium text-ink">Parts from stock</span>
                    <span className="text-meta text-muted-ink">Record a spare used on this job.</span>
                  </span>
                  <Button size="sm" variant="secondary" onClick={() => setExchange(true)}>Draw a part</Button>
                </div>
              )}
            </section>
          )}
          {canDeletePassKey && <Button variant="secondary" icon={<Icon name="Trash2" size="sm" />} loading={busy === 'delete'} onClick={() => void deletePassKeyJob()}>Delete job</Button>}
          {/* Phones have no hover, so the reason a button is off is written out. The bar sticks to the bottom of a long sheet on phones. */}
          {isPassKey ? <section className="flex flex-col gap-2 pt-4 [border-top:1px_solid_var(--color-line-soft)] max-sm:order-last max-sm:sticky max-sm:bottom-0 max-sm:z-[2] max-sm:-mx-5 max-sm:-mb-5 max-sm:px-5! max-sm:pb-4! max-sm:rounded-none! max-sm:border-x-0! max-sm:border-b-0! max-sm:bg-card max-sm:shadow-[0_-6px_12px_-8px_rgba(0,0,0,0.25)]">
            <Button variant="primary" icon={<Icon name="KeyRound" size="sm" />} loading={busy === 'passKeyDone'} disabled={media.length === 0} disabledReason="Add a photo first."
              onClick={() => void passKeyDone()}>Pass key done</Button>
            {media.length === 0 && <span className="text-meta text-muted-ink">Add a photo first.</span>}
          </section> : !isReport && !arranging && (!started(i) || money) && <section className="flex flex-col gap-2 pt-4 [border-top:1px_solid_var(--color-line-soft)] max-sm:order-last max-sm:sticky max-sm:bottom-0 max-sm:z-[2] max-sm:-mx-5 max-sm:-mb-5 max-sm:px-5! max-sm:pb-4! max-sm:rounded-none! max-sm:border-x-0! max-sm:border-b-0! max-sm:bg-card max-sm:shadow-[0_-6px_12px_-8px_rgba(0,0,0,0.25)]">
            <div className="grid grid-flow-col auto-cols-fr gap-3">
              {/* One black button, the next step: Start repair until it is under way, then Mark done. */}
              {!started(i) && <Button variant="primary" icon={<Icon name="Play" size="sm" />} loading={busy === 'start'} disabled={awaitingOwner(i)} disabledReason="Waiting for the owner's approval."
                onClick={() => void act('start', () => api.post(`/maintenance/issues/${i.id}/start`, {}), 'Repair started.')}>Start repair</Button>}
              {money && <Button variant={started(i) ? 'primary' : 'outline'} icon={<Icon name="Check" size="sm" />} disabled={!!doneWhy} disabledReason={doneWhy ?? undefined}
                onClick={() => setCompleteOpen(true)}>Mark done</Button>}
            </div>
            {doneWhy && (money || awaitingOwner(i)) && <span className="text-meta text-muted-ink">{doneWhy}</span>}
          </section>}
        </>
      )}

      <PhoneHistory phone={<div className="rounded-card border border-solid border-line overflow-hidden bg-card"><RecordHistory entity="maintenance_issues" id={i.id} refreshKey={i} bare pageSize={10} /></div>}>
        <HistoryDisclosure entity="maintenance_issues" id={i.id} refreshKey={i} />
      </PhoneHistory>

      {windowOpen && <WindowModal issue={i} onClose={() => setWindowOpen(false)} onDone={(n) => { setWindowOpen(false); toast({ tone: n ? 'warning' : 'success', title: 'Repair window added.', body: n ? `It overlaps ${n} ${n === 1 ? 'reservation' : 'reservations'}. Make sure the guest agreed.` : 'No guest is in the unit then.' }); refresh(); }} />}
      {blockOpen && <BlockModal issue={i} onClose={() => setBlockOpen(false)} onDone={() => { setBlockOpen(false); toast({ tone: 'success', title: 'Unit blocked.', body: 'The nights are blocked on the calendar until the repair is done.' }); refresh(); }} />}
      {completeOpen && <CompleteModal issue={i} billing={billing} onClose={() => setCompleteOpen(false)} onDone={(costSen) => { setCompleteOpen(false); toast({ tone: 'success', title: 'Job done.', body: costSen > 0 ? 'The cost is on the unit as an expense.' : 'No cost recorded.' }); refresh(); }} />}
      {exchange && <ExchangeModal jobLabel={`${jobLabel(i)} · ${i.title}`} skus={skus.filter(s => s.active)} onClose={() => setExchange(false)}
        onExchange={(s, qty) => { setExchange(false); void act('exchange', () => api.post(`/maintenance/issues/${i.id}/exchange`, { skuId: s.id, qty }), 'Drawn from stock.', `${qty} x ${s.name}.`); }} />}
    </div>
  );
}

/** Arrange a contractor (stage 4 of the task flow, chew 10 Dec 2026), on a job waiting for one: anyone in the office
 *  names the contractor and the visit; management (maintenanceOutsource) also fills what we pay the contractor, the quote
 *  and who pays. Example: the contractor charges RM 500, the owner's quote is RM 600; the RM 600 goes on the unit's costs
 *  and the RM 100 between is the company's. One Assign saves it all, and the job leaves Waiting for office, assigned;
 *  the visit is a repair window on the job. */
function ArrangeContractor({ issue: i, techs, billing, mayPrice, onDone }: { issue: Issue; techs: Technician[]; billing: boolean; mayPrice: boolean; onDone: () => void }) {
  const toast = useToast();
  const [name, setName] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [price, setPrice] = useState<number | null>(i.contractorAmount);
  const [quote, setQuote] = useState<number | null>(i.quotedAmount);
  // The quote follows the contractor's price until it is typed: the owner may be charged more.
  const [ownQuote, setOwnQuote] = useState(i.quotedAmount != null);
  const [payer, setPayer] = useState<ChargeTo>(i.chargeTo);
  const [error, setError] = useState<{ name?: string; visit?: string; form?: string }>({});
  const [busy, setBusy] = useState(false);
  const more = price != null && quote != null && payer !== 'the_conts' ? quote - price : 0;

  async function assign() {
    const who = name.trim();
    const bad = {
      name: who ? undefined : 'Pick the contractor, or type a new one.',
      visit: (from || to) && !(from && to) ? 'Give the visit a start and an end, or leave both empty.' : from && to && to <= from ? 'The visit must end after it starts.' : undefined,
    };
    if (bad.name || bad.visit) { setError(bad); return; }
    setBusy(true); setError({});
    const body: Record<string, unknown> = { assigneeName: who, outsource: true };
    if (mayPrice) {
      if (billing && price !== i.contractorAmount) body.contractorAmount = price;
      if (quote !== i.quotedAmount) body.quotedAmount = quote;
      if (i.unitId && payer !== i.chargeTo) body.chargeTo = payer;
    }
    let state = '';
    try { ({ state } = await api.patch<{ state: string }>(`/maintenance/issues/${i.id}`, body)); }
    catch (e) {
      const fields = e instanceof ApiFailure ? e.fields ?? {} : {};
      setError({ name: fields.assigneeName, form: fields.assigneeName ? undefined : errorMessage(e, 'Not saved. Try again.') });
      setBusy(false);
      return;
    }
    const next = state === 'waiting' ? "The quote waits for the owner's approval." : 'It is under Open now.';
    let toastBody = next, tone: 'success' | 'warning' = 'success';
    // Assigned first, so a visit that fails is named, not a reason to undo the assignment.
    if (from && to) {
      try {
        const w = await api.post<{ overlaps: unknown[] }>(`/maintenance/issues/${i.id}/windows`, { startsAt: from, endsAt: to });
        if (w.overlaps.length) { tone = 'warning'; toastBody = `The visit overlaps ${plural(w.overlaps.length, 'reservation')}. Make sure the guest agreed. ${next}`; }
      } catch (e) {
        tone = 'warning'; toastBody = `The visit was not saved (${errorMessage(e, 'try again')}). Add it under Repair windows.`;
      }
    }
    toast({ tone, title: `Assigned to ${who}.`, body: toastBody });
    setBusy(false);
    onDone();
  }

  return (
    <section className="flex flex-col gap-3 rounded-card border border-solid border-line p-3.5">
      <h3 className="m-0 text-copy font-semibold">Arrange a contractor</h3>
      <FormRow label="Contractor" error={error.name}>
        <div className="max-sm:[&>div>span:last-child>button]:min-h-11">
          <AssigneePicker contractors value={name} techs={techs} onChange={v => { setName(v); setError(x => ({ ...x, name: undefined, form: undefined })); }} />
        </div>
      </FormRow>
      <FormRow label="Visit (optional)" error={error.visit} hint="When the contractor comes, Malaysia time. It is kept under Repair windows.">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <DateTimeField aria-label="Visit from" className={INPUT} value={from}
            onChange={v => { setFrom(v); if (v && !to) setTo(windowEndFor(v)); setError(x => ({ ...x, visit: undefined })); }} />
          <DateTimeField aria-label="Visit to" className={INPUT} value={to} min={from || undefined}
            onChange={v => { setTo(v); setError(x => ({ ...x, visit: undefined })); }} />
        </div>
      </FormRow>
      {mayPrice ? (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {billing && <FormRow label="Contractor's price, RM" hint="What we pay the contractor.">
              <MoneyInput prefix className={INPUT} valueSen={price} onChangeSen={v => { setPrice(v); if (!ownQuote) setQuote(v); }} aria-label="Contractor's price in RM" />
            </FormRow>}
            <FormRow label="Quote, RM" hint="What goes on the unit's costs when it is done. It can be more than the contractor's price.">
              <MoneyInput prefix className={INPUT} valueSen={quote} onChangeSen={v => { setQuote(v); setOwnQuote(true); }} aria-label="Quote in RM" />
            </FormRow>
          </div>
          {more > 0 && <span className="text-meta text-muted-ink">{rm(more)} more than the contractor's price: the difference is the company's.</span>}
          {i.unitId
            ? <ChoiceChips<ChargeTo> label="Who pays" value={payer} onChange={setPayer}
                options={(['owner', 'the_conts', 'guest_deposit'] as ChargeTo[]).concat(i.chargeTo === 'warranty' ? ['warranty'] : []).map(p => ({ value: p, label: PAYER[p] }))} />
            : <FormRow label="Who pays"><span className="h-10 flex items-center">{PAYER.the_conts}</span></FormRow>}
        </>
      ) : <span className="text-meta text-muted-ink">Management fills in the contractor's price, the quote and who pays.</span>}
      {error.form && <span className="text-meta text-danger" role="alert">{error.form}</span>}
      <Button variant="primary" className="self-start max-sm:self-stretch max-sm:min-h-11" icon={<Icon name="UserCheck" size="sm" />} loading={busy} onClick={() => void assign()}>Assign</Button>
    </section>
  );
}

/** A yes/no money step with its day: "Collected from the owner: not yet [Mark collected]" / "Paid 12 Oct 2026 [Undo]". */
function DateMark({ label, amount, at, busy, markLabel, note, onSet }: {
  label: string; amount: number | null; at: string | null; busy: boolean; markLabel: string; note?: string; onSet: (day: string | null) => void;
}) {
  const [day, setDay] = useState(mytDay(0));
  return (
    // One compact line: label + amount, then a status chip. The date picker only appears once there is an amount to mark.
    <div className="flex items-center flex-wrap gap-2 py-2 [&+&]:[border-top:1px_solid_var(--color-line-soft)]">
      <span className="flex-1 min-w-[160px] flex flex-col leading-tight">
        <span className="text-meta font-medium truncate">{label}</span>
        <span className="text-meta text-muted-ink tabular-nums">{amount != null ? rm(amount) : note ?? '—'}</span>
      </span>
      {at
        ? <><span className="text-meta font-medium text-success whitespace-nowrap">{date(at)}</span><Button size="sm" variant="tertiary" loading={busy} onClick={() => onSet(null)}>Undo</Button></>
        : amount == null
          ? <span className="text-meta text-muted-ink whitespace-nowrap">Not yet</span>
          : <span className="flex gap-1.5 items-center flex-none">
              <DateField aria-label={`${markLabel}: day`} className={cx(INPUT, 'h-8 w-[128px] text-meta')} value={day} max={mytDay(0)} onChange={v => v && setDay(v)} />
              <Button size="sm" variant="secondary" loading={busy} onClick={() => onSet(day)}>{markLabel}</Button>
            </span>}
    </div>
  );
}

/* ---------- dialogs ---------- */

function footer(onClose: () => void, busy: boolean, label: string, onSave: () => void) {
  return <><Button size="sm" variant="secondary" onClick={onClose} disabled={busy}>Cancel</Button><Button size="sm" variant="primary" loading={busy} onClick={onSave}>{label}</Button></>;
}
const errText = (e: unknown) => errorMessage(e, 'Not saved. Try again.');

function WindowModal({ issue, onClose, onDone }: { issue: Issue; onClose: () => void; onDone: (overlaps: number) => void }) {
  const day = mytDay(0);
  const [start, setStart] = useState(`${day}T11:30`);
  const [end, setEnd] = useState(`${day}T14:30`);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function save() {
    if (!start || !end) { setError('Pick when the window starts and ends.'); return; }
    if (end <= start) { setError('The end must be after the start.'); return; }
    setBusy(true); setError(null);
    try { const r = await api.post<{ overlaps: unknown[] }>(`/maintenance/issues/${issue.id}/windows`, { startsAt: start, endsAt: end, note: note.trim() || undefined }); onDone(r.overlaps.length); }
    catch (e) { setError(errText(e)); setBusy(false); }
  }
  return (
    <OpsModal title="Add repair window" eyebrow={jobLabel(issue)} size="sm" sub="When the technician may enter. Malaysia time." onClose={onClose} busy={busy} footer={footer(onClose, busy, 'Add window', () => void save())}>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <FormRow label="From" error={error}><DateTimeField aria-label="From" className={INPUT} value={start} onChange={setStart} required /></FormRow>
        <FormRow label="To"><DateTimeField aria-label="To" className={INPUT} value={end} min={start || undefined} onChange={setEnd} required /></FormRow>
      </div>
      <FormRow label="Note (optional)" hint="e.g. Between guests, or: guest agreed, will be out 14:00 to 16:00"><input className={INPUT} value={note} onChange={e => setNote(e.target.value)} maxLength={300} /></FormRow>
    </OpsModal>
  );
}

function BlockModal({ issue, onClose, onDone }: { issue: Issue; onClose: () => void; onDone: () => void }) {
  const [from, setFrom] = useState(mytDay(0));
  const [to, setTo] = useState(mytDay(1));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function save() {
    setBusy(true); setError(null);
    try { await api.post('/blocks', { unitId: issue.unitId, from, to, reason: `Maintenance: ${issue.title}`.slice(0, 200), issueId: issue.id }); onDone(); }
    catch (e) { setError(e instanceof ApiFailure && e.status === 409 ? 'A reservation already holds some of those nights. Pick dates when the unit is free.' : errText(e)); setBusy(false); }
  }
  return (
    <OpsModal title="Block unit until fixed" eyebrow={jobLabel(issue)} size="sm" sub="The unit is blocked for these nights, and shows as under maintenance." onClose={onClose} busy={busy} footer={footer(onClose, busy, 'Block unit', () => void save())}>
      <div className="grid grid-cols-2 gap-3">
        <FormRow label="First night" error={error}><DateField aria-label="First night" className={INPUT} value={from} onChange={v => v && setFrom(v)} /></FormRow>
        <FormRow label="Available again"><DateField aria-label="Available again" className={INPUT} value={to} min={from || undefined} onChange={v => v && setTo(v)} /></FormRow>
      </div>
    </OpsModal>
  );
}

function CompleteModal({ issue, billing, onClose, onDone }: { issue: Issue; billing: boolean; onClose: () => void; onDone: (costSen: number) => void }) {
  const [amountSen, setAmountSen] = useState<number | null>(issue.quotedAmount);
  const [payer, setPayer] = useState<ChargeTo>(issue.chargeTo);
  const [billingDate, setBillingDate] = useState(issue.billingDate ?? mytDay(0));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function save() {
    // Every job closes with its amount (staff comment sheet, 16 Oct 2026): RM 0 has to be typed, never assumed.
    if (amountSen == null || amountSen < 0) { setError('Enter the final cost. Type 0 if the job cost nothing.'); return; }
    const sen = amountSen;
    setBusy(true); setError(null);
    try { await api.post(`/maintenance/issues/${issue.id}/complete`, { finalAmount: sen, chargeTo: payer, ...(billing && billingDate ? { billingDate } : {}) }); onDone(sen); }
    catch (e) { setError(errText(e)); setBusy(false); }
  }
  return (
    <OpsModal title="Mark job done" eyebrow={jobLabel(issue)} size="md" sub={issue.title} onClose={onClose} busy={busy} footer={footer(onClose, busy, 'Mark done', () => void save())}>
      <FormRow label="Final cost, RM (required)" error={error} hint="Recorded as a maintenance expense on the unit. RM 0 records nothing.">
        <MoneyInput className={INPUT} valueSen={amountSen} onChangeSen={setAmountSen} aria-label="Final cost in RM" />
      </FormRow>
      {billing && <FormRow label="Billing date" hint={billingDate ? `The cost goes on the unit's costs for ${monthLabel(billingDate)}.` : undefined}>
        <DateField aria-label="Billing date" className={INPUT} value={billingDate} onChange={setBillingDate} />
      </FormRow>}
      <ChoiceChips<ChargeTo> label="Who pays" value={payer} onChange={setPayer}
        options={((issue.unitId ? ['owner', 'the_conts', 'guest_deposit', 'warranty'] : ['the_conts']) as ChargeTo[]).map(p => ({ value: p, label: PAYER[p] }))} />
      {issue.blocksUnit && <span className="text-meta text-muted-ink">The unit goes back to ready, and the nights blocked for this repair become available again.</span>}
    </OpsModal>
  );
}

/** A job from Maintenance > Job list (stage 6 of the task flow): what the technician is paid for. The office names it for a
 *  job that has none, most of all one finished before the job list had kinds (chew, 10 Dec 2026: the office picks), or corrects
 *  it. The same kinds as the phone; the job keeps its title. A contractor's job keeps the one it was added as. */
function JobKindPick({ i, busy, save }: { i: Issue; busy: boolean; save: (taskTypeId: string) => void }) {
  const list = useApi<{ ready: boolean; types: { id: string; code: string | null; category: TaskCategory; name: string; active: boolean; directOutsource: boolean }[] }>(
    i.assigneeKind === 'contractor' ? null : '/maintenance/task-types');
  if (i.assigneeKind === 'contractor') {
    return i.taskTypeName ? <span className="text-copy text-muted-ink">From the job list: <b className="text-ink">{i.taskTypeName}</b></span> : null;
  }
  const options: SelectOption[] = (list.data?.types ?? [])
    .filter(k => k.active && k.code !== PASS_KEY_CODE && !k.directOutsource)
    .map(k => ({ value: k.id, label: k.name, group: TASK_CATEGORY_LABEL[k.category] }));
  // A kind no longer offered (retired, or one only a contractor does) still shows as the job's own.
  if (i.taskTypeId && i.taskTypeName && !options.some(o => o.value === i.taskTypeId)) options.push({ value: i.taskTypeId, label: i.taskTypeName, disabled: true });
  const missing = !i.taskTypeId && !!i.endedAt;
  // Not a FormRow: its <label> would open the list from a click on the hint.
  return (
    <div className="flex flex-col gap-1.5 min-w-0">
      <SearchSelect label="From the job list" showLabel size="md" value={i.taskTypeId ?? ''} options={options} placeholder="Search the job list"
        onChange={v => { if (v && v !== i.taskTypeId && !busy) save(v); }} />
      {missing
        ? <span className="text-meta text-warning">Finished with no job picked, so the technician is not paid for it yet. Pick what it was.</span>
        : <span className="text-meta text-muted-ink">What the technician is paid for, at the pay on the job list on the day they finish it.</span>}
    </div>
  );
}

/** The job's plan, saved as it is picked: its type, how serious it is (management's approval rules can look at it), the
 *  due date Normal jobs are worked in, and the parts it waits for. */
function JobPlan({ i, busy, act }: { i: Issue; busy: string | null; act: (key: string, fn: () => Promise<unknown>, ok: string, body?: string) => Promise<boolean> }) {
  const patch = (key: string, body: Record<string, unknown>, ok: string, note?: string) => void act(key, () => api.patch(`/maintenance/issues/${i.id}`, body), ok, note);
  const isPassKey = typeOf(i) === 'pass_key';
  const isBookingPassKey = isPassKey && i.source === 'booking';
  return (
    <section className="flex flex-col gap-2.5 rounded-card border border-solid border-line p-3.5">
      <h3 className="m-0 text-meta font-bold uppercase tracking-[0.12em] text-ink-2">Job</h3>
      {!isPassKey && i.taskTypeId !== undefined && <JobKindPick i={i} busy={busy === 'kind'}
        save={taskTypeId => void act('kind', () => api.put(`/maintenance/issues/${i.id}/kind`, { taskTypeId }), 'Job saved.',
          i.endedAt ? 'The technician is paid for it in the month they finished it.' : undefined)} />}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <ChoiceChips<JobType> label="Type" value={typeOf(i)} disabled={busy === 'type' || isBookingPassKey}
          options={(Object.keys(JOB_TYPE) as JobType[]).filter(t => !(i.taskTypeId && t === 'pass_key')).map(t => ({ value: t, label: JOB_TYPE[t] }))}
          onChange={v => { if (v !== typeOf(i)) patch('type', { jobType: v }, 'Job type saved.'); }} />
        {isPassKey && (
          <ChoiceChips<'normal' | 'urgent'> label="Urgency" help={PASS_KEY_URGENCY_HINT} value={i.urgentByHand ? 'urgent' : 'normal'} disabled={busy === 'urgency'}
            options={[{ value: 'normal', label: 'Normal' }, { value: 'urgent', label: 'Urgent' }]}
            onChange={v => { if ((v === 'urgent') !== !!i.urgentByHand) patch('urgency', { urgentByHand: v === 'urgent' }, 'Urgency saved.'); }} />
        )}
        {!isPassKey && (
          <ChoiceChips<'minor' | 'major'> label="Severity" value={(i.severity ?? 'minor') as 'minor' | 'major'} disabled={busy === 'severity'}
            options={[{ value: 'minor', label: 'Minor' }, { value: 'major', label: 'Major' }]}
            onChange={v => { if (v !== (i.severity ?? 'minor')) patch('severity', { severity: v }, 'Severity saved.'); }} />
        )}
        <FormRow label={isPassKey ? 'Check-in day' : 'Due'} hint={typeOf(i) === 'normal' ? 'Normal jobs are worked one by one in this order.' : undefined}>
          <DateField aria-label={isPassKey ? 'Check-in day' : 'Due date'} className={INPUT} value={i.dueOn ?? ''} onChange={v => patch('due', { dueOn: v || null }, v ? 'Due date saved.' : 'Due date cleared.')} />
        </FormRow>
        <FormRow label="Owner approval">
          <span className="h-10 flex items-center"><StatusBadge tone={APPROVAL[i.approvalStatus ?? 'not_needed'].tone}>{APPROVAL[i.approvalStatus ?? 'not_needed'].label}</StatusBadge></span>
        </FormRow>
      </div>
      {(!isPassKey || i.approvalStatus === 'needed') && <div className="flex flex-col gap-1.5 pt-2 [border-top:1px_solid_var(--color-line-soft)]">
        {!isPassKey && <label className="flex items-center gap-2 cursor-pointer">
          <input type="checkbox" className="w-4 h-4 accent-black" checked={!!i.needsParts} disabled={busy === 'parts'}
            onChange={e => patch('parts', { needsParts: e.target.checked }, e.target.checked ? 'Marked as waiting for parts.' : 'No parts needed.')} />
          Needs parts or stock
        </label>}
        {!isPassKey && i.needsParts && (
          <label className="flex items-center gap-2 cursor-pointer pl-6">
            <input type="checkbox" className="w-4 h-4 accent-black" checked={!!i.partsArrivedAt} disabled={busy === 'arrived'}
              onChange={e => patch('arrived', { partsArrived: e.target.checked }, e.target.checked ? 'Parts arrived.' : 'Parts not arrived.',
                e.target.checked && i.approvalStatus === 'approved' ? 'The technicians can see the job now.' : undefined)} />
            Parts arrived{i.partsArrivedAt ? <span className="text-muted-ink"> · {stamp(i.partsArrivedAt)}</span> : null}
          </label>
        )}
        {i.approvalStatus === 'needed' && <span className="text-meta text-muted-ink">The technicians do not see this job until the owner approves{i.needsParts ? ' and the parts arrive' : ''}.</span>}
      </div>}
    </section>
  );
}

type RuleMode = 'never' | 'always' | 'major' | 'over';
const RULE_LABEL: Record<RuleMode, string> = { never: 'Not needed', always: 'Always', major: 'Major jobs only', over: 'When the quote is over' };

/** Maintenance > Approval rules: for each kind of problem, when the owner must approve before work starts. Management sets
 *  them; a job they hold stays away from the technicians until the owner approves (and its parts arrive). */
function ApprovalRulesPanel() {
  const toast = useToast();
  const { data, error, reload } = useApi<{ rules: Record<string, { mode: RuleMode; amount?: number }>; mayEdit: boolean }>('/maintenance/approval-rules');
  const [draft, setDraft] = useState<Record<string, { mode: RuleMode; amount?: number }> | null>(null);
  const [busy, setBusy] = useState(false);
  // Filled once (and again after a save), not on every answer, so a late answer never wipes a rule being changed.
  const reseed = useSeedOnce(data, 'rules', d => setDraft(d.rules));
  const changed = !!data && !!draft && JSON.stringify(draft) !== JSON.stringify(data.rules);
  async function save() {
    if (!draft) return;
    setBusy(true);
    try { await api.put('/maintenance/approval-rules', { rules: draft }); toast({ tone: 'success', title: 'Approval rules saved.', body: 'They apply to jobs added or changed from now on.' }); reseed(); reload(); }
    catch (e) { toast({ tone: 'critical', title: 'Not saved.', body: errorMessage(e, 'Try again in a moment.') }); }
    finally { setBusy(false); }
  }
  return (
    <section className="bg-card rounded-card border border-solid border-line-soft shadow-[var(--shadow-card)] p-4 sm:p-5 flex flex-col gap-3 max-w-[760px]">
      <div className="flex flex-col gap-1">
        <span className="ds-eyebrow">Approval rules</span>
        <h2 className="m-0 text-heading font-semibold">When the owner must approve</h2>
        <p className="m-0 text-meta text-muted-ink">A job that needs approval is kept from the technicians until the owner approves it, and until its parts arrive when it needs parts. Jobs that do not need it go straight to the technician. Only jobs the owner pays for are held.</p>
      </div>
      {error && <StaleBanner message={error} onRetry={reload} />}
      {!draft ? <Skeleton height={200} /> : (
        <div className="flex flex-col">
          {Object.entries(CATEGORY).map(([cat, label]) => {
            const r = draft[cat] ?? { mode: 'never' as RuleMode };
            return (
              <div key={cat} className="grid grid-cols-1 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)_minmax(0,1fr)] gap-2 items-center py-2 [border-top:1px_solid_var(--color-line-soft)]">
                <b>{label}</b>
                <select className={INPUT} value={r.mode} disabled={!data?.mayEdit} aria-label={`${label} approval rule`}
                  onChange={e => setDraft(d => ({ ...d!, [cat]: e.target.value === 'over' ? { mode: 'over', amount: r.amount ?? 50000 } : { mode: e.target.value as RuleMode } }))}>
                  {(Object.keys(RULE_LABEL) as RuleMode[]).map(m => <option key={m} value={m}>{RULE_LABEL[m]}</option>)}
                </select>
                {r.mode === 'over'
                  ? <MoneyInput prefix className={INPUT} valueSen={r.amount ?? null} disabled={!data?.mayEdit} onChangeSen={v => setDraft(d => ({ ...d!, [cat]: { mode: 'over', amount: v ?? 0 } }))} aria-label={`${label} amount`} />
                  : <span className="text-meta text-muted-ink max-sm:hidden">{r.mode === 'major' ? 'Set Major on the job.' : ''}</span>}
              </div>
            );
          })}
        </div>
      )}
      {data?.mayEdit ? (
        <div className="flex justify-end gap-2">
          {changed && <Button size="sm" variant="secondary" disabled={busy} onClick={() => setDraft(data.rules)}>Discard</Button>}
          <Button size="sm" variant="primary" loading={busy} disabled={!changed} disabledReason="Change a rule first." onClick={() => void save()}>Save rules</Button>
        </div>
      ) : <span className="text-meta text-muted-ink">Only management changes these rules.</span>}
    </section>
  );
}

/** Item catalog: the maintenance part of Service prices (0127); before that update, the old catalog. */
function MaintenanceItems({ fallback, onChanged }: { fallback: ReactNode; onChanged: () => void }) {
  const service = useApi<{ ready: boolean; mayPrice?: boolean }>('/operations/service-prices?domain=maintenance');
  const [isScheduling, setIsScheduling] = useState(false);
  const [priceListVersion, setPriceListVersion] = useState(0);
  if (!service.data) return <Skeleton height={240} />;
  if (!service.data.ready) return <>{fallback}</>;
  return <>
    <ServicePrices key={priceListVersion} domain="maintenance" onChanged={onChanged}
      above={<div className="flex flex-wrap items-center justify-between gap-3">
        <p className="m-0 flex-1 min-w-[220px] text-meta text-muted-ink">Picking an item on a job fills its owner price (the quote) and its internal cost; both stay editable on the job. The whole list, cleaning too, is under Settings, Service prices.</p>
        {service.data.mayPrice && <Button size="sm" variant="secondary" className="max-md:w-full" onClick={() => setIsScheduling(true)}>Schedule price change</Button>}
      </div>} />
    {isScheduling && <PriceChangePanel kind="maintenance" onClose={() => setIsScheduling(false)} onSaved={() => { setIsScheduling(false); setPriceListVersion(version => version + 1); onChanged(); }} />}
  </>;
}
