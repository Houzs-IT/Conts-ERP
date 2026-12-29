import { maySee, mayRun, mayWork } from '../lib/areaAccess';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useStepParams } from '../lib/useStepParams';
import PageHeader from '../components/PageHeader';
import { Button } from '../components/Button';
import { DateField, MoneyInput, TimeField } from '../components/inputs';
import Icon from '../components/Icon';
import type { SelectOption } from '../components/Select';
import { StaleBanner } from '../components/DataState';
import { EmptyState, Skeleton } from '../components/States';
import { AttachmentLabel, PhotosPdfButton } from '../components/Attachments';
import { DataTable, type Column } from '../components/DataTable';
import { BulkAssignCleaner } from '../components/BulkAssignCleaner';
import { CleanerChecklist, CleanerChips, cleanerHint } from '../components/CleanerPicks';
import { Floating } from '../components/DataTableParts';
import { ListToolbar, defaultDatePresets, rangeDate, PhoneCard, type ToolbarFilter } from '../components/ListToolbar';
import { LateCheckoutBlock } from '../components/booking/BookingDrawer';
import { sizeLine } from '../lib/unitSize';
import SplitPane from '../components/SplitPane';
import { useToast } from '../components/Toast';
import { useApi } from '../lib/useApi';
import { shownFor, type JustGiven } from '../lib/justGiven';
import { refreshNavCounts } from '../lib/navBadges';
import { api, errorMessage } from '../lib/api';
import { useCleaners, type Cleaner } from '../lib/useCleaners';
import { useUnitRoster } from '../lib/useUnitRoster';
import { UnitPicker } from '../components/UnitPicker';
import { useMedia, useNow } from '../lib/useMedia';
import { useSession } from '../lib/session';
import { runEach, skippedNote } from '../lib/bulk';
import { fetchAllPages } from '../lib/export';
import { cx } from '../lib/design-tokens';
import { rm, plural, count, buildingName } from '../lib/format';
import type { Tone } from '../lib/types';
import { PhoneHistory, RecordHistory } from '../components/RecordHistory';
import { PricesView, PayView } from './CleaningSetup';
import { OutsideBillingView } from './cleaning/OutsideBilling';
import { JobMoneyPanel, JobProfitView } from '../components/ops/JobMoney';
import {
  KIND_LABEL, TimeLeft, Segmented, OpsModal, FormRow, INPUT, TEXTAREA, CloseButton, ReportDamageModal, dayLabel, hm, stamp, minutesLabel, mytDay, type CleanStatus, type MediaItem,
} from '../components/ops/OpsUi';
import { statusOf } from '../lib/status';
import { cleanRowTone, type CleanRowTone } from '../lib/cleanRowTone';
import { StatusBadge } from '../components/StatusBadge';
import { ChoiceChips } from '../components/ChoiceChips';
import { CLEAN_PAYERS, CLEAN_PAYER_LABEL, OWNER_STAY, isCleanPayer, payerEffect, payerLabel, payerLock, type CleanPayer } from '../lib/cleanPayer';
import { KeyFacts } from '../components/KeyFacts';
import { PhoneJobCard, PhoneJobList, PhoneStayTime } from '../components/ops/PhoneJobCard';
import { CleanProof, stageCounts, stageOf } from '../components/ops/CleanProof';
import { sortForCleaner, sortBuildings, type CleanOrderInput } from '../lib/cleanOrder';
import { isCleanOverdue } from '../lib/cleanOverdue';

/* ---------- what the board endpoint answers (functions/api/housekeeping/board.ts) ---------- */

interface Guest { reservationId: string; guestName: string; channel: string }
interface TaskCleaner { cleanerId: string | null; userId: string | null; name: string; outsourced: boolean }
/** The unit's size and layout type (functions/_lib/unitLayout.ts). */
interface UnitSize { bedrooms: number | null; bathrooms: number | null; size: string | null; layout: string | null }
interface Row {
  id: string; kind: string; state: string; status: Exclude<CleanStatus, 'unplanned'>; title: string; instructions: string | null;
  day: string; carriedOver: boolean; unitId: string; unitNumber: string; readiness: string; buildingId: string; propertyName: string;
  assigneeId: string | null; cleanerId: string | null; assigneeName: string | null; cleaners: TaskCleaner[]; unit: UnitSize;
  /** checkOutTime is the late checkout's once one is requested (lateCheckOutUnpaid: not paid yet). */
  previous: (Guest & { state: string; checkOutTime: string; lateCheckOut: boolean; lateCheckOutUnpaid?: boolean }) | null;
  next: (Guest & { guests: number; checkInTime: string; earlyCheckIn: boolean; checkInAt: string }) | null;
  /** Nobody arrives on the job's day: the unit's next arrival on a later day, if any. */
  nextLater?: LaterArrival | null;
  guestOut: boolean; guestLeftAt: string | null; guestLeftAuto?: boolean; startedAt: string | null; completedAt: string | null;
  photoCount: number; videoCount: number; checklist: { done: number; total: number };
  /** What the clean is charged and what the cleaner is paid, in sen; null = price not set. */
  amount?: number | null; cleanerPay?: number | null; priceSource?: 'job' | 'unit' | 'table' | null;
  external?: { address: string; clientName: string | null; clientPhone: string | null } | null;
}
interface LaterArrival { day: string; checkInTime: string }
interface Departure {
  reservationId: string; state: string; channel: string; guestName: string; checkOutTime: string; lateCheckOut: boolean; lateCheckOutUnpaid?: boolean;
  unitId: string; unitNumber: string; buildingId: string; propertyName: string; unit?: UnitSize;
  next: { reservationId?: string; guestName: string; checkInTime: string; checkInAt: string; earlyCheckIn: boolean } | null;
  nextLater?: LaterArrival | null;
}
export interface RepairOnDay {
  id: string; issueId: string; startsAt: string; endsAt: string; note: string | null; title: string; state: string; urgency: string; category: string;
  assigneeName: string | null; unitId: string; unitNumber: string; buildingId: string; propertyName: string; overlaps: { guestName: string }[];
}
interface Board { date: string; today: string; rows: Row[]; departures: Departure[]; repairs: RepairOnDay[]; defaults: { checkIn: string; checkOut: string }; external?: Row[]; externalEnabled?: boolean }

interface Detail {
  id: string; kind: string; state: string; unitId: string; unitNumber: string; propertyName: string; instructions: string | null;
  startedAt: string | null; completedAt: string | null; guestLeftAt: string | null;
  completedBy: string | null; createdAt: string | null; reservationId: string | null;
  media: MediaItem[];
  access: { id: string; kind: string; label: string; instruction: string; masked: string; hasCode: boolean }[]; mayReveal: boolean; parking?: string | null;
  cost: { amount: number; source: 'unit' | 'history' | 'default' | 'job' | 'table'; charged: boolean; cleanerPay?: number | null; priceSet?: boolean;
    /** What the clean is charged and paid as each type the office picks between: a change of type re-prices it. */
    asKind?: Record<string, { amount: number; cleanerPay: number | null }> | null;
    /** Who pays (migration 0455): the charge's payer once charged, else the job's choice, or the company's record after the
     *  owner's own stay (ownStay); null for an external job. */
    payer?: { chargeTo: string; chargeId: string | null; ready: boolean; ownStay?: boolean; mayChange: boolean; fixed: string | null } | null } | null;
  external?: { address: string; clientName: string | null; clientPhone: string | null } | null;
  damage: { id: string; title: string; state: string; reportedAt: string }[];
  day?: string | null;
  cleaners?: TaskCleaner[]; unit?: UnitSize;
}

type Tab = 'board' | 'history' | 'prices' | 'pay' | 'profit' | 'billing';
type DayPick = 'today' | 'tomorrow' | 'pick';
const BOARD_PHASES = ['all', 'todo', 'doing', 'done'] as const;
type BoardPhase = (typeof BOARD_PHASES)[number];
const BOARD_PARAMS = ['day', 'phase', 'who', 'building', 'job'];

const KIND_NAME: Record<string, string> = { turnover: 'Basic clean', deep_clean: 'Deep clean', light_clean: 'Light clean' };
/** A job still titled by its type follows the type; a title someone typed stays. */
const cleanTitle = (kind: string, title: string) => (Object.values(KIND_NAME).includes(title) ? KIND_NAME[kind] ?? title : title);

/* Basic (BC) is the default and Deep (DC) the other choice (26 Oct 2026); Light only shows on an old Light job. */
const COST_SOURCE: Record<string, string> = { unit: "the unit's own price", history: 'last charged on this unit', default: 'standard rate', job: 'set on this job', table: 'price table' };

const TAB_AREA: Partial<Record<Tab, string>> = { prices: 'cleaningPay', pay: 'cleaningPay', billing: 'cleaningBilling', profit: 'finance' };
const isTabOpen = (user: Parameters<typeof maySee>[0], tab: Tab): boolean => {
  const area = TAB_AREA[tab];
  return !area || maySee(user, area);
};

export default function CleaningPage() {
  const [params, setParams] = useStepParams();
  const { user } = useSession();
  const asked = params.get('tab');
  const isKnownTab = asked === 'history' || asked === 'prices' || asked === 'pay' || asked === 'profit' || asked === 'billing';
  const tab: Tab = isKnownTab && isTabOpen(user, asked) ? asked : 'board';
  const setTab = (t: Tab) => setParams(p => {
    const n = new URLSearchParams(p);
    if (t !== 'board') n.set('tab', t); else n.delete('tab');
    if (t !== 'history') HISTORY_PARAMS.forEach(k => n.delete(k));
    if (t !== 'board') BOARD_PARAMS.forEach(key => n.delete(key));
    return n;
  });

  if (tab === 'prices') return <PricesView tabs={<TabSwitch tab={tab} onTab={setTab} />} />;
  if (tab === 'pay') return <PayView tabs={<TabSwitch tab={tab} onTab={setTab} />} />;
  if (tab === 'billing') return <OutsideBillingView tabs={<TabSwitch tab={tab} onTab={setTab} />} />;
  if (tab === 'profit') return (
    <div className="flex flex-col gap-4 flex-1 min-h-0 overflow-y-auto">
      <PageHeader title="Cleaning" sub="Profit by job: what each clean billed against what it cost" actions={<TabSwitch tab={tab} onTab={setTab} />} />
      <JobProfitView kind="cleaning" />
    </div>
  );
  return tab === 'history' ? <HistoryView onTab={setTab} /> : <BoardView onTab={setTab} />;
}

function TabSwitch({ tab, onTab, className }: { tab: Tab; onTab: (t: Tab) => void; className?: string }) {
  const { user } = useSession();
  const options: { value: Tab; label: string }[] = [{ value: 'board', label: 'Board' }, { value: 'history', label: 'History' }, { value: 'prices', label: 'Prices' }, { value: 'pay', label: 'Pay' },
    { value: 'billing', label: 'Outside billing' }, { value: 'profit', label: 'Profit' }];
  return <Segmented label="View" value={tab} onChange={onTab} className={className} options={options.filter(option => isTabOpen(user, option.value))} />;
}

/* ============================== board ============================== */

