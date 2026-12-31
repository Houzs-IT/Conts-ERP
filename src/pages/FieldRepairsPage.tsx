import { useEffect, useId, useMemo, useState, type ReactNode } from 'react';
import { forgetScreen } from '../lib/inUse';
import { useKept } from '../lib/keptScreen';
import { useUnsavedWork } from '../lib/unsavedWork';
import { Button } from '../components/Button';
import Icon from '../components/Icon';
import { StaleBanner } from '../components/DataState';
import { EmptyState, Skeleton } from '../components/States';
import { AttachmentLabel, MediaGallery, FileList, type MediaItem } from '../components/Attachments';
import { StatusBadge } from '../components/StatusBadge';
import { useToast } from '../components/Toast';
import { useConfirm } from '../components/ConfirmDialog';
import { useApi } from '../lib/useApi';
import { api, ApiFailure, errorMessage } from '../lib/api';
import { cx } from '../lib/design-tokens';
import { runEach, skippedNote } from '../lib/bulk';
import { CATEGORY, FormRow, INPUT, TEXTAREA, ProblemPhotos, Segmented, hm, uploadTo, usePickedMedia } from '../components/ops/OpsUi';
import { statusOf } from '../lib/status';
import { usePortalText, usePortalDates, wordFor } from '../lib/portalI18n';
import { useFieldRefresh, useFreshIds } from '../lib/fieldLive';
import type { Me } from '../lib/claims';
import { JobClaimBox } from '../components/ops/JobClaimBox';
import { todayMyt, buildingName, dayInMalaysia } from '../lib/format';
import { passKeyStatus, fieldPassKeyDay, type PassKeyDay } from '../lib/passKeyStatus';
import { useSession } from '../lib/session';
import { ChoiceChips } from '../components/ChoiceChips';
import { TASK_CATEGORIES, CHECK_TARGETS } from '../lib/maintenanceTaskTypes';
import { PhoneFilters } from '../components/ops/PhoneFilters';

/* GET /api/field/repairs and /api/field/repairs/:id (functions/api/field/repairs*.ts). No amounts: the server never sends any. */
interface Repair {
  id: string; unitId: string | null; unitNumber: string | null; propertyName: string; buildingId: string; addressLine: string;
  title: string; detail: string | null; category: string; urgency: string; jobType?: string; dueOn?: string | null; state: string; source: string;
  reportedAt: string; reporter: string | null; assigneeName: string | null;
  startedAt: string | null; endedAt: string | null; resolvedAt: string | null; blocksUnit: boolean; waitingForOwner: boolean;
  supportRequestedAt?: string | null; supportNote?: string | null;
  beforeCount: number; afterCount: number; documentCount: number;
  windows: { id: string; startsAt: string; endsAt: string; note: string | null; guestStaying: boolean }[];
  /** Its kind on Maintenance > Job list (0461) and the helper named at Done (0465). */
  kind?: { id: string; name: string; asksOutsource: boolean; withHelper: boolean } | null; helperName?: string | null;
}
interface PoolBuilding { id: string; name: string; open: number }
interface ListPayload { mine: Repair[]; open: Repair[]; team?: Repair[]; mayPick: boolean; buildings?: PoolBuilding[]; maxLimit?: number }
interface UnitGroup { groupKey: string; unitNumber: string | null; propertyName: string; jobs: Repair[] }
interface TechnicianGroup { name: string; jobs: Repair[] }
type ListTab = 'pass_key' | 'ongoing' | 'all' | 'done' | 'team';
type GroupedBy = 'unit' | 'technician';

const POOL_PAGE = 200;
const UNIT_SEARCH_DELAY_MS = 300;

const unitKeyOf = (text: string): string => text.replace(/[^\p{L}\p{N}]/gu, '').toLowerCase();
const placeName = ({ unitNumber, propertyName }: Pick<Repair, 'unitNumber' | 'propertyName'>): string => unitNumber ? `${propertyName} ${unitNumber}` : propertyName;
const placeTitle = ({ unitNumber, propertyName }: Pick<Repair, 'unitNumber' | 'propertyName'>, noUnit: string): { title: string; sub: string } =>
  unitNumber ? { title: unitNumber, sub: propertyName } : { title: propertyName, sub: noUnit };

function groupByUnit(repairs: Repair[]): UnitGroup[] {
  const groups = new Map<string, UnitGroup>();
  for (const repair of repairs) {
    const groupKey = repair.unitId ?? `building:${repair.buildingId}`;
    const group = groups.get(groupKey) ?? { groupKey, unitNumber: repair.unitNumber, propertyName: repair.propertyName, jobs: [] };
    group.jobs.push(repair);
    groups.set(groupKey, group);
  }
  return [...groups.values()];
}

function groupByTechnician(repairs: Repair[]): TechnicianGroup[] {
  const groups = new Map<string, TechnicianGroup>();
  for (const repair of repairs) {
    const name = repair.assigneeName?.trim() ?? '';
    const group = groups.get(name.toLowerCase()) ?? { name, jobs: [] };
    group.jobs.push(repair);
    groups.set(name.toLowerCase(), group);
  }
  return [...groups.values()].sort((first, second) => first.name.localeCompare(second.name));
}
interface FileDoc { id: string; kind: string; url: string; fileName: string; byteSize: number; uploadedAt: string; uploader: string | null }
interface Detail {
  job: Repair; mine: boolean; mayPick: boolean; mayDrop?: boolean; media: (MediaItem & { stage: 'before' | 'after' })[]; files: FileDoc[];
  access: { id: string; label: string; instruction: string; code?: string | null }[]; parking?: string | null; notes: { note: string; by: string; at: string; done: boolean }[];
}

/* GET /api/field/repair-options (stage 5 of the task flow, migration 0465): the kinds a technician may name, never their
   prices, and the technicians who may help. ready false: before 0465 the phone works as it did. */
interface PhoneKind { id: string; code: string | null; category: string; name: string; needsCheckTarget: boolean; needsFreeText: boolean; asksOutsource: boolean; withHelper: boolean }
interface RepairOptions { ready: boolean; kinds: PhoneKind[]; helpers: { id: string; name: string }[] }
type ReportWay = 'mine' | 'office';

/** A kind from the job list, grouped as Maintenance > Job list groups them. */
function KindSelect({ kinds, value, onChange }: { kinds: PhoneKind[]; value: string; onChange: (id: string) => void }) {
  const tr = usePortalText().repairs;
  return (
    <select className={cx(INPUT, 'h-11')} value={value} onChange={e => onChange(e.target.value)}>
      <option value="" disabled>{tr.form.pickOne}</option>
      {TASK_CATEGORIES.map(c => {
        const inGroup = kinds.filter(k => k.category === c);
        return inGroup.length ? <optgroup key={c} label={tr.flow.group[c]}>{inGroup.map(k => <option key={k.id} value={k.id}>{k.name}</option>)}</optgroup> : null;
      })}
    </select>
  );
}

/** The repair's step in the words of the Maintenance screen (status vocabulary "maintenance"). */
function progress(r: Repair): string {
  if (r.jobType === 'pass_key') return passKeyStatus({ state: r.state, assigneeName: r.assigneeName, dueOn: r.dueOn ?? null, supportRequestedAt: r.supportRequestedAt ?? null }, todayMyt());
  if (r.state === 'resolved') return 'done';
  if (r.waitingForOwner) return 'awaiting_owner';
  if (r.endedAt) return 'repair_finished';
  if (r.startedAt) return 'in_progress';
  return r.assigneeName ? 'assigned' : 'new';
}

/** A technician's phone: the repair jobs that are theirs, the open ones nobody has (pick one up), and a way to report a
 *  new problem. One column, 44px targets; a job opens full screen with its action pinned at the bottom. */