function BoardView({ onTab }: { onTab: (t: Tab) => void }) {
  const navigate = useNavigate();
  const toast = useToast();
  const now = useNow(30000);
  const [params, setParams] = useStepParams();
  const setBoardParam = (key: string, value: string | null, options?: { replace: boolean }): void => setParams(current => {
    if (value) current.set(key, value); else current.delete(key);
    return current;
  }, options);
  const askedDay = params.get('day') ?? '';
  const isAskedDate = /^\d{4}-\d{2}-\d{2}$/.test(askedDay);
  const pick: DayPick = isAskedDate ? 'pick' : askedDay === 'tomorrow' ? 'tomorrow' : 'today';
  const [lastPickedDay, setLastPickedDay] = useState(() => mytDay(2));
  const picked = isAskedDate ? askedDay : lastPickedDay;
  const setPick = (nextPick: DayPick): void => setBoardParam('day', nextPick === 'today' ? null : nextPick === 'tomorrow' ? 'tomorrow' : picked);
  const date = pick === 'today' ? mytDay(0) : pick === 'tomorrow' ? mytDay(1) : picked;
  const cleaner = params.get('who') ?? '';
  const setCleaner = (cleanerId: string): void => setBoardParam('who', cleanerId);
  const building = params.get('building') ?? '';
  const setBuilding = (buildingId: string): void => setBoardParam('building', buildingId);
  // Status switch: All (the default, ready units on top), To do (not started, incl. checkouts with no job), In progress, Done.
  const phase: BoardPhase = BOARD_PHASES.find(key => key === params.get('phase')) ?? 'all';
  const setPhase = (nextPhase: BoardPhase): void => setBoardParam('phase', nextPhase === 'all' ? null : nextPhase);
  const selected = params.get('job');
  const setSelected = (jobId: string | null, options?: { replace: boolean }): void => setBoardParam('job', jobId, options);
  const [creating, setCreating] = useState(false);
  const [assignFor, setAssignFor] = useState<{ buildingId: string; name: string } | null>(null);
  // Overdue jobs span several days, so a building there is assigned by its jobs, not by one day (assign-building).
  const [assignJobs, setAssignJobs] = useState<{ ids: string[]; clear?: () => void } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const { user } = useSession();
  // Closing overdue jobs in bulk is management's (functions/api/housekeeping/overdue.ts); cleaners never see it.
  const mayBulk = mayRun(user, 'cleaning');
  const [overdueOpen, setOverdueOpen] = useState(() => { try { return localStorage.getItem('cleaning.overdueOpen') === '1'; } catch { return false; } });
  const toggleOverdue = () => setOverdueOpen(v => { try { localStorage.setItem('cleaning.overdueOpen', v ? '0' : '1'); } catch { /* private window */ } return !v; });
  const [picks, setPicks] = useState<Set<string>>(new Set());
  const [bulk, setBulk] = useState<'done' | 'delete' | null>(null);

  const { data, loading, error, reload: reloadData, poll } = useApi<Board>(`/housekeeping/board?date=${date}`);
  // The side menu's counts (open jobs, today's work) follow what was just done here.
  const reload = () => { reloadData(); void refreshNavCounts(); };
  // A cleaner finishing on the phone shows here without anyone pressing refresh.
  useEffect(() => {
    // poll, not reload: a slow board read is let finish rather than stacked under another.
    const tick = () => { if (document.visibilityState === 'visible') poll(); };
    const t = window.setInterval(tick, 30_000);
    document.addEventListener('visibilitychange', tick);
    return () => { window.clearInterval(t); document.removeEventListener('visibilitychange', tick); };
  }, [date]); // eslint-disable-line react-hooks/exhaustive-deps
  const { cleaners } = useCleaners(true);
  // External cleans (an address, not a unit) sit in their own group, after the buildings.
  const rows = useMemo(() => [...(data?.rows ?? []), ...(data?.external ?? [])], [data]);
  const departures = data?.departures ?? [];
  const repairs = data?.repairs ?? [];

  const buildingOptions: SelectOption[] = useMemo(() => {
    const m = new Map<string, string>();
    for (const r of rows) m.set(r.buildingId, buildingName(r.propertyName));
    for (const d of departures) m.set(d.buildingId, buildingName(d.propertyName));
    return [...m.entries()].sort((a, b) => a[1].localeCompare(b[1])).map(([value, label]) => ({ value, label }));
  }, [rows, departures]);
  const cleanerOptions: SelectOption[] = [{ value: 'none', label: 'Unassigned' }, ...cleaners.map(c => ({ value: c.id, label: c.name }))];

  const phaseOf = (r: Row) => (r.status === 'done' ? 'done' : r.status === 'cleaning' ? 'doing' : 'todo');
  // The Filters panel: each option with how many of the day's jobs it would show.
  const unassignedRow = (r: Row) => !r.cleanerId && !r.assigneeId && !r.assigneeName;
  const filterGroups: ToolbarFilter[] = [
    { key: 'cleaner', label: 'Cleaner', allLabel: 'All cleaners', value: cleaner, onChange: setCleaner,
      options: cleanerOptions.map(o => ({ value: o.value, label: o.label, count: rows.filter(r => (o.value === 'none' ? unassignedRow(r) : r.cleanerId === o.value || r.cleaners.some(c => c.cleanerId === o.value))).length })) },
    { key: 'building', label: 'Building', allLabel: 'All buildings', value: building, onChange: setBuilding,
      options: buildingOptions.map(o => ({ value: o.value, label: String(o.label), count: rows.filter(r => r.buildingId === o.value).length + departures.filter(d => d.buildingId === o.value).length })) },
  ];
  const filteredRows = rows.filter(r => (!building || r.buildingId === building)
    && (!cleaner || (cleaner === 'none' ? !r.cleanerId && !r.assigneeId && !r.assigneeName : r.cleanerId === cleaner || r.cleaners.some(c => c.cleanerId === cleaner))));
  const phaseCount = { todo: filteredRows.filter(r => phaseOf(r) === 'todo').length, doing: filteredRows.filter(r => phaseOf(r) === 'doing').length, done: filteredRows.filter(r => phaseOf(r) === 'done').length };
  const visible = filteredRows.filter(r => phase === 'all' || phaseOf(r) === phase);
  const visibleDepartures = phase !== 'todo' && phase !== 'all' ? [] : departures.filter(d => (!building || d.buildingId === building) && (!cleaner || cleaner === 'none'));

  // Overdue by the one rule (src/lib/cleanOverdue.ts, owner 2 Nov 2026): still not done at the next guest's check-in, or,
  // with no check-in, after midnight at the end of its day. Those sit in their own Overdue group above the day's work.
  const isOverdue = (r: Row) => isCleanOverdue({ day: r.day, checkIn: r.next?.checkInTime ?? null, done: r.status === 'done' }, now);
  const overdueRows = visible.filter(isOverdue);
  const oldestOverdue = overdueRows.reduce<string | null>((o, r) => (!o || r.day < o ? r.day : o), null);
  // One card per building, A to Z; each lists its cleans, then guests leaving with no clean yet. Recomputed from every board
  // answer (the 30-second refresh included), so a changed time or a guest marked out re-sorts at once.
  const toGroups = (rs: Row[], deps: Departure[], reps: RepairOnDay[], tag: string) => {
    const m = new Map<string, { id: string; key: string; name: string; rows: Row[]; departures: Departure[]; repairs: RepairOnDay[] }>();
    const get = (id: string, name: string) => m.get(id) ?? (m.set(id, { id, key: `${tag}${id}`, name, rows: [], departures: [], repairs: [] }), m.get(id)!);
    for (const r of rs) get(r.buildingId, buildingName(r.propertyName)).rows.push(r);
    for (const d of deps) get(d.buildingId, buildingName(d.propertyName)).departures.push(d);
    for (const w of reps) if (m.has(w.buildingId)) m.get(w.buildingId)!.repairs.push(w);
    // Inside each building, the cleaner's order (lib/cleanOrder): units ready to clean by next check-in, then guests still
    // in by checkout time, then done. The buildings themselves always A to Z (owner, 2 Nov 2026).
    const depOrder = (d: Departure) => departureOrder(d, date);
    for (const g of m.values()) {
      g.rows = sortForCleaner(g.rows, rowOrder);
      g.departures = sortForCleaner(g.departures, depOrder);
    }
    return sortBuildings([...m.values()], g => g.name, g => g.id === 'external');
  };
  const groups = useMemo(() => toGroups(visible.filter(r => !isOverdue(r)), visibleDepartures, repairs, ''), [visible, visibleDepartures, repairs, now, date]); // eslint-disable-line react-hooks/exhaustive-deps
  const overdueGroups = useMemo(() => toGroups(overdueRows, [], [], 'overdue-'), [visible, now]); // eslint-disable-line react-hooks/exhaustive-deps

  // The header speaks of the day; overdue jobs are counted on their own, so day + overdue = the All tab.
  const dayRows = rows.filter(r => !isOverdue(r));
  const total = dayRows.length, done = dayRows.filter(r => r.status === 'done').length;
  const overdueAll = rows.length - dayRows.length;
  const unassigned = dayRows.filter(r => r.status !== 'done' && !r.cleanerId && !r.assigneeId && !r.assigneeName).length;
  const ready = dayRows.filter(r => r.status === 'ready').length;
  // A pick only lives while its job is still open and on screen.
  const openVisibleIds = visible.filter(r => r.status !== 'done').map(r => r.id).join(',');
  useEffect(() => { setPicks(p => { const keep = new Set(openVisibleIds.split(',')); const n = new Set([...p].filter(id => keep.has(id))); return n.size === p.size ? p : n; }); }, [openVisibleIds]);
  const togglePicks = (ids: string[], on: boolean) => setPicks(p => { const n = new Set(p); ids.forEach(id => (on ? n.add(id) : n.delete(id))); return n; });
  const allPicked = overdueRows.length > 0 && overdueRows.every(r => picks.has(r.id));
  const pickedRows = visible.filter(r => picks.has(r.id));
  const canMarkPickedDone = pickedRows.length > 0 && pickedRows.every(isOverdue);
  const boardPicks: Picks | undefined = mayBulk ? { has: id => picks.has(id), toggle: togglePicks } : undefined;
  const sel = rows.find(r => r.id === selected) ?? null;
  useEffect(() => { if (selected && data && !rows.some(r => r.id === selected)) setSelected(null, { replace: true }); }, [data]); // eslint-disable-line react-hooks/exhaustive-deps

  // ?task=<id> (from a notification): open that clean on its own day.
  const linkedTask = params.get('task');
  useEffect(() => {
    if (!linkedTask) return;
    let live = true;
    const openLinkedTask = (day: string | null, jobId: string | null): void => {
      if (!live) return;
      setParams(current => {
        current.delete('task');
        if (day === mytDay(0)) current.delete('day'); else if (day) current.set('day', day === mytDay(1) ? 'tomorrow' : day);
        if (jobId) current.set('job', jobId);
        return current;
      }, { replace: true });
    };
    api.get<{ day: string | null }>(`/housekeeping/tasks/${encodeURIComponent(linkedTask)}`)
      .then(task => openLinkedTask(task.day, linkedTask), () => openLinkedTask(null, null));
    return () => { live = false; };
  }, [linkedTask]); // eslint-disable-line react-hooks/exhaustive-deps

  async function act(key: string, fn: () => Promise<unknown>, ok: { title: string; body?: string }) {
    setBusy(key);
    try { await fn(); toast({ tone: 'success', ...ok }); reload(); return true; }
    catch (e) { toast({ tone: 'critical', title: 'Not saved.', body: errorMessage(e, 'Try again in a moment.') }); return false; }
    finally { setBusy(null); }
  }
  const guestLeft = (body: { taskId?: string; reservationId?: string }, unit: string) =>
    act(`left-${body.taskId ?? body.reservationId}`, () => api.post('/housekeeping/guest-left', body), { title: `${unit}: guest out.`, body: 'Ready to clean.' });
  const plan = (d: Departure) =>
    act(`plan-${d.reservationId}`, () => api.post('/housekeeping/plan', { reservationIds: [d.reservationId] }), { title: `Cleaning job planned for ${d.unitNumber}.` });
  const planAll = () =>
    act('plan-all', () => api.post('/housekeeping/plan', { reservationIds: visibleDepartures.map(d => d.reservationId) }), { title: `${visibleDepartures.length} cleaning jobs planned.` });
  const undoLeft = (taskId: string, unit: string) =>
    act(`left-${taskId}`, () => api.post('/housekeeping/guest-left', { taskId, undo: true }), { title: `${unit}: guest no longer marked out.` });
  const assignOne = (taskId: string, unit: string, cleanerIds: string[], label: string) =>
    act(`assign-${taskId}`, () => api.post(`/housekeeping/tasks/${taskId}/assign`, { cleanerIds, force: true }), { title: cleanerIds.length ? `${unit}: given to ${label}.` : `${unit}: cleaners taken off.` });
  const setCheckIn = (reservationId: string, time: string, unit: string) =>
    act(`in-${reservationId}`, () => api.patch(`/reservations/${reservationId}/details`, { checkInTime: time }), { title: `${unit}: next check-in ${time}.` });

  const subtitle = data
    // vocab-ok: departures is the API field name; the words on screen say checkouts
    ? `${dayLabel(date)} · ${total} ${total === 1 ? 'cleaning job' : 'cleaning jobs'} · ${done} done · ${ready} ready to clean${unassigned ? ` · ${unassigned} unassigned` : ''}${departures.length ? ` · ${departures.length} checkouts with no cleaning job` : ''}${overdueAll ? ` · ${overdueAll} overdue` : ''}`
    : dayLabel(date);

  const list = (
    <>
      {error && <StaleBanner message={`Showing the last board we have. ${error}`} onRetry={reload} />}
      {loading && !data ? (
        <div className="flex flex-col gap-3.5">{[0, 1].map(i => <div key={i} className="bg-card rounded-card border border-solid border-line p-4 flex flex-col gap-3"><Skeleton width="40%" height={16} /><Skeleton height={44} /><Skeleton height={44} /></div>)}</div>
      ) : groups.length === 0 && overdueGroups.length === 0 ? (
        <EmptyState icon="Sparkles" kind={building || cleaner ? 'filtered' : 'empty'}
          title={building || cleaner ? 'No cleaning jobs match these filters.' : `No cleaning jobs on ${dayLabel(date)}.`}
          body={building || cleaner ? undefined : 'Cleaning jobs appear when guests check out. Add one by hand for a deep clean or a refresh.'}
          action={building || cleaner ? { label: 'Clear filters', onClick: () => { setBuilding(''); setCleaner(''); } } : { label: 'Add cleaning job', onClick: () => setCreating(true) }} />
      ) : <>
        {mayBulk && picks.size > 0 && (
          <div role="toolbar" aria-label="Act on the selected cleaning jobs" className="sticky top-0 z-[2] px-3 py-2 rounded-control bg-card border border-solid border-line flex items-center gap-2 flex-wrap shadow-[var(--shadow-overlay)] max-md:fixed max-md:top-auto max-md:inset-x-3 max-md:bottom-[calc(88px+env(safe-area-inset-bottom))] max-md:z-30 max-md:m-0">
            <span className="text-copy font-medium">{picks.size} selected</span>
            <Button size="sm" variant="tertiary" onClick={() => setPicks(new Set())} className="mr-auto">Clear</Button>
            <span className="flex gap-2 max-md:w-full">
              <Button size="sm" variant="secondary" icon={<Icon name="Users" size="sm" />} onClick={() => setAssignJobs({ ids: [...picks], clear: () => setPicks(new Set()) })} className="max-md:flex-1">Assign</Button>
              {canMarkPickedDone && <Button size="sm" variant="primary" icon={<Icon name="Check" size="sm" />} onClick={() => setBulk('done')} className="max-md:flex-1">Mark done</Button>}
              <Button size="sm" variant="secondary" icon={<Icon name="Trash2" size="sm" />} onClick={() => setBulk('delete')} className="max-md:flex-1">Delete</Button>
            </span>
          </div>
        )}
        {overdueGroups.length > 0 && (
          <section aria-label="Overdue cleaning jobs" className="flex-none rounded-card border border-solid border-danger-line bg-danger-bg flex flex-col">
            <header className="flex items-center gap-x-3 gap-y-2 flex-wrap px-4 py-3">
              <button type="button" onClick={toggleOverdue} aria-expanded={overdueOpen}
                className="min-w-0 flex items-center gap-2 flex-wrap bg-transparent border-none p-0 cursor-pointer text-left text-ink [font-family:inherit]">
                <Icon name={overdueOpen ? 'ChevronDown' : 'ChevronRight'} size="sm" color="var(--color-muted-ink)" />
                <h2 className="m-0 text-heading font-semibold text-critical">Overdue</h2>
                <StatusBadge tone="critical">{overdueRows.length}</StatusBadge>
                <span className="text-meta text-muted-ink">
                  {overdueRows.length === 1 ? 'cleaning job' : 'cleaning jobs'} not done by the next check-in, or by the end of the day{oldestOverdue ? ` · oldest ${dayLabel(oldestOverdue)}` : ''}
                </span>
              </button>
              {mayBulk && overdueOpen && (
                <label className="ml-auto flex items-center gap-2 text-copy cursor-pointer">
                  <input type="checkbox" checked={allPicked} ref={el => { if (el) el.indeterminate = picks.size > 0 && !allPicked; }}
                    onChange={e => setPicks(e.target.checked ? new Set(overdueRows.map(r => r.id)) : new Set())}
                    className="w-4 h-4 m-0 accent-[var(--color-brand-black)] cursor-pointer" />
                  Select all
                </label>
              )}
            </header>
            {overdueOpen && (
              <div className="px-3 pb-3 flex flex-col gap-3">
                {overdueGroups.map(g => (
                  <BuildingCard key={g.key} group={g} now={now} future={false} selected={selected} busy={busy}
                    onSelect={id => setSelected(id)} onGuestLeft={guestLeft} onUndoLeft={undoLeft} onCheckIn={setCheckIn} onPlan={plan} cleaners={cleaners} onAssignOne={assignOne}
                    onAssign={() => setAssignJobs({ ids: g.rows.filter(r => r.status !== 'done').map(r => r.id) })}
                    picks={boardPicks} />
                ))}
              </div>
            )}
          </section>
        )}
        {overdueGroups.length > 0 && (
          <div className="flex items-baseline gap-2 flex-wrap px-1 mt-1">
            <h2 className="m-0 text-heading font-semibold">{pick === 'today' ? 'Today' : dayLabel(date)}</h2>
            <span className="text-meta text-muted-ink">{groups.length === 0 ? 'Nothing else on this day.' : `${total} ${total === 1 ? 'cleaning job' : 'cleaning jobs'}`}</span>
          </div>
        )}
        {groups.map(g => (
          <BuildingCard key={g.key} group={g} now={now} future={date > mytDay(0)} selected={selected} busy={busy}
            onSelect={id => setSelected(id)} onGuestLeft={guestLeft} onUndoLeft={undoLeft} onCheckIn={setCheckIn} onPlan={plan} cleaners={cleaners} onAssignOne={assignOne}
            onAssign={() => setAssignFor({ buildingId: g.id, name: g.name })} picks={boardPicks} />
        ))}
        {/* Room under the last job for the bar pinned to the bottom of a phone. */}
        {mayBulk && picks.size > 0 && <div aria-hidden className="md:hidden h-20 flex-none" />}
      </>}
      <PhoneMoreLinks onTab={onTab} onCleaners={() => navigate('/hr/employees?tab=employee-master')} />
    </>
  );

  return (
    <div className="flex flex-col gap-4 flex-1 lg:min-h-0">
      <PageHeader title="Cleaning" sub={subtitle}
        actions={<>
          {/* Phones show the board only: no tab strip (owner, 2 Nov 2026); History, Prices, Pay, Profit and Cleaners are
              links under the jobs. No auto-assign: cleans are given by building or one by one (staff comment sheet, 16 Oct 2026). */}
          <span className="contents max-md:hidden">
            <TabSwitch tab="board" onTab={onTab} />
          </span>
          <span className="contents max-md:hidden">
            <Button size="sm" variant="secondary" icon={<Icon name="Users" size="sm" />} onClick={() => navigate('/hr/employees?tab=employee-master')}>Cleaners</Button>
          </span>
        </>}
        primary={<Button size="sm" variant="primary" icon={<Icon name="Plus" size="sm" />} onClick={() => setCreating(true)}>Add cleaning job</Button>} />

      <Segmented label="Status" value={phase} onChange={setPhase} options={[
        { value: 'all', label: `All · ${filteredRows.length + (departures.length && !cleaner ? departures.filter(d => !building || d.buildingId === building).length : 0)}` },
        // vocab-ok: departures is the API field's name; the label itself says To do
        { value: 'todo', label: `To do · ${phaseCount.todo + (departures.length && !cleaner ? departures.filter(d => !building || d.buildingId === building).length : 0)}` },
        { value: 'doing', label: `In progress · ${phaseCount.doing}` },
        { value: 'done', label: `Done · ${phaseCount.done}` },
      ]} />
      {/* Day, then Cleaner and Building behind one Filters button (a bottom sheet on a phone), what is on as chips below. */}
      <ListToolbar bare filters={filterGroups}
        leading={<>
          <Segmented label="Day" value={pick} onChange={setPick}
            options={[{ value: 'today', label: 'Today' }, { value: 'tomorrow', label: 'Tomorrow' }, { value: 'pick', label: 'Pick date' }]} />
          {pick === 'pick' && <DateField aria-label="Day" value={picked} onChange={pickedDay => { if (pickedDay) { setLastPickedDay(pickedDay); setBoardParam('day', pickedDay); } }} className={cx(INPUT, 'h-9 w-auto')} />}
        </>}
        right={visibleDepartures.length > 0 && (
          <Button size="sm" variant="brand" loading={busy === 'plan-all'} onClick={() => void planAll()} className="max-md:w-full">
            Plan cleaning for {visibleDepartures.length} {visibleDepartures.length === 1 ? 'checkout' : 'checkouts'}
          </Button>
        )} />

      <SplitPane list={list} open={!!sel} onClose={() => setSelected(null)} width={580}
        detail={sel ? <CleanDetail key={sel.id} row={sel} now={now} onClose={() => setSelected(null)} onChanged={reload} onGuestLeft={() => void guestLeft({ taskId: sel.id }, sel.unitNumber)}
          onCheckIn={t => sel.next?.reservationId && void setCheckIn(sel.next.reservationId, t, sel.unitNumber)} savingIn={!!sel.next?.reservationId && busy === `in-${sel.next.reservationId}`} /> : null} />

      {bulk === 'done' && (
        <BulkCloseModal jobs={pickedRows} onClose={() => setBulk(null)}
          onDone={(title, body) => { setBulk(null); setPicks(new Set()); toast({ tone: 'success', title, body }); reload(); }} />
      )}
      {bulk === 'delete' && (
        <DeleteCleansModal jobs={pickedRows.map(boardJob)} onClose={() => setBulk(null)}
          onDone={({ title, body, tone }) => { setBulk(null); setPicks(new Set()); toast({ tone, title, body }); reload(); }} />
      )}
      {creating && <NewCleanModal date={date} onClose={() => setCreating(false)} onDone={(title, body, tone) => { setCreating(false); if (title) toast({ tone: tone ?? 'success', title, body }); reload(); }} />}
      {assignJobs && <BulkAssignCleaner taskIds={assignJobs.ids} onClose={() => setAssignJobs(null)}
        onDone={() => { assignJobs.clear?.(); setAssignJobs(null); reload(); }} />}
      {assignFor && (
        <AssignBuildingModal building={assignFor} date={date} onClose={() => setAssignFor(null)}
          onDone={(n, who) => { setAssignFor(null); toast({ tone: 'success', title: `${n} ${n === 1 ? 'cleaning job' : 'cleaning jobs'} in ${assignFor.name} given to ${who}.` }); reload(); }} />
      )}
    </div>
  );
}

/* ---------- closing or deleting cleaning jobs in bulk (management) ---------- */

interface BulkResult { closed: number; skipped: { id: string; unitNumber: string | null; reason: string }[]; charged: number; chargedAmount: number; notCharged?: { unitNumber: string | null; reason: string }[] }

/** Mark done (no photo, note "closed in bulk", charged like a finished clean) for the overdue jobs ticked on the board:
 *  functions/api/housekeeping/overdue.ts. */
function BulkCloseModal({ jobs, onClose, onDone }: { jobs: Row[]; onClose: () => void; onDone: (title: string, body?: string) => void }) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const n = jobs.length;
  const priced = jobs.filter(j => j.unitId && j.amount != null);
  const estimate = priced.reduce((s, j) => s + Number(j.amount), 0);
  async function save() {
    setBusy(true);
    try {
      // In parts of 50: each finished clean is charged one by one on the server, so a part stays a short request.
      const r: BulkResult = { closed: 0, skipped: [], charged: 0, chargedAmount: 0 };
      for (let i = 0; i < jobs.length; i += 50) {
        const part = await api.post<BulkResult>('/housekeeping/overdue', { action: 'done', taskIds: jobs.slice(i, i + 50).map(j => j.id) });
        r.closed += part.closed; r.skipped.push(...part.skipped); r.charged += part.charged; r.chargedAmount += part.chargedAmount;
      }
      const left = skippedNote(r.skipped.map(x => ({ label: x.unitNumber ?? 'A job', reason: x.reason })));
      const money = r.charged ? `${plural(r.charged, 'charge')} to units, ${rm(r.chargedAmount)}.` : 'Nothing new charged to units.';
      onDone(`${plural(r.closed, 'cleaning job')} marked done.`, [money, left].filter(Boolean).join(' '));
    } catch (e) { setError(errorMessage(e, 'Not saved. Try again in a moment.')); setBusy(false); }
  }
  return (
    <OpsModal title={`Mark ${plural(n, 'overdue cleaning job')} done?`} eyebrow="Cleaning" size="sm" onClose={onClose} busy={busy}
      sub="Recorded as done by you, now, with the note 'closed in bulk'. No photo is asked for. Each one is charged to its unit like a finished clean, on the job's own day."
      footer={<><Button size="sm" variant="secondary" onClick={onClose} disabled={busy}>Back</Button><Button size="sm" variant="primary" loading={busy} onClick={() => void save()}>Mark {plural(n, 'job')} done</Button></>}>
      <CleanJobList jobs={jobs.map(boardJob)} />
      {estimate > 0 && <p className="m-0 text-copy text-muted-ink">About {rm(estimate)} to units ({plural(priced.length, 'priced job')}). A unit already charged for a clean that day is not charged twice.</p>}
      {error && <p role="alert" className="m-0 text-copy text-danger">{error}</p>}
    </OpsModal>
  );
}

interface DeleteCleansResult {
  deleted: number; skipped: { id: string; unitNumber: string | null; reason: string }[];
  /** The finished jobs' charges taken off their units: how many, and their total in sen. */
  uncharged?: { count: number; amount: number };
}

/** A job as the delete list shows it, from the board or from History. `files`: its photos and videos. */
interface DeleteJob { id: string; unitNumber: string; propertyName: string; day: string; done: boolean; files: number }
const boardJob = (r: Row): DeleteJob => ({ id: r.id, unitNumber: r.unitNumber, propertyName: r.propertyName, day: r.day, done: r.status === 'done', files: r.photoCount + r.videoCount });
const historyJob = (r: HistoryRow): DeleteJob => ({ id: r.id, unitNumber: r.unitNumber, propertyName: r.propertyName, day: r.date, done: r.state === 'resolved', files: r.photoCount });

/** What a delete did: the toast, and how many jobs went (the job panel closes only when its job did). */
interface DeletedCleans { title: string; body?: string; tone: 'success' | 'warning'; deleted: number }

/** Deletes cleaning jobs: functions/api/housekeeping/cancel.ts. A finished one (management only) takes its charge to the
 *  unit, the cleaner's pay for it and its photos and videos with it. */
function DeleteCleansModal({ jobs, onClose, onDone }: { jobs: DeleteJob[]; onClose: () => void; onDone: (done: DeletedCleans) => void }) {
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const jobCount = jobs.length;
  const finished = jobs.filter(job => job.done);
  const files = finished.reduce((sum, job) => sum + job.files, 0);
  async function save() {
    if (!reason.trim()) { setError(jobCount === 1 ? 'Say why the job is deleted.' : 'Say why these jobs are deleted.'); return; }
    setBusy(true);
    // In parts of 50: each finished job is deleted on its own on the server, so a part stays a short request.
    const result = { deleted: 0, skipped: [] as DeleteCleansResult['skipped'], uncharged: { count: 0, amount: 0 } };
    let failed: string | null = null;
    for (let i = 0; i < jobs.length && !failed; i += 50) {
      try {
        const part = await api.post<DeleteCleansResult>('/housekeeping/cancel', { taskIds: jobs.slice(i, i + 50).map(job => job.id), reason: reason.trim() });
        result.deleted += part.deleted; result.skipped.push(...part.skipped);
        result.uncharged.count += part.uncharged?.count ?? 0; result.uncharged.amount += part.uncharged?.amount ?? 0;
      } catch (e) { failed = errorMessage(e, 'Try again in a moment.'); }
    }
    if (failed && !result.deleted) { setError(`Not deleted. ${failed}`); setBusy(false); return; }
    const keptNote = skippedNote(result.skipped.map(kept => ({ label: kept.unitNumber ?? 'A job', reason: kept.reason })));
    const unchargedNote = result.uncharged.count ? `${plural(result.uncharged.count, 'charge to the unit', 'charges to units')} taken off, ${rm(result.uncharged.amount)}.` : '';
    const failedNote = failed ? `The rest were not deleted: ${failed}` : '';
    onDone({ title: `${plural(result.deleted, 'cleaning job')} deleted.`, body: [unchargedNote, keptNote, failedNote].filter(Boolean).join(' ') || undefined,
      tone: keptNote || failedNote ? 'warning' : 'success', deleted: result.deleted });
  }
  const one = finished.length === 1;
  const whose = finished.length === jobCount ? (one ? 'Its' : 'Their') : one ? 'The finished job\'s' : 'The finished jobs\'';
  const charges = `${whose} ${one ? 'charge to the unit' : 'charges to the units'}`;
  const pay = one ? 'the cleaner\'s pay' : 'the cleaners\' pay';
  const media = `${one ? 'its' : 'their'} ${files === 1 ? 'photo or video' : `${count(files)} photos and videos`}`;
  const goes = files ? `${charges}, ${pay} and ${media} go too.` : `${charges} and ${pay} go too.`;
  const sub = !finished.length
    ? 'Removed for everyone and nothing is charged. The reason is kept in the history, and the checkout is not planned again. A job a cleaner started, or one with photos, is kept: mark it done instead.'
    : ['Removed for everyone, and the reason is kept in the history.', goes,
      'A finished job is kept when its owner statement is final or its cleaning is locked on the unit report.',
      finished.length < jobCount ? 'An unfinished job a cleaner started, or one with photos, is kept: mark it done instead.' : ''].filter(Boolean).join(' ');
  return (
    <OpsModal title={jobCount === 1 ? 'Delete this cleaning job?' : `Delete ${plural(jobCount, 'cleaning job')}?`} eyebrow="Cleaning" size="sm" onClose={onClose} busy={busy}
      sub={sub}
      footer={<><Button size="sm" variant="secondary" onClick={onClose} disabled={busy}>Back</Button><Button size="sm" variant="danger" loading={busy} onClick={() => void save()}>{jobCount === 1 ? 'Delete job' : `Delete ${plural(jobCount, 'job')}`}</Button></>}>
      <CleanJobList jobs={jobs} />
      <FormRow label="Reason" error={error}>
        <textarea className={TEXTAREA} value={reason} maxLength={500} onChange={e => { setReason(e.target.value); setError(null); }}
          placeholder={finished.length ? 'e.g. Marked done on the wrong unit; no clean that day' : 'e.g. Guest extended, the unit is not turned over today'} />
      </FormRow>
    </OpsModal>
  );
}

function CleanJobList({ jobs }: { jobs: DeleteJob[] }) {
  return (
    <ul className="m-0 p-0 list-none max-h-[180px] overflow-y-auto rounded-control border border-solid border-line divide-y divide-[var(--color-line-soft)]">
      {jobs.map(j => (
        <li key={j.id} className="px-3 py-1.5 text-copy flex items-baseline gap-2">
          <b>{j.unitNumber}</b><span className="text-muted-ink truncate">{buildingName(j.propertyName)}</span>
          <span className="ml-auto text-meta text-muted-ink whitespace-nowrap">{j.done ? `Done${j.files ? ` · ${count(j.files)} proof` : ''} · ` : ''}{dayLabel(j.day)}</span>
        </li>
      ))}
    </ul>
  );
}

/* ---------- one building ---------- */

/** Ticks for the overdue bulk close: only passed in the Overdue section, and only for management. */
interface Picks { has: (id: string) => boolean; toggle: (ids: string[], on: boolean) => void }

function BuildingCard({ group, now, future, selected, busy, onSelect, onGuestLeft, onUndoLeft, onCheckIn, onPlan, onAssign, onAssignOne, cleaners, picks }: {
  group: { id: string; name: string; rows: Row[]; departures: Departure[]; repairs: RepairOnDay[] }; now: number; future: boolean; selected: string | null; busy: string | null;
  onSelect: (id: string) => void; onGuestLeft: (b: { taskId?: string; reservationId?: string }, unit: string) => void; onUndoLeft: (taskId: string, unit: string) => void;
  onCheckIn: (reservationId: string, time: string, unit: string) => void; onPlan: (d: Departure) => void; onAssign?: () => void; picks?: Picks;
  cleaners: Cleaner[]; onAssignOne: (taskId: string, unit: string, cleanerIds: string[], label: string) => Promise<boolean>;
}) {
  const external = group.id === 'external';
  const doneN = group.rows.filter(r => r.status === 'done').length;
  const open = group.rows.filter(r => r.status !== 'done');
  const unassigned = open.filter(r => !r.cleanerId && !r.assigneeId && !r.assigneeName).length;
  const names = [...new Set(group.rows.flatMap(r => (r.cleaners.length ? r.cleaners.map(c => c.name) : [r.assigneeName])).filter(Boolean))];
  // Each building folds shut; it starts open only when something in it still needs a person.
  const [shut, setShut] = useState(() => open.length === 0 && group.departures.length === 0);
  const ids = open.map(r => r.id);
  const pickOf = (r: Row) => (picks && r.status !== 'done' ? { picked: picks.has(r.id), onPick: (on: boolean) => picks.toggle([r.id], on) } : {});
  const allPicked = !!picks && ids.length > 0 && ids.every(id => picks.has(id));
  const somePicked = !!picks && ids.some(id => picks.has(id));
  // Phones keep the building groups (owner, 2 Nov 2026), each job as the short phone card the cleaners' portal shows.
  const phone = useMedia('(max-width: 767.98px)');
  if (phone) {
    return (
      <section className="bg-card rounded-card border border-solid border-line overflow-hidden flex-none">
        <header className="flex items-center gap-2 pl-3 pr-2 py-1.5 min-h-11">
          {picks && ids.length > 0 && (
            <input type="checkbox" checked={allPicked} ref={el => { if (el) el.indeterminate = somePicked && !allPicked; }} onChange={e => picks.toggle(ids, e.target.checked)}
              aria-label={`Select every open job in ${group.name}`} className="flex-none w-4 h-4 m-0 accent-[var(--color-brand-black)] cursor-pointer" />
          )}
          <button type="button" onClick={() => setShut(v => !v)} aria-expanded={!shut}
            className="min-w-0 flex-1 flex items-center gap-1.5 bg-transparent border-none p-0 min-h-9 cursor-pointer text-left text-ink [font-family:inherit]">
            <Icon name={shut ? 'ChevronRight' : 'ChevronDown'} size="sm" color="var(--color-muted-ink)" />
            <span className="min-w-0 truncate text-copy font-semibold">{group.name}</span>
            <span className="flex-none text-meta text-muted-ink tabular-nums">{group.rows.length} · {doneN} done</span>
          </button>
          {group.departures.length > 0 && <span className="flex-none"><StatusBadge tone="critical" size="sm">{group.departures.length} to plan</StatusBadge></span>}
          {unassigned > 0 && <span className="flex-none text-meta text-danger font-medium tabular-nums">{unassigned} unassigned</span>}
          {open.length > 0 && onAssign && (
            <button type="button" onClick={onAssign} aria-label={external ? 'Assign external jobs' : 'Assign whole building'} title={external ? 'Assign external jobs' : 'Assign whole building'}
              className="flex-none h-9 min-w-9 px-2 sm:px-3 inline-flex items-center justify-center gap-1.5 rounded-control border-0 bg-black text-white cursor-pointer text-meta font-medium [font-family:inherit]">
              <Icon name="Users" size="sm" /><span className="max-sm:hidden">{external ? 'Assign external jobs' : 'Assign whole building'}</span>
            </button>
          )}
        </header>
        {!shut && <>
          <PhoneJobList label={`Cleaning jobs in ${group.name}`} className="rounded-none border-x-0 border-b-0">
            {group.rows.map(r => <PhoneCleanCard key={r.id} r={r} now={now} active={r.id === selected} busy={busy === `left-${r.id}`}
              {...pickOf(r)}
              onSelect={() => onSelect(r.id)} onGuestLeft={() => onGuestLeft({ taskId: r.id }, r.unitNumber)} onUndoLeft={() => onUndoLeft(r.id, r.unitNumber)} />)}
            {group.departures.map(d => <PhoneDepartureCard key={d.reservationId} d={d} now={now} future={future}
              busy={{ left: busy === `left-${d.reservationId}`, plan: busy === `plan-${d.reservationId}` }}
              onGuestLeft={() => onGuestLeft({ reservationId: d.reservationId }, d.unitNumber)} onPlan={() => onPlan(d)} />)}
          </PhoneJobList>
          {group.repairs.length > 0 && (
            <div className="px-3 py-2 [border-top:1px_solid_var(--color-line-soft)] bg-page flex flex-col gap-1">
              {group.repairs.map(w => (
                <div key={w.id} className="flex items-center gap-2 text-meta min-w-0">
                  <Icon name="Wrench" size="sm" color="var(--color-gold-ink)" />
                  <span className="min-w-0 truncate"><b>{w.unitNumber}</b> repair {hm(w.startsAt)}–{hm(w.endsAt)}: {w.title}</span>
                  {w.overlaps.length > 0 && <span className="flex-none"><StatusBadge tone="critical" size="sm">Overlaps</StatusBadge></span>}
                </div>
              ))}
            </div>
          )}
        </>}
      </section>
    );
  }
  return (
    <section className="@container bg-card rounded-card border border-solid border-line overflow-hidden flex-none">
      <header className="flex items-center justify-between gap-3 flex-wrap px-4 @4xl:px-5 py-3">
        {picks && ids.length > 0 && (
          <input type="checkbox" checked={allPicked} ref={el => { if (el) el.indeterminate = somePicked && !allPicked; }} onChange={e => picks.toggle(ids, e.target.checked)}
            aria-label={`Select every open job in ${group.name}`} className="flex-none w-4 h-4 m-0 -mr-1 accent-[var(--color-brand-black)] cursor-pointer" />
        )}
        <button type="button" onClick={() => setShut(v => !v)} aria-expanded={!shut}
          className="min-w-0 mr-auto flex items-center gap-2 flex-wrap bg-transparent border-none p-0 cursor-pointer text-left text-ink [font-family:inherit]">
          <Icon name={shut ? 'ChevronRight' : 'ChevronDown'} size="sm" color="var(--color-muted-ink)" />
          <span className="text-heading font-semibold tracking-[-0.005em]">{group.name}</span>
          <span className="text-meta text-muted-ink tabular-nums">{plural(group.rows.length, 'job')} · {doneN} done</span>
          {group.departures.length > 0 && <StatusBadge tone="critical">{group.departures.length} to plan</StatusBadge>}
        </button>
        <div className={cx('flex items-center gap-2 text-copy flex-wrap', picks && 'ml-auto')}>
          {unassigned > 0 ? <span className="text-danger font-medium">{unassigned} unassigned</span>
            : names.length ? <span className="text-muted-ink" title={names.length > 1 ? names.join(', ') : undefined}>{names.length === 1 ? 'Cleaner' : 'Cleaners'} <b className="text-ink">{names.length === 1 ? names[0] : `${names.length} people`}</b></span> : null}
          {/* The main way to give out cleans (staff comment sheet, 16 Oct 2026); one job at a time stays in its panel. */}
          {open.length > 0 && onAssign && <Button size="sm" variant="primary" icon={<Icon name="Users" size="sm" />} onClick={onAssign}>{external ? 'Assign external jobs' : 'Assign whole building'}</Button>}
        </div>
      </header>
      {!shut && <>
      {/* One card per job, as many across as fit (a card is at least 320px wide). */}
      <div className="grid gap-3 p-3 @4xl:p-4 [border-top:1px_solid_var(--color-line-soft)] [grid-template-columns:repeat(auto-fill,minmax(320px,1fr))]">
        {group.rows.map(r => <CleanCard key={r.id} r={r} now={now} active={r.id === selected} busy={busy === `left-${r.id}`} assigning={busy === `assign-${r.id}`}
          savingIn={!!r.next?.reservationId && busy === `in-${r.next.reservationId}`} cleaners={cleaners} onAssign={(ids, label) => onAssignOne(r.id, r.unitNumber, ids, label)}
          {...pickOf(r)}
          onSelect={() => onSelect(r.id)} onGuestLeft={() => onGuestLeft({ taskId: r.id }, r.unitNumber)} onUndoLeft={() => onUndoLeft(r.id, r.unitNumber)}
          onCheckIn={time => r.next?.reservationId && onCheckIn(r.next.reservationId, time, r.unitNumber)} />)}
        {group.departures.map(d => <DepartureCard key={d.reservationId} d={d} now={now} future={future} savingIn={!!d.next?.reservationId && busy === `in-${d.next.reservationId}`}
          busy={{ left: busy === `left-${d.reservationId}`, plan: busy === `plan-${d.reservationId}` }}
          onGuestLeft={() => onGuestLeft({ reservationId: d.reservationId }, d.unitNumber)} onPlan={() => onPlan(d)}
          onCheckIn={time => d.next?.reservationId && onCheckIn(d.next.reservationId, time, d.unitNumber)} />)}
      </div>
      {group.repairs.length > 0 && (
        <div className="px-4 @4xl:px-5 py-2.5 [border-top:1px_solid_var(--color-line-soft)] bg-page flex flex-col gap-1">
          {group.repairs.map(w => (
            <div key={w.id} className="flex items-center gap-2 text-meta flex-wrap">
              <Icon name="Wrench" size="sm" color="var(--color-gold-ink)" />
              <span><b>{w.unitNumber}</b> repair window {hm(w.startsAt)}–{hm(w.endsAt)}: {w.title}{w.assigneeName ? ` (${w.assigneeName})` : ''}</span>
              {w.overlaps.length > 0 && <StatusBadge tone="critical">Overlaps a reservation</StatusBadge>}
            </div>
          ))}
        </div>
      )}
          </>}
    </section>
  );
}