export default function FieldRepairsPage({ above, linkRepair, onLinked }: { above?: ReactNode; linkRepair?: string | null; onLinked?: () => void }) {
  const [building, setBuilding] = useState('');
  const [category, setCategory] = useState('');
  const [unitSearch, setUnitSearch] = useState('');
  const [unitKey, setUnitKey] = useState('');
  const [limit, setLimit] = useState(POOL_PAGE);
  useEffect(() => {
    const nextKey = unitKeyOf(unitSearch);
    if (nextKey === unitKey) return;
    const timer = window.setTimeout(() => { setUnitKey(nextKey); setLimit(POOL_PAGE); }, UNIT_SEARCH_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [unitSearch, unitKey]);
  const query = new URLSearchParams({ ...(building ? { building } : {}), ...(category ? { category } : {}), ...(unitKey ? { unit: unitKey } : {}), ...(limit > POOL_PAGE ? { limit: String(limit) } : {}) }).toString();
  const { data, loading, error, reload, poll } = useApi<ListPayload>(`/field/repairs${query ? `?${query}` : ''}`);
  // A new notice, the phone coming back to the app, or a minute passing reloads the list; a repair that just arrived carries a New mark.
  useFieldRefresh(reload);
  useEffect(() => {
    const t = window.setInterval(() => { if (document.visibilityState === 'visible') poll(); }, 60_000);
    return () => window.clearInterval(t);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const [tab, setTab] = useKept<ListTab>('repairs-tab', 'all');
  const [passKeyDayShown, setPassKeyDayShown] = useKept<PassKeyDay>('repairs-keys-day', 'today');
  const [open, setOpen] = useState<string | null>(null);
  // A notice tapped in the bell: open that repair (the sheet loads it by id and says so if it is not theirs).
  useEffect(() => { if (linkRepair) { setTab('all'); setOpen(linkRepair); onLinked?.(); } }, [linkRepair]); // eslint-disable-line react-hooks/exhaustive-deps
  const [reporting, setReporting] = useState(false);
  const [pickingUnit, setPickingUnit] = useState<string | null>(null);
  const toast = useToast();
  const t = usePortalText();
  const tr = t.repairs;
  const isShown = (repair: Repair): boolean => (!building || repair.buildingId === building) && (!category || repair.category === category)
    && (!unitKey || unitKeyOf(repair.unitNumber ?? '').includes(unitKey));
  const mine = (data?.mine ?? []).filter(isShown);
  const todo = mine.filter(r => r.state !== 'resolved' && !r.endedAt);
  const finished = mine.filter(r => r.state === 'resolved' || r.endedAt);
  const pool = (data?.open ?? []).filter(isShown);
  const team = (data?.team ?? []).filter(isShown);
  const passKeyTodo = todo.filter(r => r.jobType === 'pass_key');
  const passKeyPool = pool.filter(r => r.jobType === 'pass_key');
  const isOnDay = (day: PassKeyDay) => (repair: Repair): boolean => fieldPassKeyDay({
    state: repair.state, assigneeName: repair.assigneeName, dueOn: repair.dueOn ?? null, supportRequestedAt: repair.supportRequestedAt ?? null,
  }, todayMyt(), todayMyt(1)) === day;
  const passKeyCountOn = (day: PassKeyDay): number => passKeyTodo.filter(isOnDay(day)).length + passKeyPool.filter(isOnDay(day)).length;
  const myJobsShown = tab === 'pass_key' ? passKeyTodo.filter(isOnDay(passKeyDayShown)) : tab === 'ongoing' || tab === 'all' ? todo : [];
  const poolShown = tab === 'pass_key' ? passKeyPool.filter(isOnDay(passKeyDayShown)) : tab === 'all' ? pool : [];
  const groups = [
    ...groupByUnit(myJobsShown).map(group => ({ group, offer: false })),
    ...groupByUnit(poolShown).map(group => ({ group, offer: true })),
  ];
  const finishedShown = tab === 'all' || tab === 'done' ? finished : [];
  const emptyTitle = tab === 'pass_key' ? (passKeyDayShown === 'today' ? tr.noPassKeyToday : tr.noPassKeyTomorrow) : tab === 'done' ? tr.noDone : tr.noMine;
  const tabLabel = (name: string, count: number): ReactNode => (
    <span className="flex flex-col items-center">{name}<span className="text-meta text-muted-ink tabular-nums">{count}</span></span>
  );
  const fresh = useFreshIds([...(data?.mine ?? []), ...(data?.open ?? [])].map(r => r.id), 'repairs', !!data);
  const buildingOptions = useMemo(() => {
    const byId = new Map((data?.buildings ?? []).map(b => [b.id, b]));
    for (const r of data?.mine ?? []) if (!byId.has(r.buildingId)) byId.set(r.buildingId, { id: r.buildingId, name: buildingName(r.propertyName), open: 0 });
    return [...byId.values()].sort((a, b) => a.name.localeCompare(b.name));
  }, [data]);
  const allBuildingsOpen = (data?.buildings ?? []).reduce((sum, b) => sum + b.open, 0);
  const openTotal = building ? data?.buildings?.find(b => b.id === building)?.open ?? 0 : allBuildingsOpen;

  function chooseBuilding(id: string) { setBuilding(id); setLimit(POOL_PAGE); }
  function chooseCategory(value: string) { setCategory(value); setLimit(POOL_PAGE); }
  async function pickAll(group: UnitGroup) {
    setPickingUnit(group.groupKey);
    const result = await runEach(group.jobs, job => api.post(`/field/repairs/${job.id}/pick`, {}), job => job.title);
    setPickingUnit(null);
    toast({ tone: result.ok === 0 ? 'critical' : result.failed.length ? 'warning' : 'success', title: result.ok ? tr.pickedAll(result.ok) : tr.nonePicked, body: skippedNote(result.failed) || undefined });
    reload();
    if (result.ok) setTab('ongoing');
  }

  return (
    <>
      {above}
      <div className="flex items-end justify-between gap-3 flex-wrap">
        <div>
          <h1 className="m-0 text-title font-semibold">{tr.title}</h1>
          <div className="text-copy text-muted-ink">{data ? tr.summary(tr.jobs(todo.length), data.mayPick ? openTotal : null) : t.common.loading}</div>
        </div>
        {data && (
          <Segmented label={tr.which} value={tab} onChange={setTab}
            className="w-full grid grid-flow-col auto-cols-fr [&>button]:h-auto [&>button]:self-stretch [&>button]:min-h-11 [&>button]:px-1 [&>button]:py-1 [&>button]:whitespace-normal [&>button]:leading-tight"
            options={[
              { value: 'pass_key', label: tabLabel(tr.passKey, passKeyCountOn('today') + passKeyCountOn('tomorrow')) },
              { value: 'ongoing', label: tabLabel(tr.ongoing, todo.length) },
              { value: 'all', label: tabLabel(tr.all, todo.length + openTotal) },
              { value: 'done', label: tabLabel(tr.done, finished.length) },
              ...(data.mayPick ? [{ value: 'team' as const, label: tabLabel(tr.team, team.length) }] : []),
            ]} />
        )}
      </div>
      {data && tab === 'pass_key' && (
        <Segmented label={t.jobs.day} value={passKeyDayShown} onChange={setPassKeyDayShown}
          className="w-full grid grid-flow-col auto-cols-fr [&>button]:min-h-11"
          options={[
            { value: 'today', label: `${t.jobs.today} · ${passKeyCountOn('today')}` },
            { value: 'tomorrow', label: `${t.jobs.tomorrow} · ${passKeyCountOn('tomorrow')}` },
          ]} />
      )}
      {data && (
        <FormRow label={tr.unitSearch}>
          <input type="search" enterKeyHint="search" autoComplete="off" className={cx(INPUT, 'h-11 text-[16px]')} value={unitSearch}
            onChange={e => setUnitSearch(e.target.value)} placeholder={tr.unitSearchPh} maxLength={40} />
        </FormRow>
      )}
      <PhoneFilters label={t.common.filter} on={[buildingOptions.length > 1 && building, category].filter(Boolean).length}>
      {buildingOptions.length > 1 && (
        <FormRow label={tr.building}>
          <select className={cx(INPUT, 'h-11')} value={building} onChange={e => chooseBuilding(e.target.value)}>
            <option value="">{data?.mayPick ? tr.allBuildingsOpen(allBuildingsOpen) : tr.allBuildings}</option>
            {buildingOptions.map(b => <option key={b.id} value={b.id}>{data?.mayPick ? tr.buildingOpen(b.name, b.open) : b.name}</option>)}
          </select>
        </FormRow>
      )}
      {data && (
        <FormRow label={tr.problemType}>
          <select className={cx(INPUT, 'h-11')} value={category} onChange={e => chooseCategory(e.target.value)}>
            <option value="">{tr.allProblemTypes}</option>
            {Object.keys(CATEGORY).map(value => <option key={value} value={value}>{wordFor(t.category, value)}</option>)}
          </select>
        </FormRow>
      )}
      </PhoneFilters>
      <Button size="touch" variant="secondary" icon={<Icon name="TriangleAlert" size="sm" />} onClick={() => setReporting(true)}>{tr.reportProblem}</Button>
      {error && <StaleBanner message={error} onRetry={reload} />}
      {loading && !data ? <><Skeleton height={120} /><Skeleton height={120} /></>
        : tab === 'team' ? <TeamList jobs={team} />
        : groups.length === 0 && finishedShown.length === 0
          ? unitKey
            ? <EmptyState icon="Search" title={tr.noUnitMatch(unitSearch.trim())} body={tr.noUnitMatchBody} />
            : <EmptyState icon="Wrench" title={emptyTitle} body={tab === 'done' ? undefined : data?.mayPick ? tr.noMineBodyPick : tr.noMineBody} />
          : (
            <div className="flex flex-col gap-2.5">
              {groups.map(({ group, offer }) => (
                <UnitGroupCard key={`${offer ? 'open' : 'mine'}-${group.groupKey}`} group={group} offer={offer} fresh={fresh} picking={pickingUnit === group.groupKey}
                  onPickAll={() => void pickAll(group)} onOpen={setOpen} />
              ))}
              {tab === 'all' && data?.mayPick && openTotal > pool.length && (
                <div className="flex flex-col items-center gap-1.5 py-1 text-center">
                  <span className="text-meta text-muted-ink">{tr.shown(pool.length, openTotal)}</span>
                  {limit < (data.maxLimit ?? POOL_PAGE)
                    ? <Button size="touch" variant="secondary" loading={loading} onClick={() => setLimit(current => current + POOL_PAGE)}>{tr.showMore}</Button>
                    : <span className="text-meta text-muted-ink">{tr.pickBuildingForRest}</span>}
                </div>
              )}
              {tab === 'all' && finishedShown.length > 0 && <h2 className="m-0 mt-2 text-[16px] font-semibold">{tr.finished}</h2>}
              {finishedShown.map(r => <RepairCard key={r.id} r={r} onOpen={() => setOpen(r.id)} />)}
            </div>
          )}
      {open && <RepairSheet id={open} onClose={() => setOpen(null)} onChanged={reload} onPicked={() => setTab('ongoing')} onDropped={() => { setOpen(null); setTab('all'); }} />}
      {reporting && <ReportSheet onClose={() => setReporting(false)}
        onDone={way => {
          setReporting(false); reload();
          if (way === 'mine') { setTab('ongoing'); toast({ tone: 'success', title: tr.flow.sentMine, body: tr.flow.sentMineBody }); }
          else toast({ tone: 'success', title: way === 'office' ? tr.flow.sentHandOver : tr.problemReported, body: way === 'office' ? tr.flow.sentHandOverBody : t.jobs.officeHasIt });
        }} />}
    </>
  );
}

function UnitGroupCard({ group, offer, fresh, picking, onPickAll, onOpen }: {
  group: UnitGroup; offer: boolean; fresh: ReadonlySet<string>; picking: boolean; onPickAll: () => void; onOpen: (id: string) => void;
}) {
  const t = usePortalText();
  const tr = t.repairs;
  const isUrgent = group.jobs.some(r => r.urgency === 'urgent' && r.state !== 'resolved');
  const hasFresh = group.jobs.some(r => fresh.has(r.id));
  const place = placeTitle(group, tr.noUnit);
  return (
    <ExpandableCard label={`${place.title} ${place.sub}`} borderClass={isUrgent ? 'border-danger-line' : hasFresh ? 'border-info-line' : 'border-line'} header={(
      <>
        <b className="text-heading truncate">{place.title}<span className="text-copy text-muted-ink font-normal"> · {place.sub}</span></b>
        <span className="flex gap-1.5 flex-wrap">
          <StatusBadge tone="neutral">{tr.jobs(group.jobs.length)}</StatusBadge>
          {isUrgent && <StatusBadge tone="critical">{tr.urgent}</StatusBadge>}
          {hasFresh && <StatusBadge tone="info" label={t.jobs.newJob} />}
          {offer && <StatusBadge tone="gold">{tr.openToPick}</StatusBadge>}
        </span>
      </>
    )}>
      {group.jobs.map(r => <RepairCard key={r.id} r={r} offer={offer} fresh={fresh.has(r.id)} onOpen={() => onOpen(r.id)} groupedBy="unit" />)}
      {offer && (
        <div className="px-4 pb-4 pt-3 [border-top:1px_solid_var(--color-line)]">
          <Button size="touch" variant="secondary" className="w-full" icon={<Icon name="Hand" size="sm" />} loading={picking} onClick={onPickAll}>{tr.pickAll(group.jobs.length)}</Button>
        </div>
      )}
    </ExpandableCard>
  );
}

function ExpandableCard({ label, borderClass, header, children }: { label: string; borderClass: string; header: ReactNode; children: ReactNode }) {
  const [isExpanded, setIsExpanded] = useState(false);
  const jobListId = useId();
  return (
    <section aria-label={label} className={cx('bg-card rounded-card border border-solid flex flex-col overflow-hidden', borderClass)}>
      <button type="button" aria-expanded={isExpanded} aria-controls={jobListId} onClick={() => setIsExpanded(current => !current)}
        className="w-full text-left bg-card flex items-center gap-3 px-4 py-3 min-h-[56px] cursor-pointer hover:bg-muted">
        <span className="flex-1 min-w-0 flex flex-col gap-1.5">{header}</span>
        <span className={cx('text-muted-ink transition-transform duration-200 motion-reduce:transition-none', isExpanded && 'rotate-180')}><Icon name="ChevronDown" size="nav" /></span>
      </button>
      {isExpanded && <div id={jobListId} className="flex flex-col">{children}</div>}
    </section>
  );
}

function TeamList({ jobs }: { jobs: Repair[] }) {
  const tr = usePortalText().repairs;
  if (jobs.length === 0) return <EmptyState icon="Users" title={tr.noTeam} body={tr.noTeamBody} />;
  return (
    <div className="flex flex-col gap-2.5">
      {groupByTechnician(jobs).map(technician => <TechnicianGroupCard key={technician.name.toLowerCase()} technician={technician} />)}
    </div>
  );
}

function TechnicianGroupCard({ technician }: { technician: TechnicianGroup }) {
  const tr = usePortalText().repairs;
  const isUrgent = technician.jobs.some(r => r.urgency === 'urgent');
  return (
    <ExpandableCard label={technician.name} borderClass={isUrgent ? 'border-danger-line' : 'border-line'} header={(
      <>
        <b className="text-heading truncate flex items-center gap-2"><Icon name="UserRound" size="sm" />{technician.name}</b>
        <span className="flex gap-1.5 flex-wrap">
          <StatusBadge tone="neutral">{tr.jobs(technician.jobs.length)}</StatusBadge>
          {isUrgent && <StatusBadge tone="critical">{tr.urgent}</StatusBadge>}
        </span>
      </>
    )}>
      {technician.jobs.map(r => <RepairCard key={r.id} r={r} groupedBy="technician" />)}
    </ExpandableCard>
  );
}

function RepairCard({ r, offer, fresh, groupedBy, onOpen }: { r: Repair; offer?: boolean; fresh?: boolean; groupedBy?: GroupedBy; onOpen?: () => void }) {
  const t = usePortalText();
  const tr = t.repairs;
  const { short, stamp } = usePortalDates();
  const next = r.windows.find(w => Date.parse(w.endsAt) > Date.now());
  const isUrgent = r.urgency === 'urgent' && r.state !== 'resolved';
  const badges = (
    <>
      {fresh && <StatusBadge tone="info" label={t.jobs.newJob} />}
      {isUrgent && <StatusBadge tone="critical">{tr.urgent}</StatusBadge>}
      {r.jobType === 'pass_key' && r.state !== 'resolved' && <StatusBadge tone="info">{tr.passKey}</StatusBadge>}
    </>
  );
  const className = cx('w-full box-border text-left bg-card flex flex-col gap-1.5 min-h-[44px]', groupedBy
    ? 'px-4 py-3 [border-top:1px_solid_var(--color-line)]'
    : cx('rounded-card border border-solid p-4', isUrgent ? 'border-danger-line' : fresh ? 'border-info-line' : 'border-line'));
  const content = (
    <>
      {groupedBy === 'unit' ? (
        <span className="flex items-start gap-2">
          <span className="flex-1 min-w-0 text-copy text-ink [overflow-wrap:anywhere]">{r.title}</span>
          {badges}
        </span>
      ) : (
        <>
          <span className="flex items-center gap-2">
            <b className="text-heading flex-1 min-w-0 truncate">{placeTitle(r, tr.noUnit).title}<span className="text-copy text-muted-ink font-normal"> · {placeTitle(r, tr.noUnit).sub}</span></b>
            {badges}
          </span>
          <span className="text-copy text-ink [overflow-wrap:anywhere]">{r.title}</span>
        </>
      )}
      <span className="text-meta text-muted-ink">{wordFor(t.category, r.category)} · {tr.reported(stamp(r.reportedAt))}{r.beforeCount ? ` · ${tr.photos(r.beforeCount)}` : ''}</span>
      {r.dueOn && r.state !== 'resolved' && r.jobType !== 'urgent' && <span className="text-meta text-ink">{tr.due(short(r.dueOn))}</span>}
      {next && <span className="text-meta text-ink flex items-center gap-1.5"><Icon name="CalendarClock" size="sm" />{tr.goIn(stamp(next.startsAt), hm(next.endsAt))}</span>}
      <span className="flex gap-1.5 flex-wrap pt-0.5">
        {offer ? <StatusBadge tone="gold">{tr.openToPick}</StatusBadge> : <StatusBadge tone={statusOf('maintenance', progress(r)).tone} label={wordFor(t.repairStatus, progress(r))} dot />}
      </span>
    </>
  );
  return onOpen
    ? <button type="button" onClick={onOpen} className={cx(className, 'cursor-pointer', groupedBy && 'hover:bg-muted')}>{content}</button>
    : <div className={className}>{content}</div>;
}

/* ---------- one job, full screen ---------- */

function RepairSheet({ id, onClose, onChanged, onPicked, onDropped }: { id: string; onClose: () => void; onChanged: () => void; onPicked: () => void; onDropped: () => void }) {
  // Closing the sheet leaves nothing of what was done in it.
  useEffect(() => forgetScreen, []);
  const toast = useToast();
  const t = usePortalText();
  const tr = t.repairs;
  const { short, stamp } = usePortalDates();
  const d = useApi<Detail>(`/field/repairs/${id}`);
  const [busy, setBusy] = useState<string | null>(null);
  const [stage, setStage] = useState<'before' | 'after'>('before');
  const [note, setNote] = useState('');
  const [doneNote, setDoneNote] = useState('');
  const [isAskingSupport, setIsAskingSupport] = useState(false);
  const [supportNote, setSupportNote] = useState('');
  const [confirm, ask] = useConfirm();
  const j = d.data?.job;
  const mine = !!d.data?.mine;
  const closed = j?.state === 'resolved';
  const working = mine && !closed;
  // Whether the person has petty cash: without it, the Claim box offers Direct Claim to Me only.
  const me = useApi<Me>(working ? '/claims/me' : null);
  // Stage 5 of the task flow (0465), for a technician: what the job was when it has no kind, who helped on a job with a
  // helper, and Need outsource on a check. Before 0465 the sheet works as it did.
  const { user } = useSession();
  const opts = useApi<RepairOptions>(working && user?.role === 'technician' ? '/field/repair-options' : null);
  const ready = !!opts.data?.ready;
  const fl = tr.flow;
  const [kindId, setKindId] = useState('');
  const [helperId, setHelperId] = useState('');
  const [outsourcing, setOutsourcing] = useState(false);
  useUnsavedWork(!!(note.trim() || doneNote.trim() || supportNote.trim() || kindId || helperId));

  // Once the repair has started, the photos being taken are of the finished work.
  const started = !!j?.startedAt;
  useEffect(() => { if (started) setStage('after'); }, [started]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.removeEventListener('keydown', onKey); document.body.style.overflow = prev; };
  }, [onClose]);

  const refresh = () => { d.reload(); onChanged(); };
  async function act(key: string, fn: () => Promise<unknown>, ok: string, body?: string) {
    setBusy(key);
    try { await fn(); toast({ tone: 'success', title: ok, body }); refresh(); return true; }
    catch (e) { toast({ tone: 'critical', title: t.jobs.notSaved, body: errorMessage(e, t.jobs.checkSignal) }); refresh(); return false; }
    finally { setBusy(null); }
  }
  async function removePhoto(m: MediaItem) {
    const ok = await ask({ title: m.kind === 'video' ? t.jobs.removeVideo : t.jobs.removePhoto, body: t.jobs.removeBody, confirmLabel: t.jobs.remove, cancelLabel: t.jobs.keep, danger: true });
    if (ok === null) return;
    void act('remove', () => api.del(`/maintenance/issues/${id}/photos/${m.id}`), m.kind === 'video' ? t.jobs.videoRemoved : t.jobs.photoRemoved);
  }
  async function removeFile(f: FileDoc) {
    const ok = await ask({ title: tr.removeFile, body: tr.removeFileBody, confirmLabel: t.jobs.remove, cancelLabel: t.jobs.keep, danger: true });
    if (ok === null) return;
    void act('remove', () => api.del(`/maintenance/issues/${id}/documents/${f.id}`), tr.fileRemoved);
  }
  async function dropJob() {
    const ok = await ask({ title: tr.dropAsk, body: tr.dropBody, confirmLabel: tr.dropConfirm, cancelLabel: tr.keepJob, danger: true });
    if (ok === null) return;
    if (await act('drop', () => api.post(`/field/repairs/${id}/drop`, {}), tr.dropped, tr.droppedBody)) onDropped();
  }
  async function uploadFiles(list: FileList) {
    setBusy('files');
    const res = await runEach(Array.from(list), f => uploadTo(`/maintenance/issues/${id}/documents`, { kind: 'pod' })(f), f => f.name);
    setBusy(null);
    toast({ tone: res.ok === 0 ? 'critical' : res.failed.length ? 'warning' : 'success', title: res.ok ? tr.filesAdded(res.ok) : tr.nothingAdded, body: skippedNote(res.failed) || undefined });
    refresh();
  }

  const media = d.data?.media ?? [];
  const counts = { before: media.filter(m => m.stage === 'before').length, after: media.filter(m => m.stage === 'after').length };
  const windows = j?.windows ?? [];
  /* The Claim box lists the claims handed in on this job (kind purchase); the second box, everything else kept on it. */
  const jobFiles = d.data?.files ?? [];
  const claimFiles = jobFiles.filter(f => f.kind === 'purchase');
  const otherFiles = jobFiles.filter(f => f.kind !== 'purchase');
  // Inside its own box a file shows its date only; an older kind (a claim, invoice or receipt) keeps its name too.
  const fileRow = (f: FileDoc) => ({ id: f.id, name: f.fileName, href: f.url, size: f.byteSize,
    label: f.kind === 'purchase' || f.kind === 'pod' ? short(dayInMalaysia(f.uploadedAt)) : `${f.kind in tr.fileKind ? wordFor(tr.fileKind, f.kind) : tr.fileKind.other} · ${short(dayInMalaysia(f.uploadedAt))}`,
    // A claim was also handed in to finance as a receipt: it is cancelled there, not here.
    onRemove: working && f.kind !== 'purchase' ? () => void removeFile(f) : undefined, removeLabel: `${t.jobs.remove} ${f.fileName}` });

  const supportForm = (
    <div className="flex flex-col gap-2">
      <label className="flex flex-col gap-1">
        <span className="text-copy font-semibold">{tr.supportTitle}</span>
        <span className="text-meta text-muted-ink">{tr.supportHint}</span>
        <textarea className={cx(TEXTAREA, 'text-[16px]')} value={supportNote} onChange={e => setSupportNote(e.target.value)} placeholder={tr.supportPh} maxLength={1000} autoFocus />
      </label>
      <Button size="touch" variant="primary" className="w-full" icon={<Icon name="Send" size="sm" />} loading={busy === 'support'}
        disabled={!supportNote.trim()} disabledReason={tr.supportNeedNote}
        onClick={() => void act('support', () => api.post(`/maintenance/issues/${id}/support`, { note: supportNote.trim() }), tr.supportSent, tr.supportSentBody).then(ok => { if (ok) { setIsAskingSupport(false); setSupportNote(''); } })}>{tr.supportSend}</Button>
      <Button size="touch" variant="ghost" className="w-full" onClick={() => setIsAskingSupport(false)}>{tr.form.cancel}</Button>
    </div>
  );
  const supportAskedNote = j?.supportRequestedAt ? (
    <div className="rounded-control bg-warning-bg text-warning p-3 flex flex-col gap-1">
      <span>{tr.supportAsked(stamp(j.supportRequestedAt))}</span>
      {j.supportNote && <span className="text-meta whitespace-pre-wrap [overflow-wrap:anywhere]">{j.supportNote}</span>}
    </div>
  ) : null;
  const hasPhoto = media.length > 0;
  const needKind = ready && !!j && !j.kind && j.jobType !== 'pass_key';
  const named = needKind ? opts.data!.kinds.find(k => k.id === kindId) ?? null : null;
  const withHelper = ready && !!(j?.kind?.withHelper || named?.withHelper);
  const helpers = opts.data?.helpers ?? [];
  const mayOutsource = ready && !!j && j.jobType !== 'pass_key' && (!j.kind || j.kind.asksOutsource);
  const notDoneYet = counts.after === 0 ? tr.needAfter : needKind && !named ? fl.errWhatWasIt : withHelper && !helperId ? fl.errHelper : null;

  let footer: ReactNode = null;
  if (j && d.data?.mayPick) {
    footer = <Button size="touch" variant="primary" className="w-full" icon={<Icon name="Hand" size="sm" />} loading={busy === 'pick'}
      onClick={() => void act('pick', () => api.post(`/field/repairs/${id}/pick`, {}), tr.picked, tr.pickedBody).then(ok => { if (ok) onPicked(); })}>{tr.pickUp}</Button>;
  } else if (j && working && j.waitingForOwner) {
    footer = <p className="m-0 text-copy text-warning text-center">{tr.waitingOwner}</p>;
  } else if (j && working && j.jobType === 'pass_key' && isAskingSupport) {
    footer = supportForm;
  } else if (j && working && j.jobType === 'pass_key') {
    footer = (
      <div className="flex flex-col gap-2">
        {supportAskedNote}
        <Button size="touch" variant="primary" className="w-full" icon={<Icon name="KeyRound" size="sm" />} loading={busy === 'passKeyDone'}
          disabled={!hasPhoto} disabledReason={tr.passKeyNeedPhoto}
          onClick={() => void act('passKeyDone', () => api.post(`/maintenance/issues/${id}/pass-key-done`, {}), tr.passKeyMarked, tr.passKeyMarkedBody)}>{tr.passKeyDone}</Button>
        {!hasPhoto && <span className="text-meta text-muted-ink text-center">{tr.passKeyNeedPhoto}</span>}
        {!j.supportRequestedAt && (
          <Button size="touch" variant="secondary" className="w-full" icon={<Icon name="LifeBuoy" size="sm" />} onClick={() => setIsAskingSupport(true)}>{tr.cantDoIt}</Button>
        )}
      </div>
    );
  } else if (j && working && !j.startedAt) {
    footer = (
      <div className="flex flex-col gap-2">
        <Button size="touch" variant="primary" className="w-full" icon={<Icon name="Play" size="sm" />} loading={busy === 'start'}
          onClick={() => void act('start', () => api.post(`/maintenance/issues/${id}/start`, {}), tr.started, tr.startedBody)}>{tr.start}</Button>
        {d.data?.mayDrop && (
          <Button size="touch" variant="ghost" className="w-full" icon={<Icon name="Undo2" size="sm" />} loading={busy === 'drop'}
            onClick={() => void dropJob()}>{tr.drop}</Button>
        )}
      </div>
    );
  } else if (j && working && !j.endedAt && isAskingSupport) {
    footer = supportForm;
  } else if (j && working && !j.endedAt) {
    footer = (
      <div className="flex flex-col gap-2">
        {supportAskedNote}
        {needKind && (
          <FormRow label={fl.whatWasIt} hint={fl.whatWasItHint}>
            <KindSelect kinds={opts.data!.kinds} value={kindId} onChange={v => { setKindId(v); setHelperId(''); }} />
          </FormRow>
        )}
        {withHelper && (helpers.length ? (
          <FormRow label={fl.helper}>
            <select className={cx(INPUT, 'h-11')} value={helperId} onChange={e => setHelperId(e.target.value)}>
              <option value="" disabled>{fl.pickHelper}</option>
              {helpers.map(h => <option key={h.id} value={h.id}>{h.name}</option>)}
            </select>
          </FormRow>
        ) : <span className="text-meta text-warning">{fl.noHelpers}</span>)}
        <input className={cx(INPUT, 'h-11')} value={doneNote} onChange={e => setDoneNote(e.target.value)} placeholder={tr.whatYouDid} aria-label={tr.whatYouDidLabel} maxLength={1000} />
        <Button size="touch" variant="primary" className="w-full" icon={<Icon name="CircleCheck" size="sm" />} loading={busy === 'end'}
          disabled={!!notDoneYet} disabledReason={notDoneYet ?? undefined}
          onClick={() => void act('end', () => api.post(`/maintenance/issues/${id}/end`, { note: doneNote.trim() || undefined,
            ...(named ? { taskTypeId: named.id } : {}), ...(withHelper && helperId ? { helperTechnicianId: helperId } : {}) }), tr.markedDone, tr.markedDoneBody)}>{tr.markDone}</Button>
        {counts.after === 0 && <span className="text-meta text-muted-ink text-center">{tr.needAfterHint}</span>}
        {(mayOutsource || !j.supportRequestedAt) && (
          <div className={cx('grid gap-2', mayOutsource && !j.supportRequestedAt && 'grid-cols-2')}>
            {mayOutsource && <Button size="touch" variant="secondary" className="w-full" icon={<Icon name="HardHat" size="sm" />} onClick={() => setOutsourcing(true)}>{fl.needContractor}</Button>}
            {!j.supportRequestedAt && (
              <Button size="touch" variant="secondary" className="w-full" icon={<Icon name="LifeBuoy" size="sm" />} onClick={() => setIsAskingSupport(true)}>{tr.needSupport}</Button>
            )}
          </div>
        )}
      </div>
    );
  } else if (j && working && j.endedAt) {
    footer = <p className="m-0 text-copy text-success text-center">{tr.doneAt(hm(j.endedAt), short(dayInMalaysia(j.endedAt)))}</p>;
  } else if (j && closed) {
    footer = <p className="m-0 text-copy text-muted-ink text-center">{j.jobType === 'pass_key' ? tr.passKeyMarked : tr.closed(j.resolvedAt ? short(dayInMalaysia(j.resolvedAt)) : null)}</p>;
  }

  return (
    <div role="dialog" aria-modal="true" aria-label={j ? `${j.unitNumber ?? j.propertyName} ${j.title}` : tr.job} data-repair-sheet
      className="fixed inset-0 z-[55] bg-page flex flex-col">
      <header className="flex-none bg-card [border-bottom:1px_solid_var(--color-line)]">
        <div className="max-w-[560px] mx-auto flex items-center gap-2 px-2 py-2">
        <button type="button" onClick={onClose} aria-label={tr.back} className="w-11 h-11 grid place-items-center rounded-control cursor-pointer text-ink hover:bg-muted">
          <Icon name="ChevronLeft" size="nav" />
        </button>
        <div className="flex-1 min-w-0">
          <div className="text-heading font-semibold truncate">{j ? `${placeTitle(j, tr.noUnit).title} · ${placeTitle(j, tr.noUnit).sub}` : tr.job}</div>
          {j && <div className="text-meta text-muted-ink truncate">{j.title}</div>}
        </div>
        </div>
      </header>

      <div className="flex-1 overflow-y-auto">
        <div className="max-w-[560px] mx-auto px-4 py-4 flex flex-col gap-4 text-copy">
          {d.error && <StaleBanner message={d.error} onRetry={d.reload} />}
          {!j ? <><Skeleton height={120} /><Skeleton height={160} /></> : (
            <>
              <div className="flex gap-1.5 flex-wrap">
                {j.urgency === 'urgent' && !closed && <StatusBadge tone="critical">{tr.urgent}</StatusBadge>}
                {j.jobType === 'pass_key' && !closed && <StatusBadge tone="info">{tr.passKey}</StatusBadge>}
                {j.dueOn && !closed && j.jobType !== 'urgent' && <StatusBadge tone="neutral">{tr.due(short(j.dueOn))}</StatusBadge>}
                <StatusBadge tone="neutral">{wordFor(t.category, j.category)}</StatusBadge>
                {d.data!.mayPick ? <StatusBadge tone="gold">{tr.openToPick}</StatusBadge> : <StatusBadge tone={statusOf('maintenance', progress(j)).tone} label={wordFor(t.repairStatus, progress(j))} dot />}
                {j.blocksUnit && <StatusBadge tone="critical">{tr.unitBlocked}</StatusBadge>}
              </div>

              <section className="flex flex-col gap-1">
                <h2 className="m-0 text-title font-semibold [overflow-wrap:anywhere]">{j.title}</h2>
                {j.detail && <p className="m-0 text-ink whitespace-pre-wrap [overflow-wrap:anywhere]">{j.detail}</p>}
                <span className="text-meta text-muted-ink">{tr.reportedBy(`${j.reporter ?? wordFor(tr.source, j.source)}${j.reporter && j.source !== 'staff' ? ` (${wordFor(tr.source, j.source)})` : ''}`, stamp(j.reportedAt))}</span>
              </section>

              <InfoRow icon="MapPin" label={tr.where}>
                <b>{placeName(j)}</b>
                {j.addressLine && <a href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(j.addressLine)}`} target="_blank" rel="noopener noreferrer"
                  className="min-h-11 flex items-center gap-2 text-ink"><span className="flex-1 min-w-0 underline underline-offset-2">{j.addressLine}</span><span className="text-meta text-muted-ink">{tr.openMap}</span></a>}
              </InfoRow>
              {mine ? (
                d.data!.access.length ? d.data!.access.map(a => (
                  <InfoRow key={a.id} icon="KeyRound" label={a.label}>{a.code && <span className="block font-mono font-semibold text-heading select-all [overflow-wrap:anywhere]">{a.code}</span>}<span className="whitespace-pre-wrap">{a.instruction}</span></InfoRow>
                )) : <InfoRow icon="KeyRound" label={tr.gettingIn}><span className="text-muted-ink">{tr.noAccess}</span></InfoRow>
              ) : d.data!.mayPick && <InfoRow icon="KeyRound" label={tr.gettingIn}><span className="text-muted-ink">{tr.shownOnPick}</span></InfoRow>}
              {mine && d.data!.parking && <InfoRow icon="Car" label={t.jobs.carPark}>{d.data!.parking}</InfoRow>}
              <InfoRow icon="CalendarClock" label={tr.whenGoIn}>
                {windows.length ? windows.map(w => (
                  <span key={w.id} className={cx('block', Date.parse(w.endsAt) < Date.now() && 'text-muted-ink')}>
                    <b className="tabular-nums">{tr.span(stamp(w.startsAt), w.startsAt.slice(0, 10) === w.endsAt.slice(0, 10) ? hm(w.endsAt) : stamp(w.endsAt))}</b>
                    {w.note && <span className="text-muted-ink"> · {w.note}</span>}
                    {Date.parse(w.endsAt) < Date.now() && <span className="text-muted-ink"> {tr.over}</span>}
                    {w.guestStaying && <span className="block text-meta text-warning">{tr.guestStaying}</span>}
                  </span>
                )) : <span className="text-muted-ink">{tr.noTime}</span>}
              </InfoRow>

              <section className="flex flex-col gap-2.5">
                {j.jobType === 'pass_key' ? (
                  <>
                    <AttachmentLabel title={tr.media} count={media.length} hint={working && !hasPhoto ? tr.passKeyNeedPhoto : undefined} />
                    <MediaGallery items={media} upload={working ? uploadTo(`/maintenance/issues/${id}/photos`, { kind: 'after' }, placeName(j)) : undefined}
                      onDone={refresh} onRemove={working ? m => void removePhoto(m) : undefined} addLabel={t.jobs.addPhoto} emptyText={t.jobs.noPhotos} />
                  </>
                ) : (
                  <>
                    <AttachmentLabel title={tr.media} count={media.length} hint={working && j.startedAt && !j.endedAt && counts.after === 0 ? tr.atLeastAfter : undefined} />
                    <Segmented label={tr.beforeOrAfter} className="[&>button]:h-11" value={stage} onChange={setStage} options={[
                      { value: 'before', label: <>{tr.before} <span className="text-muted-ink tabular-nums">{counts.before}</span></> },
                      { value: 'after', label: <>{tr.after} <span className="text-muted-ink tabular-nums">{counts.after}</span></> },
                    ]} />
                    <MediaGallery key={stage} items={media.filter(m => m.stage === stage)} upload={working ? uploadTo(`/maintenance/issues/${id}/photos`, { kind: stage }, placeName(j)) : undefined}
                      onDone={refresh} onRemove={working ? m => void removePhoto(m) : undefined} addLabel={stage === 'before' ? tr.addBefore : tr.addAfter}
                      emptyText={stage === 'before' ? tr.noBefore : tr.noAfter} />
                  </>
                )}
              </section>

              {(working || claimFiles.length > 0) && (
                <section className="flex flex-col gap-2">
                  <AttachmentLabel title={tr.claims} count={claimFiles.length} />
                  {working && <span className="text-meta text-muted-ink">{tr.claimsHint}</span>}
                  <FileList files={claimFiles.map(fileRow)} />
                  {working && <JobClaimBox jobId={id} route={me.data?.route ?? null} t={t} touch onDone={refresh} />}
                </section>
              )}

              {(working || otherFiles.length > 0) && (
                <section className="flex flex-col gap-2">
                  <AttachmentLabel title={tr.podBox} count={otherFiles.length} />
                  {working && <span className="text-meta text-muted-ink">{tr.podHint}</span>}
                  <FileList files={otherFiles.map(fileRow)}
                    add={working ? { label: tr.addFile, hint: tr.addFileHint, accept: 'image/*,application/pdf', multiple: true, busy: busy === 'files', onPick: fl => void uploadFiles(fl) } : undefined} />
                </section>
              )}

              {(mine || d.data!.notes.length > 0) && (
                <section className="flex flex-col gap-2">
                  <AttachmentLabel title={tr.notes} count={d.data!.notes.length} />
                  {d.data!.notes.map((n, k) => (
                    <div key={k} className="rounded-control bg-muted px-3 py-2">
                      <span className="whitespace-pre-wrap [overflow-wrap:anywhere]">{n.note}</span>
                      <span className="block text-meta text-muted-ink">{n.by} · {stamp(n.at)}{n.done ? ` · ${tr.whenFinishing}` : ''}</span>
                    </div>
                  ))}
                  {working && (
                    <div className="flex flex-col gap-2">
                      <textarea className={TEXTAREA} value={note} onChange={e => setNote(e.target.value)} placeholder={tr.notePh} aria-label={tr.newNote} maxLength={1000} />
                      <Button size="touch" variant="secondary" disabled={!note.trim()} disabledReason={tr.writeFirst} loading={busy === 'note'}
                        onClick={() => void act('note', () => api.post(`/field/repairs/${id}/note`, { note: note.trim() }), tr.noteAdded).then(ok => { if (ok) setNote(''); })}>{tr.addNote}</Button>
                    </div>
                  )}
                </section>
              )}
            </>
          )}
        </div>
      </div>

      {footer && (
        <footer className="flex-none max-h-[60dvh] overflow-y-auto bg-card [border-top:1px_solid_var(--color-line)] px-4 pt-3 pb-[max(12px,env(safe-area-inset-bottom))]">
          <div className="max-w-[560px] mx-auto">{footer}</div>
        </footer>
      )}
      {outsourcing && j && <OutsourceSheet job={j} onClose={() => setOutsourcing(false)}
        onSent={n => { setOutsourcing(false); toast({ tone: 'success', title: fl.sentContractor, body: fl.sentContractorBody(n) }); refresh(); }} />}
      {confirm}
    </div>
  );
}

/** The phone's Need outsource (stage 5 of the task flow, migration 0465): the technician's check found work for a
 *  contractor. He picks the kinds of repair, says what is wrong and adds photos of it; each kind becomes its own job
 *  waiting for the office to arrange a contractor, with his photos, and his check ends (it counts as done). */
function OutsourceSheet({ job, onClose, onSent }: { job: Repair; onClose: () => void; onSent: (jobs: number) => void }) {
  const toast = useToast();
  const t = usePortalText();
  const tf = t.repairs.form;
  const fl = t.repairs.flow;
  const picked = usePickedMedia();
  const [f, setF] = useState({ categories: [] as string[], title: '', urgency: 'normal', detail: '' });
  const [error, setError] = useState<{ categories?: string; title?: string; photos?: string; form?: string }>({});
  const [busy, setBusy] = useState(false);
  const [sending, setSending] = useState(false);
  useUnsavedWork(!!(f.categories.length || f.title.trim() || f.detail.trim() || picked.files.length));
  // Escape closes this sheet only, not the job under it.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key !== 'Escape') return; e.stopPropagation(); if (!busy) onClose(); };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [busy, onClose]);
  const toggle = (c: string) => {
    setF(x => ({ ...x, categories: x.categories.includes(c) ? x.categories.filter(v => v !== c) : [...x.categories, c] }));
    setError(x => ({ ...x, categories: undefined }));
  };

  async function send() {
    const bad = { categories: f.categories.length ? undefined : fl.errKinds, title: f.title.trim() ? undefined : fl.errWrong, photos: picked.files.length ? undefined : fl.errPhoto };
    if (Object.values(bad).some(Boolean)) { setError(bad); return; }
    setBusy(true); setError({});
    let ids: string[];
    try {
      ids = (await api.post<{ ids: string[] }>(`/maintenance/issues/${job.id}/need-outsource`,
        { categories: f.categories, title: f.title.trim(), detail: f.detail.trim() || undefined, urgency: f.urgency })).ids;
    } catch (e) {
      const fields = e instanceof ApiFailure ? e.fields ?? {} : {};
      setError({ categories: fields.categories, title: fields.title, form: fields.categories || fields.title ? undefined : errorMessage(e, tf.notSent) });
      setBusy(false); return;
    }
    // The photos go to each new job, so whoever arranges one sees the problem.
    setSending(true);
    const failed = await picked.send(placeName(job), ...ids);
    if (failed.length) toast({ tone: 'warning', title: tf.someNotAdded, body: tf.notAdded(failed.join(', ')) });
    onSent(ids.length);
  }

  return (
    <div role="dialog" aria-modal="true" aria-label={fl.needContractor} className="fixed inset-0 z-[56] bg-page flex flex-col">
      <header className="flex-none bg-card [border-bottom:1px_solid_var(--color-line)]">
        <div className="max-w-[560px] mx-auto flex items-center gap-2 px-2 py-2">
        <button type="button" onClick={onClose} disabled={busy} aria-label={tf.cancel} className="w-11 h-11 grid place-items-center rounded-control cursor-pointer text-ink hover:bg-muted">
          <Icon name="X" size="nav" />
        </button>
        <div className="flex-1 min-w-0">
          <div className="text-heading font-semibold truncate">{fl.needContractor}</div>
          <div className="text-meta text-muted-ink truncate">{placeName(job)} · {job.title}</div>
        </div>
        </div>
      </header>
      <div className="flex-1 overflow-y-auto">
        <div className="max-w-[560px] mx-auto px-4 py-4 flex flex-col gap-3.5">
          <p className="m-0 text-copy text-muted-ink">{fl.needContractorHint}</p>
          <div className="flex flex-col gap-1.5 min-w-0">
            <span id="outsource-kinds" className="text-meta font-medium text-muted-ink">{fl.kinds}</span>
            <div role="group" aria-labelledby="outsource-kinds" className="ds-choice">
              {Object.keys(CATEGORY).map(c => (
                <button key={c} type="button" aria-pressed={f.categories.includes(c)} onClick={() => toggle(c)}>{wordFor(t.category, c)}</button>
              ))}
            </div>
            {error.categories && <span className="text-meta text-danger">{error.categories}</span>}
          </div>
          <FormRow label={fl.wrong} error={error.title}>
            <input className={cx(INPUT, 'h-11')} value={f.title} onChange={e => { setF(x => ({ ...x, title: e.target.value })); setError(x => ({ ...x, title: undefined })); }} placeholder={fl.wrongPh} maxLength={160} />
          </FormRow>
          <FormRow label={tf.urgency}>
            <select className={cx(INPUT, 'h-11')} value={f.urgency} onChange={e => setF(x => ({ ...x, urgency: e.target.value }))}>
              <option value="normal">{tf.normal}</option><option value="urgent">{tf.urgent}</option>
            </select>
          </FormRow>
          <FormRow label={tf.details}>
            <textarea className={TEXTAREA} value={f.detail} onChange={e => setF(x => ({ ...x, detail: e.target.value }))} placeholder={tf.detailsPh} maxLength={2000} />
          </FormRow>
          <ProblemPhotos picked={picked} sending={sending} label={fl.photos} />
          {error.photos && !picked.files.length && <span className="text-meta text-danger">{error.photos}</span>}
          {error.form && <span className="text-meta text-danger" role="alert">{error.form}</span>}
        </div>
      </div>
      <footer className="flex-none bg-card [border-top:1px_solid_var(--color-line)] px-4 pt-3 pb-[max(12px,env(safe-area-inset-bottom))]">
        <div className="max-w-[560px] mx-auto">
          <Button size="touch" variant="primary" className="w-full" icon={<Icon name="Send" size="sm" />} loading={busy} onClick={() => void send()}>{fl.sendContractor}</Button>
        </div>
      </footer>
    </div>
  );
}

function InfoRow({ icon, label, children }: { icon: string; label: string; children: ReactNode }) {
  return (
    <div className="flex gap-3 rounded-control bg-card border border-solid border-line px-3 py-2.5">
      <span className="text-muted-ink pt-0.5"><Icon name={icon} size="sm" /></span>
      <div className="flex-1 min-w-0 [overflow-wrap:anywhere]"><span className="block text-meta text-muted-ink">{label}</span>{children}</div>
    </div>
  );
}

/* ---------- report a new problem ---------- */

interface UnitName { id: string; unitNumber: string; propertyId: string; propertyName: string }
const OTHERS_UNIT = 'others';

/** The office's "Add maintenance job" form on the phone: building, unit, the problem, its category and urgency, and
 *  photos of it. It lands on the Maintenance screen as an open job.
 *  A technician first says who does it (stage 5 of the task flow, migration 0465): "I'll do it" names the job from the
 *  job list and makes it his at once; "Hand to the office" is the problem as before, and it waits for the office.
 *  onDone says which way it went (null: the form as before 0465, or a cleaner's). */
function ReportSheet({ onClose, onDone }: { onClose: () => void; onDone: (way: ReportWay | null) => void }) {
  const units = useApi<{ data: UnitName[] }>('/field/units');
  const { user } = useSession();
  const opts = useApi<RepairOptions>(user?.role === 'technician' ? '/field/repair-options' : null);
  const ready = !!opts.data?.ready;
  const toast = useToast();
  const t = usePortalText();
  const tf = t.repairs.form;
  const fl = t.repairs.flow;
  const picked = usePickedMedia();
  const [way, setWay] = useState<ReportWay | ''>('');
  const [f, setF] = useState({ building: '', unitId: '', title: '', category: '', urgency: 'normal', detail: '', taskTypeId: '', checkTarget: '', words: '' });
  const [busy, setBusy] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<{ unitId?: string; title?: string; category?: string; detail?: string; taskTypeId?: string; checkTarget?: string; words?: string; form?: string }>({});
  const inBuildingJob = f.unitId === OTHERS_UNIT;
  useUnsavedWork(!!(f.unitId || f.title.trim() || f.category || f.detail.trim() || f.taskTypeId || f.words.trim() || picked.files.length));
  const mineForm = ready && way === 'mine';
  const kind = mineForm ? opts.data!.kinds.find(k => k.id === f.taskTypeId) ?? null : null;
  // A technician's phone waits for the job list before showing the form, so it never changes under his thumb.
  const waiting = user?.role === 'technician' && !opts.data && !opts.error;
  const all = units.data?.data ?? [];
  const buildings = useMemo(() => [...new Map(all.map(u => [u.propertyId, buildingName(u.propertyName)])).entries()].map(([id, name]) => ({ id, name })), [all]);
  const inBuilding = all.filter(u => u.propertyId === f.building);
  useEffect(() => { if (buildings.length === 1 && !f.building) setF(x => ({ ...x, building: buildings[0].id })); }, [buildings, f.building]);

  async function save() {
    const where = { unitId: f.unitId ? undefined : tf.errUnit, detail: inBuildingJob && !f.detail.trim() ? tf.errWhere : undefined };
    const bad = mineForm
      ? { ...where, taskTypeId: f.taskTypeId ? undefined : fl.errJob, checkTarget: kind?.needsCheckTarget && !f.checkTarget ? fl.errCheck : undefined,
          words: kind?.needsFreeText && !f.words.trim() ? fl.errWords : undefined }
      : { ...where, title: f.title.trim() ? undefined : tf.errTitle, category: f.category ? undefined : tf.errKind };
    if (Object.values(bad).some(Boolean)) { setError(bad); return; }
    setBusy(true); setError({});
    const place = f.unitId === OTHERS_UNIT ? { propertyId: f.building } : { unitId: f.unitId };
    const body = mineForm
      ? { ...place, mine: true, taskTypeId: f.taskTypeId, ...(kind?.needsCheckTarget ? { checkTarget: f.checkTarget } : {}),
          ...(kind?.needsFreeText ? { title: f.words.trim() } : {}), detail: f.detail.trim() || undefined }
      : { ...place, title: f.title.trim(), detail: f.detail.trim() || undefined, category: f.category, urgency: f.urgency, ...(ready ? { handToOffice: true } : {}) };
    let id: string;
    try {
      id = (await api.post<{ id: string }>('/maintenance/issues', body)).id;
    } catch (e) {
      const fields = e instanceof ApiFailure ? e.fields ?? {} : {};
      setError({ unitId: fields.unitId ?? fields.unitNumber ?? fields.propertyId, category: fields.category, detail: fields.detail && tf.errWhere,
        ...(mineForm ? { words: fields.title, taskTypeId: fields.taskTypeId, checkTarget: fields.checkTarget } : { title: fields.title }),
        form: fields.title || fields.category || fields.detail || fields.taskTypeId || fields.checkTarget ? undefined : errorMessage(e, tf.notSent) });
      setBusy(false); return;
    }
    if (picked.files.length) {
      setSending(true);
      const failed = await picked.send(f.unitId === OTHERS_UNIT ? buildings.find(b => b.id === f.building)?.name ?? '' : inBuilding.filter(u => u.id === f.unitId).map(u => `${buildingName(u.propertyName)} ${u.unitNumber}`)[0] ?? '', id);
      if (failed.length) toast({ tone: 'warning', title: tf.someNotAdded, body: tf.notAdded(failed.join(', ')) });
    }
    onDone(ready ? way || null : null);
  }

  return (
    <div role="dialog" aria-modal="true" aria-label={tf.title} className="fixed inset-0 z-[55] bg-page flex flex-col">
      <header className="flex-none bg-card [border-bottom:1px_solid_var(--color-line)]">
        <div className="max-w-[560px] mx-auto flex items-center gap-2 px-2 py-2">
        <button type="button" onClick={onClose} disabled={busy} aria-label={tf.cancel} className="w-11 h-11 grid place-items-center rounded-control cursor-pointer text-ink hover:bg-muted">
          <Icon name="X" size="nav" />
        </button>
        <div className="flex-1 min-w-0 text-heading font-semibold">{tf.title}</div>
        </div>
      </header>
      <div className="flex-1 overflow-y-auto">
        <div className="max-w-[560px] mx-auto px-4 py-4 flex flex-col gap-3.5">
          {units.error && <StaleBanner message={units.error} onRetry={units.reload} />}
          {waiting ? <><Skeleton height={64} /><Skeleton height={64} /></> : <>
          {ready && (
            <ChoiceChips label={fl.who} required value={way} onChange={v => { setWay(v); setError({}); }}
              options={[{ value: 'mine', label: fl.mine }, { value: 'office', label: fl.handOver }]}
              help={way === 'mine' ? fl.mineHint : way === 'office' ? fl.handOverHint : undefined} />
          )}
          {(!ready || way) && <>
          <FormRow label={tf.building}>
            <select className={cx(INPUT, 'h-11')} value={f.building} onChange={e => setF(x => ({ ...x, building: e.target.value, unitId: '' }))}>
              <option value="" disabled>{units.loading ? t.common.loading : tf.pickBuilding}</option>
              {buildings.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}
            </select>
          </FormRow>
          <FormRow label={tf.unit} error={error.unitId}>
            <select className={cx(INPUT, 'h-11')} value={f.unitId} disabled={!f.building} onChange={e => { setF(x => ({ ...x, unitId: e.target.value })); setError(x => ({ ...x, unitId: undefined })); }}>
              <option value="" disabled>{f.building ? tf.pickUnit : tf.pickBuildingFirst}</option>
              {inBuilding.map(u => <option key={u.id} value={u.id}>{u.unitNumber}</option>)}
              <option value={OTHERS_UNIT}>{tf.othersUnit}</option>
            </select>
          </FormRow>
          {mineForm ? <>
          <FormRow label={fl.job} error={error.taskTypeId}>
            <KindSelect kinds={opts.data!.kinds} value={f.taskTypeId}
              onChange={v => { setF(x => ({ ...x, taskTypeId: v, checkTarget: '', words: '' })); setError(x => ({ ...x, taskTypeId: undefined, checkTarget: undefined, words: undefined })); }} />
          </FormRow>
          {kind?.needsCheckTarget && (
            <FormRow label={fl.checkWhat} error={error.checkTarget}>
              <select className={cx(INPUT, 'h-11')} value={f.checkTarget} onChange={e => { setF(x => ({ ...x, checkTarget: e.target.value })); setError(x => ({ ...x, checkTarget: undefined })); }}>
                <option value="" disabled>{tf.pickOne}</option>
                {CHECK_TARGETS.map(v => <option key={v} value={v}>{wordFor(t.category, v)}</option>)}
              </select>
            </FormRow>
          )}
          {kind?.needsFreeText && (
            <FormRow label={fl.words} error={error.words}>
              <input className={cx(INPUT, 'h-11')} value={f.words} onChange={e => { setF(x => ({ ...x, words: e.target.value })); setError(x => ({ ...x, words: undefined })); }} placeholder={fl.wordsPh} maxLength={160} />
            </FormRow>
          )}
          </> : <>
          <FormRow label={tf.what} error={error.title}>
            <input className={cx(INPUT, 'h-11')} value={f.title} onChange={e => { setF(x => ({ ...x, title: e.target.value })); setError(x => ({ ...x, title: undefined })); }} placeholder={tf.whatPh} maxLength={160} />
          </FormRow>
          <div className="grid grid-cols-2 gap-3">
            <FormRow label={tf.kind} error={error.category}>
              <select className={cx(INPUT, 'h-11')} value={f.category} onChange={e => { setF(x => ({ ...x, category: e.target.value })); setError(x => ({ ...x, category: undefined })); }}>
                <option value="" disabled>{tf.pickOne}</option>
                {Object.keys(CATEGORY).map(v => <option key={v} value={v}>{wordFor(t.category, v)}</option>)}
              </select>
            </FormRow>
            <FormRow label={tf.urgency}>
              <select className={cx(INPUT, 'h-11')} value={f.urgency} onChange={e => setF(x => ({ ...x, urgency: e.target.value }))}>
                <option value="normal">{tf.normal}</option><option value="urgent">{tf.urgent}</option>
              </select>
            </FormRow>
          </div>
          </>}
          <FormRow label={inBuildingJob ? tf.where : tf.details} error={error.detail}>
            <textarea className={TEXTAREA} value={f.detail} onChange={e => { setF(x => ({ ...x, detail: e.target.value })); setError(x => ({ ...x, detail: undefined })); }}
              placeholder={inBuildingJob ? tf.wherePh : tf.detailsPh} maxLength={2000} />
          </FormRow>
          <ProblemPhotos picked={picked} sending={sending} />
          </>}
          </>}
          {error.form && <span className="text-meta text-danger" role="alert">{error.form}</span>}
        </div>
      </div>
      {!waiting && (!ready || way) && (
        <footer className="flex-none bg-card [border-top:1px_solid_var(--color-line)] px-4 pt-3 pb-[max(12px,env(safe-area-inset-bottom))]">
          <div className="max-w-[560px] mx-auto"><Button size="touch" variant="primary" className="w-full" loading={busy} onClick={() => void save()}>{mineForm ? fl.sendMine : tf.send}</Button></div>
        </footer>
      )}
    </div>
  );
}