/** A line of a card with its small icon in front, as on the reference board. */
function CardLine({ icon, className, children }: { icon: string; className?: string; children: ReactNode }) {
  return (
    <div className={cx('flex items-start gap-2 min-w-0 text-copy', className)}>
      <span className="flex-none h-[22px] grid place-items-center"><Icon name={icon} size="sm" /></span>
      <div className="min-w-0 flex-1 flex items-baseline flex-wrap gap-x-3 gap-y-0.5 [overflow-wrap:anywhere]">{children}</div>
    </div>
  );
}

/** The chip under the lines: "Assign cleaner" opens a small list where you tick one or more cleaners (the first ticked is the
 *  main one), then press Apply. A started or finished job only shows its names: change those in the job's panel. */
function CleanerChip({ r, cleaners, assigning, onAssign }: { r: Row; cleaners: Cleaner[]; assigning: boolean; onAssign: (cleanerIds: string[], label: string) => Promise<boolean> }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const savedIds = useMemo(() => [...new Set([r.cleanerId, ...r.cleaners.map(c => c.cleanerId)].filter((id): id is string => !!id))], [r.cleanerId, r.cleaners]);
  const [given, setGiven] = useState<JustGiven<Row, { ids: string[]; names: string[] }> | null>(null);
  const savedNames = r.cleaners.length ? r.cleaners.map(c => c.name) : r.assigneeName ? [r.assigneeName] : [];
  const { ids: current, names } = shownFor(given, r, { ids: savedIds, names: savedNames });
  const [picked, setPicked] = useState<string[]>(current);
  const anchor = useRef<HTMLButtonElement>(null);
  const text = names.length ? `${names[0]}${names.length > 1 ? ` +${names.length - 1}` : ''}` : 'Assign cleaner';
  const editable = r.status !== 'cleaning' && r.status !== 'done';
  const close = useCallback(() => { setOpen(false); setQ(''); }, []);
  const toggle = (id: string) => setPicked(p => (p.includes(id) ? p.filter(v => v !== id) : [...p, id]));
  // The least busy first, so the person to pick is at the top.
  const list = useMemo(() => {
    const n = q.trim().toLowerCase();
    return cleaners.filter(c => !n || c.name.toLowerCase().includes(n)).sort((a, b) => a.busy - b.busy || a.name.localeCompare(b.name));
  }, [cleaners, q]);
  const changed = picked.length !== current.length || picked.some((id, i) => id !== current[i]);
  const apply = () => {
    close();
    if (!changed) return;
    const people = picked.map(id => cleaners.find(c => c.id === id)?.name ?? 'cleaner');
    setGiven({ row: r, value: { ids: picked, names: people } });
    void onAssign(picked, people.join(', ')).then(ok => { if (!ok) setGiven(null); });
  };
  const chip = cx('inline-flex items-center gap-1.5 h-8 px-2.5 max-w-full min-w-0 rounded-control border border-solid border-line bg-card text-meta font-medium', names.length ? 'text-ink' : 'text-muted-ink');
  if (!editable) return <span title={names.join(', ') || undefined} className={chip}><Icon name="UserPlus" size="sm" /><span className="truncate">{text}</span></span>;
  return (
    <>
      <button ref={anchor} type="button" disabled={assigning} aria-haspopup="dialog" aria-expanded={open} aria-label={`Cleaners for ${r.unitNumber}: ${text}`}
        onClick={e => { e.stopPropagation(); if (!open) setPicked(current); setOpen(o => !o); }} onKeyDown={e => e.stopPropagation()} title={names.join(', ') || undefined}
        className={cx(chip, 'cursor-pointer [font-family:inherit] hover:border-ink disabled:opacity-60 disabled:cursor-default', open && 'border-ink bg-page')}>
        <Icon name="UserPlus" size="sm" /><span className="truncate">{text}</span>
        <span className={cx('grid transition-transform duration-150', open && 'rotate-180')}><Icon name="ChevronDown" size="sm" /></span>
      </button>
      <Floating anchor={anchor} open={open} onClose={close} width={296} maxHeight={420} label={`Pick cleaners for ${r.unitNumber}`}>
        {/* The panel is portalled, but React still sends its clicks up to the card: stop them here. */}
        <div onClick={e => e.stopPropagation()} onKeyDown={e => e.stopPropagation()} className="flex flex-col">
          <div className="px-3 pt-2.5 pb-1.5 flex items-baseline justify-between gap-2">
            <span className="text-meta font-semibold text-muted-ink">Assign {r.unitNumber}</span>
            <span className="text-meta text-muted-ink tabular-nums">{picked.length ? `${picked.length} picked` : 'Tick one or more'}</span>
          </div>
          {cleaners.length > 6 && (
            <div className="px-2 pb-1.5">
              <input autoFocus value={q} onChange={e => setQ(e.target.value)} placeholder="Search cleaners" aria-label="Search cleaners" className={cx(INPUT, 'h-9')} />
            </div>
          )}
          <div role="group" aria-label="Cleaners" className="px-1 pb-1 max-h-[200px] overflow-y-auto overscroll-contain">
            {list.length === 0 && <div className="px-3 py-3 text-copy text-muted-ink">{cleaners.length ? 'No cleaner with that name.' : 'No cleaners on the roster yet.'}</div>}
            {list.map(c => {
              const on = picked.includes(c.id);
              return (
                <label key={c.id} className={cx('min-h-11 flex items-center gap-2.5 px-2.5 py-1.5 rounded-[8px] cursor-pointer text-copy', on ? 'bg-gold-tint' : 'hover:bg-muted')}>
                  <input type="checkbox" checked={on} onChange={() => toggle(c.id)} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); apply(); } }}
                    className="w-4 h-4 m-0 flex-none accent-[var(--color-brand-black)]" />
                  <span aria-hidden className="flex-none w-8 h-8 rounded-full grid place-items-center bg-muted text-ink text-caption font-semibold">{initials(c.name)}</span>
                  <span className="min-w-0 flex-1 flex flex-col">
                    <span className="truncate font-medium text-ink">{c.name}</span>
                    <span className="truncate text-meta text-muted-ink">{cleanerHint(c)}</span>
                  </span>
                  {on && picked.length > 1 && picked[0] === c.id && <span className="flex-none text-caption text-gold-ink">Main</span>}
                </label>
              );
            })}
          </div>
          <div className="sticky bottom-0 bg-card flex items-center justify-end gap-2 p-2 [border-top:1px_solid_var(--color-line-soft)]">
            <Button type="button" variant="ghost" size="sm" onClick={close}>Cancel</Button>
            <Button type="button" variant={picked.length || !current.length ? 'primary' : 'danger'} size="sm" disabled={!changed} disabledReason="Change who is ticked first" onClick={apply}>
              {!picked.length && current.length ? 'Take everyone off' : picked.length > 1 ? `Apply ${picked.length}` : 'Apply'}
            </Button>
          </div>
        </div>
      </Floating>
    </>
  );
}

/** One colour per card, used by its border and its status pill alike: red when the checkout time has passed and nobody
 *  ticked, yellow once the guest is out (or the cleaner started) and the clean is not finished, else the status's own. */
const CARD_TONE: Record<NonNullable<CleanRowTone>, { border: string; pill: 'critical' | 'warning' }> = {
  overdue: { border: 'border-danger-line', pill: 'critical' },
  out: { border: 'border-warning-line', pill: 'warning' },
};
// The prototype's job card (rops-cj): a white card with a 2px edge, red when the checkout passed, amber once the guest is out.
const CARD = 'rounded-card border-2 border-solid p-3.5 text-copy flex flex-col gap-[9px] min-w-0';
const CARD_TITLE = 'text-heading leading-tight font-bold font-mono text-ink [overflow-wrap:anywhere]';
const CARD_NOTE = 'pl-6 text-meta';

/** One job on tablet and up, laid out like the reference board. Every card has the same rows in the same order (title and
 *  status, leaving guest, arriving guest, cleaner, then the one action that is next), so they line up across the grid. */
function CleanCard({ r, now, active, busy, assigning, savingIn, cleaners, onSelect, onGuestLeft, onUndoLeft, onCheckIn, onAssign, picked, onPick }: {
  r: Row; now: number; active: boolean; busy: boolean; assigning: boolean; savingIn: boolean; cleaners: Cleaner[]; onSelect: () => void; onGuestLeft: () => void; onUndoLeft: () => void;
  onCheckIn: (time: string) => void; onAssign: (cleanerIds: string[], label: string) => Promise<boolean>; picked?: boolean; onPick?: (on: boolean) => void;
}) {
  const st = statusOf('cleaning', r.status);
  const files = r.photoCount + r.videoCount;
  const mayTick = !!r.previous && r.status !== 'done' && r.status !== 'cleaning' && r.day <= mytDay(0);
  const pending = !!r.previous && !r.guestOut && r.status !== 'done' && r.status !== 'cleaning';
  const rowT = rowTone(r, now);
  const tone = rowT ? CARD_TONE[rowT] : null;
  const meta = [r.unit?.size ?? r.unit?.layout, KIND_LABEL[r.kind] ?? r.kind].filter(Boolean).join(' · ');
  const arrives = r.day === mytDay(0) ? 'today' : dayLabel(r.day);
  const stop = (fn: () => void) => (e: { stopPropagation: () => void }) => { e.stopPropagation(); fn(); };
  const pillLabel = pending ? 'Pending checkout' : PHONE_STATUS[r.status] ?? st.label;
  return (
    <div role="button" tabIndex={0} aria-pressed={active} onClick={onSelect} onKeyDown={e => { if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); onSelect(); } }}
      className={cx(CARD, 'cursor-pointer outline-none focus-visible:[box-shadow:0_0_0_2px_var(--color-gold)]',
        active ? 'bg-gold-tint border-[var(--color-gold)]' : cx('bg-card hover:bg-page', tone?.border ?? 'border-line'))}>
      <div className="flex items-start gap-3 min-w-0">
        {onPick && (
          <input type="checkbox" checked={!!picked} onChange={e => onPick(e.target.checked)} onClick={e => e.stopPropagation()} onKeyDown={e => e.stopPropagation()}
            aria-label={`Select ${r.unitNumber}, ${dayLabel(r.day)}`} className="flex-none w-4 h-4 mt-1 m-0 accent-[var(--color-brand-black)] cursor-pointer" />
        )}
        <div className="min-w-0 flex-1 flex items-baseline flex-wrap gap-x-2 gap-y-0.5">
          <b className={CARD_TITLE}>{r.external ? r.external.address : r.unitNumber}</b>
          {r.carriedOver && <span className="text-meta font-medium text-muted-ink whitespace-nowrap" title={`Carried over from ${dayLabel(r.day)}`}>{dayLabel(r.day).replace(/^\w+\s/, '')}</span>}
        </div>
        <span className="flex-none"><StatusBadge tone={tone?.pill ?? st.tone} size="sm">{pillLabel}</StatusBadge></span>
      </div>

      {r.external ? (
        <CardLine icon="Users" className="text-muted-ink"><span className="text-ink">{r.external.clientName ?? 'No client name'}</span>{r.external.clientPhone && <span>{r.external.clientPhone}</span>}</CardLine>
      ) : <>
        <div className="flex flex-col gap-0.5 min-w-0">
          <CardLine icon="Users" className="text-muted-ink">
            {r.previous ? <>
              <GuestName name={r.previous.guestName} /><OwnStayMark stay={r.previous} />
              <span className="whitespace-nowrap">Checkout by <b className="text-ink [font-variant-numeric:tabular-nums]">{r.previous.checkOutTime}</b></span>
              {r.previous.lateCheckOut && <LateBadge unpaid={r.previous.lateCheckOutUnpaid} />}
            </> : <span>No guest leaving</span>}
          </CardLine>
          {rowT === 'overdue' && <div className={cx(CARD_NOTE, 'text-danger font-medium')}>Checkout time passed.</div>}
          {r.guestOut && (
            <div className={cx(CARD_NOTE, 'text-muted-ink')}>
              {!r.guestLeftAt ? 'Guest out' : r.guestLeftAuto ? `Guest out · ${autoLabel(r)}` : `Left at ${hm(r.guestLeftAt)}`}
              {mayTick && <> · <button type="button" disabled={busy} onClick={stop(onUndoLeft)} onKeyDown={e => e.stopPropagation()}
                className="p-0 bg-transparent border-0 underline cursor-pointer text-muted-ink [font-family:inherit] [font-size:inherit] disabled:opacity-50">Undo</button></>}
            </div>
          )}
        </div>
        <CardLine icon="LogIn" className={cx(r.next && r.status !== 'done' ? 'text-danger font-medium' : 'text-muted-ink')}>
          {r.next ? <>
            <span>Next guest arrives {arrives} <CheckInTime time={r.next.checkInTime} saving={savingIn} onSave={r.next.reservationId && r.status !== 'done' ? onCheckIn : undefined} /></span>
            {r.next.earlyCheckIn && <StatusBadge tone="warning" size="sm">Early check-in</StatusBadge>}
            <span className="text-meta font-normal whitespace-nowrap"><TimeLeft at={r.next.checkInAt} now={now} done={r.status === 'done'} /></span>
          </> : <span>No check-in {arrives}<LaterNote later={r.nextLater} /></span>}
        </CardLine>
      </>}

      <div className="mt-auto flex items-center gap-2 min-w-0 pt-0.5">
        <CleanerChip r={r} cleaners={cleaners} assigning={assigning} onAssign={onAssign} />
        {meta && <span className="ml-auto min-w-0 truncate text-meta text-muted-ink">{meta}</span>}
      </div>

      {/* One slot of the same height on every card, button or not, so the cleaner rows of a grid row line up. */}
      <div className="min-h-[var(--control-height-sm)] flex items-center">
        {r.status === 'done'
          ? <span className="text-meta text-muted-ink">{r.completedAt ? `Done ${hm(r.completedAt)}` : 'Done'}{files > 0 ? ` · ${files} ${files === 1 ? 'photo' : 'photos'}` : ''}</span>
          : mayTick && !r.guestOut && <Button size="sm" variant="danger" className="w-full" loading={busy} onClick={stop(onGuestLeft)}>Guest has left</Button>}
      </div>
    </div>
  );
}

/** A checkout with no cleaning job yet, drawn with the same rows as a job card. */
function DepartureCard({ d, now, future, busy, savingIn, onGuestLeft, onCheckIn, onPlan }: {
  d: Departure; now: number; future: boolean; busy: { left: boolean; plan: boolean }; savingIn: boolean;
  onGuestLeft: () => void; onCheckIn: (time: string) => void; onPlan: () => void;
}) {
  return (
    <div className={cx(CARD, 'bg-card border-danger-line')}>
      <div className="flex items-start gap-3 min-w-0">
        <b className={cx(CARD_TITLE, 'min-w-0 flex-1')}>{d.unitNumber}</b>
        <span className="flex-none"><StatusBadge tone="critical" size="sm">No cleaning job</StatusBadge></span>
      </div>
      <CardLine icon="Users" className="text-muted-ink">
        <GuestName name={d.guestName} /><OwnStayMark stay={d} />
        <span className="whitespace-nowrap">Checkout by <b className="text-ink [font-variant-numeric:tabular-nums]">{d.checkOutTime}</b></span>
        {d.lateCheckOut && <LateBadge unpaid={d.lateCheckOutUnpaid} />}
        {d.state === 'checked_out' && <StatusBadge tone="gold" size="sm">Out</StatusBadge>}
      </CardLine>
      <CardLine icon="LogIn" className={d.next ? 'text-danger font-medium' : 'text-muted-ink'}>
        {d.next ? <>
          <span>Next guest arrives today <CheckInTime time={d.next.checkInTime} saving={savingIn} onSave={d.next.reservationId ? onCheckIn : undefined} /></span>
          <span className="text-meta font-normal whitespace-nowrap"><TimeLeft at={d.next.checkInAt} now={now} /></span>
        </> : <span>No check-in today<LaterNote later={d.nextLater} /></span>}
      </CardLine>
      <div className="mt-auto pt-0.5 flex items-center gap-2">
        <Button size="sm" variant="primary" className="flex-1" loading={busy.plan} onClick={onPlan}>Plan cleaning</Button>
        {d.state !== 'checked_out' && !future && <Button size="sm" variant="danger" className="flex-1" loading={busy.left} onClick={onGuestLeft}>Guest has left</Button>}
      </div>
    </div>
  );
}

/** Red: the checkout time has passed and nobody ticked the guest out. Yellow: the guest is out, the clean not finished. */
const rowTone = (r: Row, now: number): CleanRowTone =>
  cleanRowTone({ day: r.day, status: r.status, guestOut: r.guestOut, checkOutTime: r.previous?.checkOutTime ?? null }, now);
const OVERDUE_NOTE = 'Checkout time passed. Tick when the guest has left.';

/** Phone status words: the tick on the card already says the guest is out. */
const PHONE_STATUS: Record<string, string> = { ready: 'Ready to clean', done: 'Done' };

const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]!.toUpperCase()).join('');

/** The cleaner's order (lib/cleanOrder): the arrival on the job's day, else the next one on a later day; a guest not out
 *  yet (and no cleaner started) waits below, by the checkout time. */
const rowOrder = (r: Row): CleanOrderInput => ({
  checkIn: r.next?.checkInTime ?? r.nextLater?.checkInTime ?? null, checkInDay: r.next ? r.day : r.nextLater?.day ?? null, day: r.day,
  guestIn: !!r.previous && !r.guestOut && r.status !== 'cleaning' && r.status !== 'done', checkOut: r.previous?.checkOutTime ?? null,
  done: r.status === 'done', building: buildingName(r.propertyName), unit: r.unitNumber,
});
const departureOrder = (d: Departure, day: string): CleanOrderInput => ({
  checkIn: d.next?.checkInTime ?? d.nextLater?.checkInTime ?? null, checkInDay: d.next ? day : d.nextLater?.day ?? null, day,
  guestIn: d.state !== 'checked_out', checkOut: d.checkOutTime,
  building: buildingName(d.propertyName), unit: d.unitNumber,
});
/** "Auto at 11:00" or "Auto at 13:00 (late checkout)": the system marked the guest out at the checkout time (lib/guestLeft). */
const autoLabel = (r: Row) => `Auto at ${hm(r.guestLeftAt)}${r.previous?.lateCheckOut ? ' (late checkout)' : ''}`;
/** "4 Nov" from a day. */
const shortDay = (day: string) => dayLabel(day).replace(/^\w+\s/, '');

/** A guest's name on one line, cut short with the full name on hover, so long names no longer break the card's lines. */
function GuestName({ name, className }: { name: string; className?: string }) {
  return <span dir="auto" title={name} className={cx('min-w-0 max-w-full truncate text-ink', className)}>{name}</span>;
}
/** Beside the name of an owner staying in their own unit, unless the name already says so: that clean is charged apart. */
function OwnStayMark({ stay }: { stay: Pick<Guest, 'channel' | 'guestName'> }) {
  return stay.channel === OWNER_STAY && stay.guestName !== 'Owner stay' ? <span className="flex-none"><StatusBadge tone="neutral" size="sm">Owner stay</StatusBadge></span> : null;
}
/** The late checkout badge; a request not yet paid says so on hover. */
function LateBadge({ unpaid }: { unpaid?: boolean }) {
  return <span className="flex-none" title={unpaid ? 'Requested, not paid yet. The cleaning job already goes by this time.' : undefined}><StatusBadge tone="warning" size="sm">Late checkout</StatusBadge></span>;
}
/** " · next guest 4 Nov 15:00" after "No check-in today". */
function LaterNote({ later }: { later?: LaterArrival | null }) {
  if (!later) return null;
  return <span className="font-normal"> · next guest <span className="whitespace-nowrap">{shortDay(later.day)} <b className="[font-variant-numeric:tabular-nums]">{later.checkInTime}</b></span></span>;
}

/** One job on a phone (components/ops/PhoneJobCard, the same card the cleaners' portal shows): unit and status, the
 *  building and its cleaner, then the checkout and check-in times. The checkout shows when the guest really left. */
function PhoneCleanCard({ r, now, active, busy, onSelect, onGuestLeft, onUndoLeft, picked, onPick }: {
  r: Row; now: number; active: boolean; busy: boolean; onSelect: () => void; onGuestLeft: () => void; onUndoLeft: () => void;
  picked?: boolean; onPick?: (on: boolean) => void;
}) {
  const st = statusOf('cleaning', r.status);
  const mayTick = !!r.previous && r.status !== 'done' && r.status !== 'cleaning' && r.day <= mytDay(0);
  const names = r.cleaners.length ? r.cleaners.map(c => c.name) : r.assigneeName ? [r.assigneeName] : [];
  const tone = rowTone(r, now);
  const left = r.guestOut && r.guestLeftAt ? hm(r.guestLeftAt) : null;
  return (
    <PhoneJobCard title={r.external ? r.external.address : r.unitNumber} active={active} tone={tone} onSelect={onSelect}
      building={r.external ? [r.external.clientName, r.external.clientPhone].filter(Boolean).join(' · ') || 'No client name' : undefined}
      lead={onPick && (
        <input type="checkbox" checked={!!picked} onChange={e => onPick(e.target.checked)} onClick={e => e.stopPropagation()} onKeyDown={e => e.stopPropagation()}
          aria-label={`Select ${r.unitNumber}, ${dayLabel(r.day)}`} className="flex-none w-4 h-4 m-0 accent-[var(--color-brand-black)] cursor-pointer" />
      )}
      badges={<>
        {r.carriedOver && <span className="min-w-0 flex"><StatusBadge tone="warning" size="sm" title={`Carried over from ${dayLabel(r.day)}`}>{dayLabel(r.day).replace(/^\w+\s/, '')}</StatusBadge></span>}
      </>}
      status={<><StatusBadge tone={st.tone} size="sm">{PHONE_STATUS[r.status] ?? st.label}</StatusBadge>
        {mayTick && <GuestOutTick out={r.guestOut} busy={busy} onTick={r.guestOut ? onUndoLeft : onGuestLeft} small />}</>}
      right={<span className="flex items-center" title={names.join(', ') || undefined}>
        {names.length ? <>
          {names.slice(0, 2).map((n, i) => (
            <span key={i} aria-hidden className={cx('w-6 h-6 rounded-full grid place-items-center bg-muted text-ink text-caption font-semibold border-2 border-solid border-card', i > 0 && '-ml-1.5')}>{initials(n)}</span>
          ))}
          {names.length > 2 && <span aria-hidden className="ml-1 font-semibold">+{names.length - 2}</span>}
          {names.length === 1 && <span aria-hidden className="ml-1.5 max-w-[96px] truncate text-ink">{names[0]!.split(/\s+/)[0]}</span>}
          <span className="sr-only">{names.join(', ')}</span>
        </> : r.status !== 'unassigned' && <span className="text-danger font-medium">Unassigned</span>}
      </span>}
      out={r.external ? undefined : r.previous
        ? <PhoneStayTime label="Out" time={left ?? r.previous.checkOutTime} actual={r.guestOut && !mayTick}
            actualLabel={r.guestLeftAuto ? autoLabel(r) : 'Guest has left'}
            aside={r.previous.lateCheckOut && <span className="text-meta text-warning font-medium whitespace-nowrap" title="Late checkout">Late</span>} />
        : <PhoneStayTime label="No guest leaving" />}
      arrive={r.external ? undefined : r.next
        ? <PhoneStayTime label="In" time={r.next.checkInTime} aside={r.status !== 'done' && <span className="text-meta whitespace-nowrap"><TimeLeft at={r.next.checkInAt} now={now} /></span>} />
        : r.nextLater ? <PhoneStayTime label="Next in" time={`${shortDay(r.nextLater.day)} ${r.nextLater.checkInTime}`} />
        : <PhoneStayTime label="No check-in" />}
      note={tone === 'overdue' ? <span className="text-meta text-danger font-medium">{OVERDUE_NOTE}</span> : undefined} />
  );
}

/** A checkout with no cleaning job yet, on a phone: the same card, with its two buttons. */
function PhoneDepartureCard({ d, now, future, busy, onGuestLeft, onPlan }: {
  d: Departure; now: number; future: boolean; busy: { left: boolean; plan: boolean }; onGuestLeft: () => void; onPlan: () => void;
}) {
  const out = d.state === 'checked_out';
  return (
    <PhoneJobCard title={d.unitNumber}
      status={<StatusBadge tone="critical" size="sm">No cleaning job</StatusBadge>}
      out={<PhoneStayTime label="Out" time={d.checkOutTime} actual={out} actualLabel="Guest has left" />}
      arrive={d.next ? <PhoneStayTime label="In" time={d.next.checkInTime} aside={<span className="text-meta whitespace-nowrap"><TimeLeft at={d.next.checkInAt} now={now} /></span>} />
        : d.nextLater ? <PhoneStayTime label="Next in" time={`${shortDay(d.nextLater.day)} ${d.nextLater.checkInTime}`} />
        : <PhoneStayTime label="No check-in" />}
      note={<div className="flex items-center justify-end gap-2 pt-0.5">
        {!out && !future && <Button size="sm" variant="secondary" loading={busy.left} onClick={onGuestLeft}>Guest left</Button>}
        <Button size="sm" variant="primary" loading={busy.plan} onClick={onPlan}>Plan cleaning</Button>
      </div>} />
  );
}

/** The "guest has checked out" tick: one tap marks them out, a second tap takes it back (until the clean starts). */
function GuestOutTick({ out, busy, onTick, small }: { out: boolean; busy: boolean; onTick: () => void; small?: boolean }) {
  return (
    <button type="button" role="checkbox" aria-checked={out} aria-label={out ? 'Guest is out. Tap to undo.' : 'Mark the guest as checked out'} disabled={busy}
      title={out ? 'Guest is out. Tap to undo.' : 'Guest has checked out'}
      onClick={e => { e.stopPropagation(); onTick(); }} onKeyDown={e => e.stopPropagation()}
      className={cx('flex-none grid place-items-center', small ? 'w-6 h-6 -my-0.5 ml-0.5' : 'w-7 h-7 -my-1', 'rounded-control border border-solid cursor-pointer disabled:opacity-50',
        out ? 'bg-black border-black text-white' : 'bg-card border-line text-transparent hover:border-ink hover:text-muted-ink')}>
      <Icon name="Check" size="sm" />
    </button>
  );
}

/** The next guest's check-in time: tap it to change it right on the row (a time picker), which moves Time left. */
function CheckInTime({ time, saving, onSave }: { time: string; saving: boolean; onSave?: (time: string) => void }) {
  const [editing, setEditing] = useState(false);
  const [v, setV] = useState(time);
  useEffect(() => { setV(time); }, [time]);
  if (!onSave) return <b className="[font-variant-numeric:tabular-nums]">{time}</b>;
  if (!editing) {
    return (
      <button type="button" onClick={e => { e.stopPropagation(); setEditing(true); }} onKeyDown={e => e.stopPropagation()} disabled={saving} title="Change the check-in time"
        className="p-0 bg-transparent border-0 [border-bottom:1px_dashed_var(--color-muted-ink)] cursor-pointer font-bold text-ink [font-family:inherit] text-[length:inherit] [font-variant-numeric:tabular-nums]">
        {saving ? '...' : time}
      </button>
    );
  }
  const save = () => { setEditing(false); if (v && v !== time) onSave(v); };
  return (
    <span onClick={e => e.stopPropagation()} onKeyDown={e => { e.stopPropagation(); if (e.key === 'Enter') save(); if (e.key === 'Escape') { setV(time); setEditing(false); } }} className="inline-flex items-center gap-1 align-middle">
      <TimeField aria-label="Next check-in time" autoFocus value={v} onChange={setV} className={cx(INPUT, 'h-8 w-[110px] px-2')} />
      <button type="button" onClick={save} aria-label="Save the check-in time" className="hit-target h-8 w-8 grid place-items-center rounded-control border border-solid border-black bg-black text-white cursor-pointer"><Icon name="Check" size="sm" /></button>
    </span>
  );
}

/* ---------- the detail panel ---------- */

function CleanDetail({ row, now, onClose, onChanged, onGuestLeft, onCheckIn, savingIn }: {
  row: Row; now: number; onClose: () => void; onChanged: () => void; onGuestLeft: () => void; onCheckIn: (time: string) => void; savingIn: boolean;
}) {
  const toast = useToast();
  const { data, reload, error } = useApi<Detail>(`/housekeeping/tasks/${row.id}`);
  const { cleaners } = useCleaners(true);
  const [revealed, setRevealed] = useState<Record<string, string>>({});
  const [damage, setDamage] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const { user } = useSession();
  // A finished job only for management: its charge to the unit and the cleaner's pay go with it.
  const isDone = row.status === 'done';
  const canDeleteJob = mayRun(user, 'cleaning') && (!isDone || user?.role === 'management');
  const isCleanStarted = !isDone && (!!row.startedAt || row.state === 'in_progress');
  const openAdd = useRef<(() => void) | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const refresh = useCallback(() => { reload(); onChanged(); }, [reload, onChanged]);
  async function act(key: string, fn: () => Promise<unknown>, ok: string, body?: string) {
    setBusy(key);
    try { await fn(); toast({ tone: 'success', title: ok, body }); refresh(); return true; }
    catch (e) { toast({ tone: 'critical', title: 'Not saved.', body: errorMessage(e, 'Try again in a moment.') }); return false; }
    finally { setBusy(null); }
  }
  // What was just picked shows at once; the board can take a while to come back on a busy day.
  const [picked, setPicked] = useState<{ kind?: string }>({});
  useEffect(() => { setPicked({}); }, [row.kind]);
  // The cleaners on the job, in order: what was just saved shows at once, the board's answer replaces it.
  const rowTeam = row.cleaners.map(c => c.cleanerId).filter((x): x is string => !!x);
  const [team, setTeam] = useState<string[] | null>(null);
  useEffect(() => { setTeam(null); }, [rowTeam.join('|')]); // eslint-disable-line react-hooks/exhaustive-deps
  const shownTeam = team ?? rowTeam;
  const teamNames: Record<string, string> = Object.fromEntries(row.cleaners.filter(c => c.cleanerId).map(c => [c.cleanerId!, c.name]));
  function saveTeam(ids: string[]) {
    setTeam(ids);
    void act('assign', () => api.post(`/housekeeping/tasks/${row.id}/assign`, { cleanerIds: ids, force: true }),
      ids.length > 1 ? `${ids.length} cleaners on this job.` : ids.length ? 'Cleaner assigned.' : 'Cleaner taken off.')
      .then(ok => { if (!ok) setTeam(null); });
  }
  async function reveal(id: string) {
    try { const r = await api.get<{ secret: string }>(`/access-credentials/${id}?reveal=true`); setRevealed(x => ({ ...x, [id]: r.secret || '(no code set)' })); }
    catch (e) { toast({ tone: 'critical', title: 'Code not shown.', body: errorMessage(e, 'Try again.') }); }
  }
  // Show again fetches again, so every look at the code stays in the audit log.
  const hide = (id: string) => setRevealed(({ [id]: _, ...rest }) => rest);

  const done = row.state === 'resolved';
  const st = statusOf('cleaning', row.status);
  // Only After files are proof of work; a Before photo never unlocks Mark complete (owner, 2 Nov 2026).
  const files = data ? stageCounts(data.media).after : row.photoCount + row.videoCount;
  const used = row.startedAt ? (Date.parse(row.completedAt ?? new Date(now).toISOString()) - Date.parse(row.startedAt)) / 60000 : null;
  const unitLabel = `${buildingName(row.propertyName)} ${row.unitNumber}`;
  const kind = picked.kind ?? row.kind;
  const kindName = KIND_NAME[kind] ?? 'Basic clean';
  const cleanerName = shownTeam.length ? shownTeam.map(id => teamNames[id] ?? cleaners.find(c => c.id === id)?.name ?? 'Cleaner').join(', ') : row.assigneeName;
  const size = sizeLine(data?.unit?.size ?? row.unit?.size, data?.unit?.layout ?? row.unit?.layout);
  const origin = data?.createdAt ? {
    at: data.createdAt,
    label: row.previous ? `Cleaning job created for ${row.previous.guestName}'s checkout` : 'Cleaning job created',
  } : undefined;

  return (
    <div className="ops-detail flex flex-col gap-4 p-5 text-copy">
      <div className="sticky top-0 z-[2] -mx-5 -mt-5 px-5 pt-4 pb-4 bg-black text-white flex items-start gap-3">
        <div className="flex-1 min-w-0 flex flex-col gap-1">
          <div className="text-caption font-semibold tracking-[0.12em] uppercase text-gold">{buildingName(row.propertyName)}</div>
          <div className="text-title leading-tight font-semibold"><span className="font-mono">{row.unitNumber}</span> · {kindName}</div>
          {size && <div className="text-meta text-on-dark">{size}</div>}
          <div className="mt-1 flex items-center gap-2 flex-wrap">
            <StatusBadge tone={st.tone}>{done && row.completedAt ? `Done ${hm(row.completedAt)}` : st.label}</StatusBadge>
            {row.startedAt && <span className="text-meta text-on-dark">Started {hm(row.startedAt)}{used != null ? ` · ${done ? 'took' : 'so far'} ${minutesLabel(used)}` : ''}</span>}
          </div>
        </div>
        <span className="[&_button]:text-white [&_button]:border-charcoal [&_button]:bg-transparent"><CloseButton onClick={onClose} className="max-md:w-11 max-md:h-11" /></span>
      </div>
      {error && <StaleBanner message={error} onRetry={reload} />}

      {done ? (
        <KeyFacts items={[[shownTeam.length > 1 ? 'Cleaners' : 'Cleaner', cleanerName ?? 'Not recorded'], ['Type', kindName]]} />
      ) : (
        <section className="flex flex-col gap-2.5">
          <FormRow label={shownTeam.length > 1 ? 'Cleaners' : 'Cleaner'} hint={!shownTeam.length && row.assigneeName ? `Now with ${row.assigneeName}, who is not on the cleaner roster.` : undefined}>
            <CleanerChips cleaners={cleaners} value={shownTeam} names={teamNames} onChange={saveTeam} disabled={busy === 'assign'} required />
          </FormRow>
          <ChoiceChips<string> label="Type" value={kind} disabled={busy === 'kind'}
            options={[{ value: 'turnover', label: 'Basic clean (BC)' }, { value: 'deep_clean', label: 'Deep clean (DC)' }, ...(row.kind === 'light_clean' ? [{ value: 'light_clean', label: 'Light clean' }] : [])]}
            onChange={v => { if (v === kind) return; setPicked(p => ({ ...p, kind: v })); void act('kind', () => api.patch(`/housekeeping/tasks/${row.id}`, { kind: v, title: cleanTitle(v, row.title) }), 'Cleaning type changed.').then(ok => { if (!ok) setPicked(p => ({ ...p, kind: undefined })); }); }} />
        </section>
      )}

      {row.external ? (
        <div className="rounded-control bg-muted p-2.5 flex flex-col gap-0.5">
          <span className="text-meta text-muted-ink">External job</span>
          <b>{row.external.address}</b>
          {(row.external.clientName || row.external.clientPhone) && <span>{[row.external.clientName, row.external.clientPhone].filter(Boolean).join(' · ')}</span>}
          <span className="text-meta text-muted-ink">Not one of our units: it counts in the cleaner's pay and never reaches a unit's costs or an owner statement.</span>
        </div>
      ) : (
      <div className="grid grid-cols-2 gap-2.5">
        <div className="rounded-control bg-muted p-2.5 flex flex-col gap-0.5 min-w-0">
          <span className="text-meta text-muted-ink">Leaving</span>
          {row.previous ? <><b className="[font-variant-numeric:tabular-nums]">{row.previous.checkOutTime}</b><GuestName name={row.previous.guestName} />
            <OwnStayMark stay={row.previous} />
            {row.previous.lateCheckOut && <span className="text-meta text-warning">{row.previous.lateCheckOutUnpaid ? 'Late checkout, not paid yet' : 'Late checkout'}</span>}
            {row.guestOut ? <span className="text-meta text-gold-ink font-medium">{row.guestLeftAuto ? `Guest out · ${autoLabel(row)}` : `Guest out${row.guestLeftAt ? ` at ${hm(row.guestLeftAt)}` : ''}`}</span>
              : !done && row.day <= mytDay(0) && <Button size="sm" variant="secondary" className="mt-1 self-start" onClick={onGuestLeft}>Guest left</Button>}</>
            : <span className="text-muted-ink">No departing guest</span>}
        </div>
        <div className="rounded-control bg-gold-tint p-2.5 flex flex-col gap-0.5 min-w-0">
          <span className="text-meta text-muted-ink">Arriving</span>
          {row.next ? <><span><CheckInTime time={row.next.checkInTime} saving={savingIn} onSave={row.next.reservationId && !done ? onCheckIn : undefined} /></span>
            <GuestName name={row.next.guestName} />
            {row.next.guests > 0 && <span className="text-meta text-muted-ink">{row.next.guests} {row.next.guests === 1 ? 'guest' : 'guests'}</span>}
            {row.next.earlyCheckIn && <span className="text-meta text-warning">Early check-in</span>}
            <span className="text-meta">Time left <TimeLeft at={row.next.checkInAt} now={now} done={done} /></span></>
            : <span className="text-muted-ink">No check-in{row.nextLater ? <><br />Next guest {shortDay(row.nextLater.day)} <b className="text-ink">{row.nextLater.checkInTime}</b></> : null}</span>}
        </div>
      </div>
      )}
      {/* The departing guest asks to stay later: the request, its price and remark, then Guest paid moves the checkout. */}
      {!row.external && row.previous && !done && <LateCheckoutBlock reservationId={row.previous.reservationId} onChanged={onChanged} />}

      <div className="flex flex-col gap-2">
        {data ? <CleanProof taskId={row.id} unitLabel={unitLabel} media={data.media} done={done} onUploaded={refresh} openAddRef={openAdd}
            addAfterElsewhere={row.state === 'in_progress' && files === 0}
            hint={!done && files === 0 ? undefined
              : <PhotosPdfButton items={[...data.media].sort((a, b) => Number(stageOf(a) === 'after') - Number(stageOf(b) === 'after'))} title={unitLabel}
                sub={`Cleaning (${KIND_LABEL[row.kind] ?? row.kind}) for ${dayLabel(row.day)}`} fileStem={unitLabel} label={m => (stageOf(m) === 'before' ? 'Before' : 'After')} />}
            words={{ title: 'Proof of work', beforeOrAfter: 'Before or after the clean', before: 'Before', after: 'After', addBefore: 'Add Before photos', addAfter: 'Add After photos',
              noBefore: 'No Before photo. Optional.', noAfter: 'No After photo yet.' }} />
          : <><AttachmentLabel title="Proof of work" count={files} /><Skeleton height={84} /></>}
        {done && row.completedAt && (
          <span className="text-meta text-muted-ink">Marked complete {stamp(row.completedAt)}{data?.completedBy ? ` by ${data.completedBy}` : ''}.</span>
        )}
      </div>

      {/* Phones: the main action is pinned to the bottom of the sheet (the last item, stuck there), since the sheet
          runs well past one screen. */}
      {!done && (
        <div className="flex flex-col gap-2 max-md:order-last max-md:sticky max-md:bottom-0 max-md:z-[2] max-md:-mx-5 max-md:-mb-5 max-md:px-5 max-md:pt-3 max-md:pb-[calc(12px+env(safe-area-inset-bottom))] max-md:bg-card max-md:[border-top:1px_solid_var(--color-line)]">
        <div className="grid grid-flow-col auto-cols-fr gap-3">
          {row.state !== 'in_progress' && (
            // One black button, the next step: Start until the clean is under way, then a photo, then Mark complete.
            <Button variant="primary" icon={<Icon name="Play" size="sm" />} loading={busy === 'start'}
              disabled={!!row.previous && !row.guestOut} disabledReason="Tick Guest has left first. The guest may still be in the unit." onClick={() => void act('start', () => api.post(`/housekeeping/tasks/${row.id}/start`, {}), 'Cleaning job started.')}>Start</Button>
          )}
          {row.state === 'in_progress' && files === 0 && (
            <Button variant="primary" icon={<Icon name="ImagePlus" size="sm" />} onClick={() => openAdd.current?.()}>Add After photos</Button>
          )}
          <Button variant={row.state === 'in_progress' && files > 0 ? 'primary' : 'outline'} icon={<Icon name="Check" size="sm" />} loading={busy === 'complete'} disabled={files === 0} disabledReason="Add at least one After photo or video first."
            onClick={() => void act('complete', async () => {
              const r = await api.post<{ cost: { amount: number; created: boolean; reason: string | null } | null }>(`/tasks/${row.id}/complete`, { photoIds: [] });
              if (r.cost && !r.cost.created && r.cost.reason && r.cost.reason !== 'already charged') toast({ tone: 'info', title: 'Cost not added.', body: `Not charged to the unit: ${r.cost.reason}.` });
            }, 'Cleaning job complete.', `${unitLabel} is ready.`)}>
            Mark complete
          </Button>
        </div>
        {/* Why Mark complete is grey, under it, not as small print beside the photos (walk W7-29). */}
        {files === 0 && <span className="text-meta text-muted-ink">Mark complete needs at least 1 After photo or video.</span>}
        </div>
      )}
      {data?.cost && <CleanAmount taskId={row.id} cost={data.cost} external={!!row.external} done={done} kindName={kindName} onSaved={refresh} />}
      {data?.cost && (
        <section className="flex flex-col gap-2">
          <h3 className="m-0 text-meta font-bold uppercase tracking-[0.12em] text-ink-2">Cost and profit</h3>
          <JobMoneyPanel kind="cleaning" jobId={row.id} unitId={row.unitId ?? null} onChanged={refresh} />
        </section>
      )}

      {!row.external && <section className="flex flex-col gap-2">
        <h3 className="m-0 text-meta font-bold uppercase tracking-[0.12em] text-ink-2">Door access</h3>
        {!data ? <Skeleton height={36} /> : data.access.length === 0 ? <span className="text-muted-ink">No access details on this unit. Add them on the unit's Access tab.</span>
          : data.access.map(a => (
            <div key={a.id} className="rounded-control bg-muted p-2.5 flex flex-col gap-1">
              <div className="flex items-center gap-2">
                <span className="flex-1 font-medium">{a.label}</span>
                {a.hasCode && (revealed[a.id] ? <span className="font-mono text-heading">{revealed[a.id]}</span> : a.masked && <span className="font-mono text-muted-ink">{a.masked}</span>)}
                {a.hasCode && data.mayReveal && <button type="button" onClick={() => revealed[a.id] ? hide(a.id) : void reveal(a.id)} className="text-gold-ink font-medium cursor-pointer underline-offset-2 hover:underline bg-transparent border-0 p-0 max-md:min-h-11 max-md:min-w-11 max-md:-my-2.5 [font-family:inherit]">{revealed[a.id] ? 'Hide' : 'Show'}</button>}
              </div>
              {/* The note is free text and often repeats the code, so it stays behind Show with it. Without the right to
                  reveal it shows as before: the server sends it to every role, cleaners included, as their way in. */}
              {(!a.hasCode || !data.mayReveal || revealed[a.id]) && <span className="text-meta text-muted-ink">{a.instruction}</span>}
            </div>
          ))}
        {data && !data.mayReveal && data.access.some(a => a.hasCode) && <span className="text-meta text-muted-ink">Codes are shown to operations managers and management only.</span>}
        {data?.parking && <span className="text-meta"><span className="text-muted-ink">Car park:</span> {data.parking}</span>}
      </section>}

      {data && data.damage.length > 0 && (
        <section className="flex flex-col gap-1">
          <h3 className="m-0 text-meta font-bold uppercase tracking-[0.12em] text-ink-2">Damage reported</h3>
          {data.damage.map(d => <Link key={d.id} to={`/operations/maintenance?id=${d.id}`} className="text-gold-ink">{d.title} · {stamp(d.reportedAt)}</Link>)}
        </section>
      )}
      {!row.external && <Button variant="danger" icon={<Icon name="TriangleAlert" size="sm" />} onClick={() => setDamage(true)}>Report damage</Button>}
      {canDeleteJob && <Button variant="secondary" icon={<Icon name="Trash2" size="sm" />} onClick={() => setIsDeleting(true)}
        disabled={isCleanStarted} disabledReason="A cleaner started it. Mark it done instead.">Delete job</Button>}
      {canDeleteJob && isCleanStarted && <span className="text-meta text-muted-ink -mt-2">A cleaner started it. Mark it done instead.</span>}

      <PhoneHistory>
        <section className="rounded-card border border-solid border-line overflow-hidden">
          <div className="py-2.5 px-4 [border-bottom:1px_solid_var(--color-line-soft)] flex items-center gap-2 text-copy font-semibold"><Icon name="History" size="sm" />History</div>
          <RecordHistory entity="tasks" id={row.id} also={data?.reservationId ? [['reservations', data.reservationId]] : undefined} alsoActions={['reservation.status']}
            bare pageSize={10} refreshKey={data} origin={origin} />
        </section>
      </PhoneHistory>

      {damage && row.unitId && (
        <ReportDamageModal unitId={row.unitId} unitLabel={unitLabel} taskId={row.id} onClose={() => setDamage(false)}
          onDone={() => { setDamage(false); toast({ tone: 'success', title: 'Damage reported.', body: 'It is on the Maintenance page. With nobody named to do it, it waits under Waiting for office.' }); refresh(); }} />
      )}
      {isDeleting && (
        <DeleteCleansModal jobs={[boardJob(row)]} onClose={() => setIsDeleting(false)}
          onDone={({ title, body, tone, deleted }) => { setIsDeleting(false); toast({ tone, title, body }); if (deleted) { onClose(); onChanged(); } else refresh(); }} />
      )}
    </div>
  );
}

/** The clean's amount: what it is charged (the cleaning fee on the unit's costs, or the external job's price) and what the
 *  cleaner is paid. The office may type its own figure until the clean is charged. Paid by (migration 0455; chew, 8 Dec
 *  2026): the owner, on the owner statement as before, or the company, whose charge stays on the unit's costs as the
 *  record and off the owner statement; chosen before or after the clean is done. After the owner's own stay it is no
 *  choice: that record, and the owner is charged apart (src/lib/cleanPayer.ts payerFor). */
function CleanAmount({ taskId, cost, external, done, kindName, onSaved }: {
  taskId: string; cost: NonNullable<Detail['cost']>; external: boolean; done: boolean; kindName: string; onSaved: () => void;
}) {
  const toast = useToast();
  const [editing, setEditing] = useState(false);
  const [sen, setSen] = useState<number | null>(cost.amount);
  const [busy, setBusy] = useState(false);
  const [paying, setPaying] = useState(false);
  const notSet = cost.priceSet === false;
  const payer = !external && cost.payer?.ready ? cost.payer : null;
  const company = payer?.chargeTo === 'the_conts';
  async function save() {
    if (external && sen == null) { toast({ tone: 'critical', title: 'An external job needs its amount.' }); return; }
    setBusy(true);
    try { await api.patch(`/housekeeping/tasks/${taskId}`, { amount: sen }); toast({ tone: 'success', title: 'Amount saved.' }); setEditing(false); onSaved(); }
    catch (e) { toast({ tone: 'critical', title: 'Not saved.', body: errorMessage(e, 'Try again in a moment.') }); }
    finally { setBusy(false); }
  }
  async function pay(chargeTo: CleanPayer) {
    if (!payer || chargeTo === payer.chargeTo) return;
    setPaying(true);
    try {
      const r = await api.patch<{ notice?: string | null }>(`/housekeeping/tasks/${taskId}`, { chargeTo });
      toast({ tone: r?.notice ? 'info' : 'success', title: `Paid by: ${CLEAN_PAYER_LABEL[chargeTo]}.`, body: r?.notice ?? payerEffect(chargeTo, cost.charged, done) });
      onSaved();
    } catch (e) { toast({ tone: 'critical', title: 'Not saved.', body: errorMessage(e, 'Try again in a moment.') }); }
    finally { setPaying(false); }
  }
  const payerLocked = payer && payerLock(payer);
  return (
    <section className="rounded-control border border-solid border-line p-3 flex flex-col gap-1.5">
      <div className="flex items-baseline gap-2">
        <span className="flex-1 font-semibold">Amount</span>
        {!done && !cost.charged && !editing && <button type="button" onClick={() => { setSen(notSet ? null : cost.amount); setEditing(true); }} className="text-gold-ink font-medium cursor-pointer bg-transparent border-0 p-0 max-md:min-h-11 max-md:min-w-11 max-md:-my-2.5 [font-family:inherit]">Change</button>}
      </div>
      {editing ? (
        <div className="flex items-center gap-2">
          <MoneyInput className={cx(INPUT, 'flex-1')} valueSen={sen} onChangeSen={setSen} aria-label="Amount in RM" />
          <Button size="sm" variant="secondary" onClick={() => setEditing(false)} disabled={busy}>Cancel</Button>
          <Button size="sm" variant="primary" loading={busy} onClick={() => void save()}>Save</Button>
        </div>
      ) : notSet ? (
        <span className="text-warning">Price not set. {external ? '' : 'Set it in Cleaning > Prices, or type one here; until then the old cleaning rate is used.'}</span>
      ) : (
        <span className="text-heading tabular-nums">{rm(cost.amount)}</span>
      )}
      <span className="text-meta text-muted-ink">
        {external ? 'The price of this external job.'
          : company && payer.ownStay ? `${cost.charged ? 'Recorded on the unit' : 'Recorded on the unit when complete'}: ${kindName}.`
          : company ? `${cost.charged ? 'Recorded on the unit' : 'Recorded on the unit when complete'}, paid by the company: ${kindName}. Not on the owner statement.`
          : cost.charged ? `Charged to the unit: ${kindName}.` : `Charged to the unit when complete: ${kindName} (${COST_SOURCE[cost.source] ?? cost.source}).`}
        {cost.cleanerPay != null ? ` Internal cost ${rm(cost.cleanerPay)}.` : ''}
      </span>
      {payer && (payerLocked
        ? <div className="flex items-baseline gap-2 pt-1">
            <span className="flex-1 font-semibold">Paid by</span>
            <span>{payerLabel(payer.chargeTo, payer.ownStay)}</span>
          </div>
        : <div className="pt-1">
            <ChoiceChips<CleanPayer> label="Paid by" value={isCleanPayer(payer.chargeTo) ? payer.chargeTo : ''} disabled={paying}
              onChange={v => void pay(v)} options={CLEAN_PAYERS.map(p => ({ value: p, label: CLEAN_PAYER_LABEL[p] }))} />
          </div>)}
      {payer && payerLocked && <span className="text-meta text-muted-ink">{payerLocked}</span>}
    </section>
  );
}

/* ---------- dialogs ---------- */

function NewCleanModal({ date, onClose, onDone }: { date: string; onClose: () => void; onDone: (title?: string, body?: string, tone?: 'success' | 'warning') => void }) {
  const units = useUnitRoster();
  const { user } = useSession();
  // CS (operations staff) asks for the clean; Basic or Deep is the cleaning team's call (26 Oct 2026).
  const picksType = user?.role !== 'operations_staff';
  const canSeePay = maySee(user, 'cleaningPay');
  const canBill = mayWork(user, 'cleaningBilling');
  const [unitId, setUnitId] = useState('');
  const [day, setDay] = useState(date);
  const { cleaners } = useCleaners(true, day);
  const [kind, setKind] = useState('turnover');
  const [cleanerIds, setCleanerIds] = useState<string[]>([]);
  const [notes, setNotes] = useState('');
  const [address, setAddress] = useState('');
  const [client, setClient] = useState('');
  const [phone, setPhone] = useState('');
  const [amount, setAmount] = useState<number | null>(null);
  const [touchedAmount, setTouchedAmount] = useState(false);
  const [pay, setPay] = useState<number | null>(null);
  const [touchedPay, setTouchedPay] = useState(false);
  const [itemId, setItemId] = useState('');
  const [layout, setLayout] = useState('studio');
  // An outside job may be billed as it is added (chew, 26-27 Nov 2026): later on Outside billing, a new invoice, or added
  // to an invoice already made this month (paid or not).
  const [bill, setBill] = useState<'later' | 'new' | 'add'>('later');
  const [addTo, setAddTo] = useState('');
  const monthInvoices = useApi<{ invoices: { id: string; invoiceNo: string; customerName: string; totalSen: number; status: string; lump: boolean }[] }>(unitId === EXTERNAL && canBill ? `/housekeeping/cleaning-invoices?month=${day.slice(0, 7)}` : null);
  const openInvoices = (monthInvoices.data?.invoices ?? []).filter(i => i.status !== 'CANCELLED');
  const sameClient = (n: string) => n.trim().replace(/\s+/g, ' ').toLowerCase();
  const pickedInvoice = openInvoices.find(i => i.id === addTo) ?? openInvoices.find(i => client.trim() && sameClient(i.customerName) === sameClient(client)) ?? openInvoices[0];
  const billNew = bill === 'new' && !!amount;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ unit?: string; address?: string; amount?: string; client?: string; form?: string }>({});
  const external = unitId === EXTERNAL;
  // The job is priced from Service prices: the item for the clean type (or another one picked, or Other with typed
  // amounts), at the unit's layout, its own figures first. Both amounts can be typed over.
  const service = useApi<{ ready: boolean; layouts: string[]; items: { id: string; code: string; name: string; active: boolean; cleanKind: string | null; byLayout: boolean; current: Record<string, { ownerPrice: number | null; internalCost: number | null }> }[] }>('/operations/service-prices?domain=cleaning');
  const items = (service.data?.items ?? []).filter(i => i.active);
  const ready = !!service.data?.ready;
  const prices = useApi<{ ready: boolean; rows: { unitId: string; layout: string; prices: Record<string, { externalCharge: number | null; internalCost: number | null }> }[] }>('/housekeeping/unit-prices');
  const unitRow = !external && unitId ? prices.data?.rows.find(r => r.unitId === unitId) : undefined;
  const forKind = items.find(i => i.cleanKind === kind);
  const item = itemId === 'other' ? null : items.find(i => i.id === itemId) ?? forKind ?? null;
  useEffect(() => { setItemId(''); }, [kind]);
  const at = item ? item.current[item.byLayout ? (external ? layout : unitRow?.layout ?? 'other') : 'all'] ?? item.current.no_beds : undefined;
  const fromUnit = !external && item && item.id === forKind?.id ? unitRow?.prices[kind] : undefined;
  const suggested = itemId === 'other' ? null : fromUnit?.externalCharge ?? at?.ownerPrice ?? (ready ? null : unitRow?.prices[kind]?.externalCharge ?? null);
  const suggestedPay = itemId === 'other' ? null : fromUnit?.internalCost ?? at?.internalCost ?? null;
  useEffect(() => { if (!touchedAmount) setAmount(suggested); }, [unitId, kind, itemId, layout, suggested]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!touchedPay) setPay(suggestedPay); }, [unitId, kind, itemId, layout, suggestedPay]); // eslint-disable-line react-hooks/exhaustive-deps
  async function save() {
    const bad = { unit: unitId ? undefined : 'Pick a unit, or External.', address: external && !address.trim() ? 'Enter the address.' : undefined, amount: external && amount == null ? 'Enter the amount.' : undefined,
      client: external && billNew && !client.trim() ? 'The invoice needs the client\'s name.' : undefined };
    if (bad.unit || bad.address || bad.amount || bad.client) { setError(bad); return; }
    setBusy(true); setError({});
    try {
      const title = item && itemId ? item.name : KIND_NAME[kind] ?? 'Basic clean';
      const made = await api.post<{ id: string }>('/housekeeping/tasks', {
        ...(external ? { external: { address: address.trim(), clientName: client.trim() || undefined, clientPhone: phone.trim() || undefined }, layout } : { unitId }),
        date: day, kind, cleanerIds, instructions: notes.trim() || undefined, title,
        ...(ready && itemId ? { serviceItemId: itemId } : {}),
        ...(amount != null && (external || touchedAmount || itemId === 'other') ? { amount } : {}),
        ...(pay != null && (touchedPay || itemId === 'other') ? { cleanerPay: pay } : {}),
      });
      if (external && canBill && (billNew || (bill === 'add' && pickedInvoice))) {
        try {
          const no = billNew
            ? (await api.post<{ invoices: { invoiceNo: string }[] }>('/housekeeping/cleaning-invoices', { mode: 'each', taskIds: [made.id] })).invoices[0]?.invoiceNo
            : (await api.post<{ invoiceNo: string }>(`/housekeeping/cleaning-invoices/${pickedInvoice!.id}/jobs`, { taskId: made.id })).invoiceNo;
          onDone(`Cleaning job added and billed on ${no}.`);
        } catch (e) {
          onDone('Cleaning job added, not billed yet.', `${errorMessage(e, 'The invoice was not made.')} Bill it from Outside billing.`, 'warning');
        }
        return;
      }
      onDone();
    } catch (e) { setError({ form: errorMessage(e, 'Not saved. Try again.') }); setBusy(false); }
  }
  return (
    <OpsModal title="Add cleaning job" eyebrow="Cleaning" size="md" sub="For a deep clean, a refresh, a cleaning job no reservation created, or a job at an outside address." onClose={onClose} busy={busy}
      footer={<><Button size="sm" variant="secondary" onClick={onClose} disabled={busy}>Cancel</Button><Button size="sm" variant="primary" loading={busy} onClick={() => void save()}>Add cleaning job</Button></>}>
      <FormRow label="Unit" error={error.unit} hint="One of our units, or External for a job at another address.">
        <UnitPicker units={units} value={unitId} onChange={v => { setUnitId(v); setError(x => ({ ...x, unit: undefined })); }} pinned={EXTERNAL_CHOICE} placeholder="Search building or unit, or External" />
      </FormRow>
      {external && (
        <>
          <FormRow label="Address" error={error.address}>
            <input className={INPUT} value={address} onChange={e => { setAddress(e.target.value); setError(x => ({ ...x, address: undefined })); }} maxLength={300} placeholder="e.g. 12 Jalan Ampang, Kuala Lumpur" />
          </FormRow>
          <div className="grid grid-cols-2 gap-3">
            <FormRow label={billNew ? 'Client name' : 'Client name (optional)'} error={error.client}><input className={INPUT} value={client} onChange={e => { setClient(e.target.value); setError(x => ({ ...x, client: undefined })); }} maxLength={120} /></FormRow>
            <FormRow label="Client phone (optional)"><input className={INPUT} value={phone} onChange={e => setPhone(e.target.value)} maxLength={40} inputMode="tel" /></FormRow>
          </div>
        </>
      )}
      <div className="grid grid-cols-2 gap-3">
        <FormRow label="Day"><DateField aria-label="Day" className={INPUT} value={day} onChange={v => v && setDay(v)} /></FormRow>
        {picksType ? (
          <ChoiceChips<string> label="Type" value={kind} onChange={setKind}
            options={[{ value: 'turnover', label: 'Basic clean (BC)' }, { value: 'deep_clean', label: 'Deep clean (DC)' }]} />
        ) : (
          <FormRow label="Type" hint="The cleaning team switches it to Deep clean when needed."><span className="text-copy">Basic clean (BC)</span></FormRow>
        )}
      </div>
      {/* A job on one of our units is priced from Cleaning > Prices, so it shows no pricing (staff sheet CLEANING,
          23 Oct 2026); an external job still needs its item and amounts. */}
      {ready && external && (
        <div className="grid grid-cols-2 gap-3">
          <FormRow label="Item" hint={itemId === 'other' ? 'Type both amounts below.' : 'From Service prices.'}>
            <select className={INPUT} value={itemId || forKind?.id || ''} onChange={e => setItemId(e.target.value)} aria-label="Item">
              {!forKind && <option value="">No item for this type</option>}
              {items.map(i => <option key={i.id} value={i.id}>{i.name} ({i.code})</option>)}
              <option value="other">Other (type the amounts)</option>
            </select>
          </FormRow>
          {item?.byLayout && (
            <FormRow label="Layout" hint="Priced as this layout.">
              <select className={INPUT} value={layout} onChange={e => setLayout(e.target.value)} aria-label="Layout">
                {(service.data?.layouts ?? []).map(l => <option key={l} value={l}>{LAYOUT_NAME[l] ?? l}</option>)}
              </select>
            </FormRow>
          )}
        </div>
      )}
      {external && (
        <div className={cx('grid gap-3', canSeePay && 'grid-cols-2')}>
          <FormRow label="Charge, RM" error={error.amount} hint="What the client is charged.">
            <MoneyInput className={INPUT} valueSen={amount} onChangeSen={v => { setAmount(v); setTouchedAmount(true); setError(x => ({ ...x, amount: undefined })); }} aria-label="Charge in RM" />
          </FormRow>
          {canSeePay && <FormRow label="Internal cost, RM" hint="What the cleaner is paid for this job.">
            <MoneyInput className={INPUT} valueSen={pay} onChangeSen={v => { setPay(v); setTouchedPay(true); }} aria-label="Internal cost in RM" placeholder="Not set" />
          </FormRow>}
        </div>
      )}
      {external && canBill && (
        <div className="flex flex-col gap-2">
          <ChoiceChips<'later' | 'new' | 'add'> label="Bill the client" value={bill === 'new' && !amount ? 'later' : bill} onChange={setBill}
            options={[{ value: 'later', label: 'Not yet' }, ...(amount ? [{ value: 'new' as const, label: 'New invoice' }] : []), ...(openInvoices.length ? [{ value: 'add' as const, label: "Add to this month's invoice" }] : [])]} />
          {bill === 'later' && <span className="text-meta text-muted-ink">Bill it later on Outside billing, alone or together with other jobs.</span>}
          {billNew && <span className="text-meta text-muted-ink">A new invoice for {rm(amount!)} is issued and booked as the job is saved.</span>}
          {bill === 'add' && pickedInvoice && (
            <>
              <select className={INPUT} value={pickedInvoice.id} onChange={e => setAddTo(e.target.value)} aria-label="Invoice to add to">
                {openInvoices.map(i => <option key={i.id} value={i.id}>{i.invoiceNo} · {i.customerName} · {rm(i.totalSen)}{i.lump ? ' (lump sum)' : ''}</option>)}
              </select>
              <span className="text-meta text-muted-ink">{pickedInvoice.lump
                ? `Its day is added under the lump sum; ${pickedInvoice.invoiceNo} stays ${rm(pickedInvoice.totalSen)}.`
                : amount ? `${pickedInvoice.invoiceNo} goes from ${rm(pickedInvoice.totalSen)} to ${rm(pickedInvoice.totalSen + amount)}, same number. Print it again for the client.`
                : `${pickedInvoice.invoiceNo} lists each job at its amount: enter the charge first.`}</span>
            </>
          )}
        </div>
      )}
      <div className="flex flex-col gap-1.5 min-w-0">
        <CleanerChecklist cleaners={cleaners} value={cleanerIds} onChange={setCleanerIds} label="Cleaners (optional)" day={day} />
        {!cleanerIds.length && <span className="text-meta text-muted-ink">Leave empty to assign later. Tick more than one for a team.</span>}
      </div>
      <FormRow label="Notes for the cleaner (optional)"><textarea className={TEXTAREA} value={notes} onChange={e => setNotes(e.target.value)} maxLength={1000} /></FormRow>
      {error.form && <span className="text-meta text-danger" role="alert">{error.form}</span>}
    </OpsModal>
  );
}

const EXTERNAL = '__external__';
const LAYOUT_NAME: Record<string, string> = { studio: 'Studio', '1_bedroom': '1 bedroom', '2_bedroom': '2 bedroom', '3_bedroom': '3 bedroom', '4_plus_bedroom': '4+ bedroom', duplex: 'Duplex', dual_key: 'Dual key', penthouse: 'Penthouse', other: 'Other' };
const EXTERNAL_CHOICE = { id: EXTERNAL, label: 'External (not one of our units)' };

function AssignBuildingModal({ building, date, onClose, onDone }: { building: { buildingId: string; name: string }; date: string; onClose: () => void; onDone: (n: number, who: string) => void }) {
  const { cleaners } = useCleaners(true, date);
  const [cleanerIds, setCleanerIds] = useState<string[]>([]);
  const [onlyUnassigned, setOnlyUnassigned] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function save() {
    if (!cleanerIds.length) { setError('Pick at least one cleaner.'); return; }
    setBusy(true); setError(null);
    try {
      const r = await api.post<{ assigned: number; assigneeName: string }>('/housekeeping/assign-building', { buildingId: building.buildingId, date, cleanerIds, onlyUnassigned });
      onDone(r.assigned, r.assigneeName);
    } catch (e) { setError(errorMessage(e, 'Not saved. Try again.')); setBusy(false); }
  }
  return (
    <OpsModal title={`Assign ${building.name}`} eyebrow="Cleaning" size="md" sub={`Every unfinished cleaning job in this building on ${dayLabel(date)} goes to the cleaners you tick. Tick two or more to send a team to every unit.`} onClose={onClose} busy={busy}
      footer={<><Button size="sm" variant="secondary" onClick={onClose} disabled={busy}>Cancel</Button><Button size="sm" variant="primary" loading={busy} onClick={() => void save()}>Assign</Button></>}>
      <CleanerChecklist cleaners={cleaners} value={cleanerIds} onChange={ids => { setCleanerIds(ids); setError(null); }} error={error} day={date} />
      <label className="flex items-center gap-2 text-copy cursor-pointer">
        <input type="checkbox" checked={onlyUnassigned} onChange={e => setOnlyUnassigned(e.target.checked)} className="w-4 h-4 accent-black" />
        Only cleaning jobs with no cleaner yet
      </label>
    </OpsModal>
  );
}

/* ============================== history ============================== */

interface HistoryRow {
  id: string; unitNumber: string; propertyName: string; propertyId: string; kind: string; state: string; date: string; title: string;
  assigneeName: string | null; sheetCleaner: string | null; completedAt: string | null; photoCount: number;
}
interface HistoryPayload { total: number; page: number; pageSize: number; data: HistoryRow[] }

/** URL parameters the History list owns; dropped when going back to the board. */
const HISTORY_PARAMS = ['q', 'cleaner', 'from', 'to', 'state', 'sort', 'page', 'size'];
const SHOW: { value: string; label: string }[] = [
  { value: '', label: 'Finished' }, { value: 'active', label: 'Not finished' }, { value: 'all', label: 'All cleaning jobs' },
];
const TASK_STATE: Record<string, { label: string; tone: Tone }> = {
  open: { label: 'Open', tone: 'neutral' }, assigned: { label: 'Assigned', tone: 'info' }, in_progress: { label: 'Cleaning', tone: 'info' },
  waiting: { label: 'Waiting', tone: 'warning' }, overdue: { label: 'Overdue', tone: 'critical' }, reopened: { label: 'Reopened', tone: 'warning' },
  resolved: { label: 'Done', tone: 'success' },
};
const FIELD_ROLES = ['housekeeper', 'technician'];
const historyLabel = (r: HistoryRow) => `${buildingName(r.propertyName)} ${r.unitNumber}`;

function HistoryView({ onTab }: { onTab: (t: Tab) => void }) {
  const toast = useToast();
  const { user } = useSession();
  const canBulk = !!user && !FIELD_ROLES.includes(user.role);
  // Deleting: an unfinished job for whoever runs Cleaning, a finished one for management only.
  const mayDelete = mayRun(user, 'cleaning');
  const isManagement = user?.role === 'management';
  const [params, setParams] = useStepParams();
  const update = (applyChange: (next: URLSearchParams) => void) => setParams(current => { const next = new URLSearchParams(current); applyChange(next); next.delete('page'); return next; });
  const setParam = (k: string, v: string) => update(p => { if (v) p.set(k, v); else p.delete(k); });

  const cleaner = params.get('cleaner') ?? '';
  const from = params.get('from') || mytDay(-30);
  const to = params.get('to') || mytDay(0);
  const show = SHOW.some(o => o.value === params.get('state')) ? params.get('state')! : '';
  const urlQ = params.get('q') ?? '';
  const [draft, setDraft] = useState(urlQ);
  const lastSentSearch = useRef(urlQ);
  useEffect(() => {
    if (urlQ === lastSentSearch.current) return;
    lastSentSearch.current = urlQ;
    setDraft(urlQ);
  }, [urlQ]);
  useEffect(() => {
    const searchTimer = setTimeout(() => {
      if (draft.trim() === lastSentSearch.current) return;
      lastSentSearch.current = draft.trim();
      setParam('q', draft.trim());
    }, 300);
    return () => clearTimeout(searchTimer);
  }, [draft]); // eslint-disable-line react-hooks/exhaustive-deps
  const { cleaners } = useCleaners(false);

  const sort = params.get('sort') ?? '';
  const query = useMemo(() => {
    const q: Record<string, string> = { state: show || 'resolved', kind: 'cleaning', from, to };
    if (urlQ) q.q = urlQ;
    if (cleaner) q.assignee = `c:${cleaner}`;
    if (sort) q.sort = sort;
    return q;
  }, [show, from, to, cleaner, urlQ, sort]);
  const qs = new URLSearchParams({ ...query, page: params.get('page') ?? '1', size: params.get('size') ?? '50' });
  const { data, loading, error, reload } = useApi<HistoryPayload>(`/tasks?${qs}`);

  const [bulkAssign, setBulkAssign] = useState<{ ids: string[]; clear: () => void } | null>(null);
  const [confirmDone, setConfirmDone] = useState<{ rows: HistoryRow[]; clear: () => void } | null>(null);
  const [bulkBusy, setBulkBusy] = useState<string | null>(null);
  const [editing, setEditing] = useState<HistoryRow | null>(null);
  const [deleting, setDeleting] = useState<{ rows: HistoryRow[]; clear: () => void } | null>(null);

  async function fetchAll(onProgress: (got: number, of: number) => void) {
    const r = await fetchAllPages<HistoryRow>(async (page, size) => {
      const p = await api.get<HistoryPayload>('/tasks', { ...query, export: '1', page, size });
      return { rows: p.data, total: p.total };
    }, { onProgress });
    return r.rows;
  }

  /** Starts or finishes the ticked cleans one by one; finished (or already started) ones are left alone and named. */
  async function bulkMove(rows: HistoryRow[], move: 'start' | 'done', clear: () => void) {
    // A clean needs a photo or video to be marked done: say so up front rather than send requests bound to be refused.
    const skip = (r: HistoryRow) => (r.state === 'resolved' ? 'Already finished' : move === 'start' && r.state === 'in_progress' ? 'Already started'
      : move === 'done' && !r.photoCount ? 'No photo or video yet' : null);
    const todo = rows.filter(r => !skip(r));
    const left = rows.filter(r => skip(r)).map(r => ({ label: historyLabel(r), reason: skip(r)! }));
    setBulkBusy(move);
    const res = await runEach(todo, r => (move === 'start'
      ? api.post(`/housekeeping/tasks/${r.id}/start`, {})
      : api.post(`/tasks/${r.id}/complete`, { photoIds: [] })), historyLabel);
    setBulkBusy(null);
    const failed = [...res.failed, ...left];
    toast({
      tone: res.ok === 0 ? 'critical' : failed.length ? 'warning' : 'success',
      title: res.ok ? `${plural(res.ok, 'cleaning job')} ${move === 'start' ? 'started' : 'marked done'}.` : move === 'start' ? 'No cleaning jobs started.' : 'No cleaning jobs marked done.',
      body: skippedNote(failed) || undefined,
    });
    clear(); setConfirmDone(null); reload();
  }

  const columns = useMemo<Column<HistoryRow>[]>(() => [
    { key: 'day', label: 'Day', type: 'date', value: r => r.date, sortKey: 'day', width: 120, render: r => <span className="tabular-nums whitespace-nowrap">{dayLabel(r.date)}</span> },
    { key: 'building', label: 'Building', value: r => buildingName(r.propertyName), sortKey: 'building', width: 170 },
    { key: 'unit', label: 'Unit', value: r => r.unitNumber, sortKey: 'unit', width: 100, hideable: false, render: r => <span className="font-medium">{r.unitNumber}</span> },
    { key: 'kind', label: 'Type', value: r => r.kind, text: r => KIND_LABEL[r.kind] ?? r.kind, sortKey: 'kind', width: 100 },
    { key: 'cleaner', label: 'Cleaner', type: 'person', value: r => r.assigneeName ?? r.sheetCleaner, sortKey: 'cleaner', width: 160 },
    { key: 'state', label: 'Status', type: 'status', value: r => r.state, status: r => TASK_STATE[r.state] ?? { label: r.state, tone: 'neutral' }, sortKey: 'state', width: 120, hidden: !show },
    { key: 'finished', label: 'Finished', type: 'datetime', value: r => r.completedAt, sortKey: 'finished', width: 150,
      render: r => (r.completedAt ? <span className="text-muted-ink whitespace-nowrap">{stamp(r.completedAt)}</span> : <span className="text-muted-ink">—</span>) },
    { key: 'proof', label: 'Proof', type: 'number', value: r => r.photoCount, width: 80, title: 'Photos and videos on the cleaning job.' },
  ], [show]);

  const filtered = !!(urlQ || cleaner || params.get('from') || params.get('to'));
  // Show (Finished is the default, so it is not a chip) and Cleaner, behind the one Filters button.
  const historyGroups: ToolbarFilter[] = [
    { key: 'state', label: 'Show', allLabel: SHOW[0].label, value: show, onChange: v => setParam('state', v),
      options: SHOW.filter(o => o.value).map(o => ({ value: o.value, label: o.label })) },
    { key: 'cleaner', label: 'Cleaner', allLabel: 'All cleaners', value: cleaner, onChange: v => setParam('cleaner', v),
      options: cleaners.map(c => ({ value: c.id, label: c.name })) },
  ];
  const clearAll = () => { setDraft(''); update(p => ['q', 'cleaner', 'from', 'to'].forEach(k => p.delete(k))); };
  const showLabel = show === 'active' ? 'unfinished cleaning jobs' : show === 'all' ? 'cleaning jobs' : 'finished cleaning jobs';

  return (
    <div className="flex flex-col gap-4">
      <PageHeader title="Cleaning" sub={data ? `${count(data.total)} ${data.total === 1 ? showLabel.replace(/s$/, '') : showLabel} from ${dayLabel(from)} to ${dayLabel(to)}` : 'Finished cleaning jobs'}
        actions={<TabSwitch tab="history" onTab={onTab} />} />
      <DataTable<HistoryRow>
        id="cleaning.history" columns={columns} rows={data ? data.data : null} rowKey={r => r.id}
        loading={loading} error={error} onRetry={reload}
        server={{ total: data?.total ?? 0, page: data?.page ?? 1, pageSize: data?.pageSize ?? 50, sizes: [25, 50, 100], defaultPageSize: 50, fetchAll }}
        viewParams={['state', 'cleaner', 'q']} filtered={filtered} onClearFilters={clearAll}
        noun={['cleaning job', 'cleaning jobs']} exportName="cleaning-history" selectionKey={`${show}|${from}|${to}`}
        empty={{ title: show === 'active' ? 'No unfinished cleaning jobs in these dates.' : 'No cleaning jobs in these dates.', icon: 'Sparkles' }}
        selectable={canBulk} onRowClick={canBulk ? setEditing : undefined}
        bulkActions={(picked, clear) => <>
          <Button size="sm" variant="secondary" icon={<Icon name="UserPlus" size="sm" />} onClick={() => setBulkAssign({ ids: picked.map(r => r.id), clear })}>Assign cleaner</Button>
          <Button size="sm" variant="secondary" icon={<Icon name="Play" size="sm" />} loading={bulkBusy === 'start'} onClick={() => void bulkMove(picked, 'start', clear)}>Start</Button>
          <Button size="sm" variant="primary" icon={<Icon name="CheckCircle2" size="sm" />} onClick={() => setConfirmDone({ rows: picked, clear })}>Mark done</Button>
          {mayDelete && (isManagement || show === 'active') && (
            <Button size="sm" variant="secondary" icon={<Icon name="Trash2" size="sm" />} onClick={() => setDeleting({ rows: picked, clear })}>Delete</Button>
          )}
        </>}
        toolbar={<ListToolbar bare className="w-full" filters={historyGroups} onClearAll={clearAll}
          search={{ value: draft, onChange: setDraft, placeholder: 'Search unit or building', label: 'Search', debounce: false }}
          date={rangeDate({ label: 'Cleaning jobs on these days', anyLabel: 'Past 30 days', from: params.get('from') ?? '', to: params.get('to') ?? '',
            presets: defaultDatePresets().filter(x => x.key !== 'next7'),
            onChange: (f, t) => update(p => { if (f) p.set('from', f); else p.delete('from'); if (t) p.set('to', t); else p.delete('to'); }) })} />}
        renderCard={r => (
          <PhoneCard title={<span className="font-mono">{r.unitNumber}</span>} right={<span className="text-copy text-muted-ink font-normal">{dayLabel(r.date)}</span>}
            meta={`${buildingName(r.propertyName)} · ${KIND_LABEL[r.kind] ?? r.kind} · ${r.assigneeName ?? r.sheetCleaner ?? 'No cleaner recorded'} · ${r.photoCount} proof`}
            badge={show ? <StatusBadge tone={TASK_STATE[r.state]?.tone ?? 'neutral'} size="sm">{TASK_STATE[r.state]?.label ?? r.state}</StatusBadge> : undefined} />
        )}
      />
      {editing && <HistoryEditModal row={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); reload(); }}
        onDelete={mayDelete && (isManagement || editing.state !== 'resolved') ? () => { setDeleting({ rows: [editing], clear: () => {} }); setEditing(null); } : undefined} />}
      {deleting && (
        <DeleteCleansModal jobs={deleting.rows.map(historyJob)} onClose={() => setDeleting(null)}
          onDone={({ title, body, tone }) => { deleting.clear(); setDeleting(null); toast({ tone, title, body }); reload(); }} />
      )}
      {bulkAssign && <BulkAssignCleaner taskIds={bulkAssign.ids} onClose={() => setBulkAssign(null)}
        onDone={() => { bulkAssign.clear(); setBulkAssign(null); reload(); }} />}
      {confirmDone && (
        <OpsModal title={`Mark ${plural(confirmDone.rows.length, 'cleaning job')} done?`} eyebrow="Cleaning" size="sm" onClose={() => setConfirmDone(null)} busy={bulkBusy === 'done'}
          sub="Each unit turns Ready and its cleaning job is charged to the unit. A cleaning job with no photo or video is refused and named afterwards."
          footer={<>
            <Button size="sm" variant="secondary" onClick={() => setConfirmDone(null)} disabled={bulkBusy === 'done'}>Cancel</Button>
            <Button size="sm" variant="primary" loading={bulkBusy === 'done'} onClick={() => void bulkMove(confirmDone.rows, 'done', confirmDone.clear)}>Mark done</Button>
          </>}>
          <p className="m-0 text-copy text-muted-ink">{confirmDone.rows.slice(0, 6).map(historyLabel).join(', ')}{confirmDone.rows.length > 6 ? ' …' : ''}</p>
        </OpsModal>
      )}
    </div>
  );
}

interface HistoryForm { team: string[]; kind: string; day: string; doneDay: string; doneTime: string; payer: CleanPayer | '' }

/** Malaysian day and HH:MM of a stored time. */
const mytParts = (iso: string | null) => {
  if (!iso) return { day: '', time: '' };
  const d = new Date(Date.parse(iso) + 8 * 3600e3).toISOString();
  return { day: d.slice(0, 10), time: d.slice(11, 16) };
};

/** History: corrects a cleaning job after the fact (who cleaned it, the type, the day, when it was finished, who pays),
 *  or opens its delete (`onDelete`, when the person may delete it). Paid by (chew, 8 Dec 2026) is the clean's panel's
 *  choice: saved with the rest, refused as the panel refuses it. */
function HistoryEditModal({ row, onClose, onSaved, onDelete }: { row: HistoryRow; onClose: () => void; onSaved: () => void; onDelete?: () => void }) {
  const toast = useToast();
  const { data, error, reload } = useApi<Detail>(`/housekeeping/tasks/${row.id}`);
  const { cleaners } = useCleaners(true);
  // Who pays, once migration 0455 is applied; an external job has no payer (its client pays).
  const payer = data && !data.external && data.cost?.payer?.ready ? data.cost.payer : null;
  const payerLocked = payer && payerLock(payer);
  const start = useMemo<HistoryForm | null>(() => {
    if (!data) return null;
    const done = mytParts(data.completedAt);
    const paidBy = data.cost?.payer?.ready && isCleanPayer(data.cost.payer.chargeTo) ? data.cost.payer.chargeTo : '';
    return { team: (data.cleaners ?? []).map(c => c.cleanerId).filter((x): x is string => !!x), kind: data.kind, day: data.day ?? row.date, doneDay: done.day, doneTime: done.time, payer: paidBy };
  }, [data, row.date]);
  const [form, setForm] = useState<HistoryForm | null>(null);
  useEffect(() => { if (start) setForm(start); }, [start]);
  const [busy, setBusy] = useState(false);
  const set = (patch: Partial<HistoryForm>) => setForm(f => (f ? { ...f, ...patch } : f));

  const finished = row.state === 'resolved';
  const names: Record<string, string> = Object.fromEntries((data?.cleaners ?? []).filter(c => c.cleanerId).map(c => [c.cleanerId!, c.name]));
  const charged = data?.cost?.charged ? data.cost.amount : null;
  // A new type is priced as that type (chew, 7 Dec 2026): what it will be charged and paid, shown before it is saved.
  const asNew = form && start && form.kind !== start.kind ? data?.cost?.asKind?.[form.kind] ?? null : null;
  const unitLabel = historyLabel(row);

  async function save() {
    if (!form || !start) return;
    const patch: Record<string, unknown> = {};
    if (form.kind !== start.kind) { patch.kind = form.kind; patch.title = cleanTitle(form.kind, row.title); }
    if (form.day !== start.day) patch.day = form.day;
    if (finished && (form.doneDay !== start.doneDay || form.doneTime !== start.doneTime)) {
      if (!form.doneDay || !form.doneTime) { toast({ tone: 'critical', title: 'Pick the day and time it was finished.' }); return; }
      patch.completedAt = `${form.doneDay}T${form.doneTime}:00+08:00`;
    }
    if (form.payer && form.payer !== start.payer) patch.chargeTo = form.payer;
    const teamChanged = form.team.join('|') !== start.team.join('|');
    if (!teamChanged && !Object.keys(patch).length) { onClose(); return; }
    setBusy(true);
    try {
      const res = Object.keys(patch).length
        ? await api.patch<{ charge?: { was: number; now: number } | null; notice?: string | null }>(`/housekeeping/tasks/${row.id}`, patch) : null;
      if (teamChanged) await api.post(`/housekeeping/tasks/${row.id}/assign`, { cleanerIds: form.team, force: true });
      const repriced = res?.charge ? ` Charge ${rm(res.charge.was)} → ${rm(res.charge.now)}.` : '';
      const said = `${repriced}${isCleanPayer(patch.chargeTo) ? ` Paid by: ${CLEAN_PAYER_LABEL[patch.chargeTo]}.` : ''}`;
      // A month whose Cleaning is locked keeps the old charge; the notice says where the difference goes.
      toast(res?.notice ? { tone: 'info', title: 'Cleaning job updated.', body: `${unitLabel}.${said} ${res.notice}` }
        : { tone: 'success', title: 'Cleaning job updated.', body: `${unitLabel}${said ? `.${said}` : ''}` });
      onSaved();
    } catch (e) {
      toast({ tone: 'critical', title: 'Not saved.', body: errorMessage(e, 'Try again in a moment.') });
      setBusy(false);
    }
  }

  return (
    <OpsModal title={`Edit ${unitLabel}`} eyebrow="Cleaning history" size="sm" onClose={onClose} busy={busy}
      sub={finished ? 'Fix this finished cleaning job. Cleaners are not notified.' : 'Fix this cleaning job.'}
      footer={<>
        {onDelete && <Button size="sm" variant="tertiary" className="mr-auto" icon={<Icon name="Trash2" size="sm" />} onClick={onDelete} disabled={busy}>Delete job</Button>}
        <Button size="sm" variant="secondary" onClick={onClose} disabled={busy}>Cancel</Button>
        <Button size="sm" variant="primary" loading={busy} disabled={!form} onClick={() => void save()}>Save</Button>
      </>}>
      {error && <StaleBanner message={error} onRetry={reload} />}
      {!form ? <Skeleton height={220} /> : (
        <div className="flex flex-col gap-3.5">
          <FormRow label={form.team.length > 1 ? 'Cleaners' : 'Cleaner'} hint={finished ? 'Pay follows the cleaners on the job.' : undefined}>
            <CleanerChips cleaners={cleaners} value={form.team} names={names} onChange={team => set({ team })} disabled={busy} />
          </FormRow>
          <ChoiceChips<string> label="Type" value={form.kind} disabled={busy} onChange={kind => set({ kind })}
            options={[{ value: 'turnover', label: 'Basic clean (BC)' }, { value: 'deep_clean', label: 'Deep clean (DC)' }, ...(start?.kind === 'light_clean' ? [{ value: 'light_clean', label: 'Light clean' }] : [])]} />
          <FormRow label="Day"><DateField aria-label="Day" className={INPUT} value={form.day} onChange={v => v && set({ day: v })} /></FormRow>
          {finished && (
            <FormRow label="Finished" hint="Pay counts the clean in the month it was finished.">
              <div className="grid grid-cols-2 gap-2">
                <DateField aria-label="Finished on" className={INPUT} value={form.doneDay} onChange={v => set({ doneDay: v })} />
                <TimeField aria-label="Finished at" className={INPUT} value={form.doneTime} onChange={v => set({ doneTime: v })} />
              </div>
            </FormRow>
          )}
          {payer && (payerLocked
            ? <FormRow label="Paid by" hint={payerLocked}>
                <span className="text-copy">{payerLabel(payer.chargeTo, payer.ownStay)}</span>
              </FormRow>
            : <ChoiceChips<CleanPayer> label="Paid by" value={form.payer} disabled={busy} onChange={p => set({ payer: p })}
                options={CLEAN_PAYERS.map(p => ({ value: p, label: CLEAN_PAYER_LABEL[p] }))}
                help={form.payer && form.payer !== start?.payer ? payerEffect(form.payer, !!data?.cost?.charged, finished) : undefined} />)}
          {asNew ? (
            <p className="m-0 text-meta text-warning">
              {charged != null ? `Charged to the unit at ${rm(charged)}. As ${KIND_NAME[form.kind] ?? 'this type'} it is charged ${rm(asNew.amount)}` : `As ${KIND_NAME[form.kind] ?? 'this type'} it is priced ${rm(asNew.amount)}`}
              {asNew.cleanerPay != null ? `, and the cleaner is paid ${rm(asNew.cleanerPay)}.` : '.'}
            </p>
          ) : charged != null && (
            <p className="m-0 text-meta text-muted-ink">
              {start?.payer !== 'the_conts' ? `Charged to the unit at ${rm(charged)}.`
                : payer?.ownStay ? `Recorded on the unit at ${rm(charged)}.` : `Recorded on the unit at ${rm(charged)}, paid by the company: not on the owner statement.`}
              {' '}A new type changes the charge and the cleaner's pay to that type's price; a new day does not.
            </p>
          )}
        </div>
      )}
    </OpsModal>
  );
}

/** Phones only: the other Cleaning views as small links under the board, in place of the tab strip (owner, 2 Nov 2026). */
function PhoneMoreLinks({ onTab, onCleaners }: { onTab: (t: Tab) => void; onCleaners: () => void }) {
  const { user } = useSession();
  const link = 'min-h-11 px-1 bg-transparent border-0 cursor-pointer text-copy text-gold-ink underline-offset-2 hover:underline [font-family:inherit]';
  return (
    <nav aria-label="More cleaning views" className="md:hidden flex-none flex items-center flex-wrap gap-x-3 px-1 text-meta text-muted-ink">
      <span>More:</span>
      <button type="button" className={link} onClick={() => onTab('history')}>History</button>
      {isTabOpen(user, 'prices') && <button type="button" className={link} onClick={() => onTab('prices')}>Prices</button>}
      {isTabOpen(user, 'pay') && <button type="button" className={link} onClick={() => onTab('pay')}>Pay</button>}
      {isTabOpen(user, 'profit') && <button type="button" className={link} onClick={() => onTab('profit')}>Profit</button>}
      <button type="button" className={link} onClick={onCleaners}>Cleaners</button>
    </nav>
  );
}
