import { useMemo, useState } from 'react';
import { Modal } from '../components/Modal';
import { Button } from '../components/Button';
import { ConfirmButton } from '../components/ConfirmDialog';
import { DataTable, type Column } from '../components/DataTable';
import { ChoiceChips } from '../components/ChoiceChips';
import { Field } from '../components/Field';
import { Switch } from '../components/Switch';
import { DateField, MoneyInput } from '../components/inputs';
import { StaleBanner } from '../components/DataState';
import { Skeleton } from '../components/States';
import { StatusBadge } from '../components/StatusBadge';
import { HistoryDisclosure } from '../components/RecordHistory';
import { useToast } from '../components/Toast';
import Icon from '../components/Icon';
import { useApi } from '../lib/useApi';
import { api, ApiFailure, errorMessage } from '../lib/api';
import { rm, date, dateShort, plural } from '../lib/format';
import { INPUT } from '../components/ops/OpsUi';
import {
  TASK_CATEGORIES, TASK_CATEGORY_LABEL, TASK_FLAGS, TASK_FLAG_LABEL, TASK_FLAG_HINT, NAME_MAX, flagSummary, defaultPriceFrom, priceOn,
  type TaskCategory, type TaskFlag, type TaskFlags, type TaskPrice,
} from '../lib/maintenanceTaskTypes';

/* ---------- the API's shape (functions/api/maintenance/task-types.ts) ---------- */

interface JobKind extends TaskFlags {
  id: string; code: string | null; category: TaskCategory; name: string; sortOrder: number; active: boolean; updatedAt: string;
  /** In force today, the next change after today, and every dated price, newest first. */
  price: TaskPrice | null; next: TaskPrice | null; prices: TaskPrice[];
}
interface Payload { ready: boolean; today: string; types: JobKind[]; mayEdit: boolean }

const money = (sen: number | null | undefined) => (sen == null ? 'Not set' : rm(sen));

/** Maintenance > Job list (migration 0459; chew's task flow, 9 Dec 2026): every kind of job a technician can be sent to
 *  do, by category, with what the Maintenance department charges for it (its income) and what the technician is paid.
 *  Management, or someone given "Maintenance job list" on Users and roles, adds and changes them; the rest of the
 *  office reads them. Nothing uses the prices yet: the jobs take them in the next steps of the task flow. */
export function MaintenanceJobList() {
  const { data, error, loading, reload } = useApi<Payload>('/maintenance/task-types');
  const [openId, setOpenId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [showRetired, setShowRetired] = useState(false);
  const kinds = data?.types ?? [];
  const rows = useMemo(() => kinds.filter(k => showRetired || k.active), [kinds, showRetired]);
  const open = kinds.find(k => k.id === openId) ?? null;
  const mayEdit = !!data?.mayEdit;

  const columns = useMemo<Column<JobKind>[]>(() => [
    { key: 'category', label: 'Category', type: 'status', value: k => k.category, status: k => ({ label: TASK_CATEGORY_LABEL[k.category], tone: 'neutral' }), width: 150 },
    { key: 'name', label: 'Job', value: k => k.name, hideable: false, width: 280, sub: k => flagSummary(k) || null, render: k => <span className="font-semibold">{k.name}</span> },
    { key: 'deptCharge', label: 'Department charge', type: 'money', value: k => k.price?.deptCharge ?? null, width: 170 },
    { key: 'techPay', label: 'Technician pay', type: 'money', value: k => k.price?.techPay ?? null, width: 150 },
    { key: 'since', label: 'Since', type: 'date', value: k => k.price?.effectiveFrom ?? null, width: 140,
      sub: k => (k.next ? `Changes ${dateShort(k.next.effectiveFrom)}` : null) },
    { key: 'status', label: 'Status', type: 'status', value: k => (!k.active ? 'retired' : k.price ? 'active' : 'unpriced'), width: 140,
      status: k => (!k.active ? { label: 'Retired', tone: 'neutral' } : k.price ? { label: 'Active', tone: 'success' } : { label: 'No price yet', tone: 'warning' }) },
  ], []);

  if (data && !data.ready) {
    return (
      <section className="bg-card rounded-card border border-solid border-line-soft p-4 sm:p-5 max-w-[760px] text-meta text-muted-ink">
        The job list arrives with a database update (migration 0459) that is not applied yet.
      </section>
    );
  }
  const activeN = kinds.filter(k => k.active).length;
  const unpriced = kinds.filter(k => k.active && !k.price).length;

  return (
    <div className="flex flex-col gap-3">
      <p className="m-0 text-meta text-muted-ink max-w-[900px]">
        What a technician can be sent to do. The department charge is what the Maintenance department earns for one job; the technician pay is what the
        technician gets. Both count on the day the technician finishes the job, at the prices in force that day. What the owner pays is decided when the
        job is closed.{mayEdit ? '' : ' Only management changes the job list.'}
      </p>
      {error && <StaleBanner message={error} onRetry={reload} />}
      {!data && loading ? <Skeleton height={320} /> : (
        <DataTable<JobKind>
          id="maintenance.job-list" urlPrefix="jl." columns={columns} rows={rows} rowKey={k => k.id}
          pageSize={0} noun={['job', 'jobs']} exportName="maintenance-job-list"
          rowTone={k => (k.active ? null : 'muted')} onRowClick={k => setOpenId(k.id)}
          filtered={!showRetired && kinds.some(k => !k.active)} onClearFilters={() => setShowRetired(true)}
          toolbar={<span className="text-copy text-muted-ink">
            {plural(activeN, 'job')}{unpriced ? ` · ${unpriced} with no price yet` : ''}
          </span>}
          actions={<>
            <label className="flex items-center gap-1.5 text-meta text-muted-ink cursor-pointer">
              <input type="checkbox" checked={showRetired} onChange={e => setShowRetired(e.target.checked)} />
              Show retired
            </label>
            {mayEdit && <Button size="sm" variant="primary" icon={<Icon name="Plus" size="sm" />} onClick={() => setCreating(true)}>Add to job list</Button>}
          </>}
          empty={{ title: 'No jobs on the list yet', icon: 'ListChecks',
            body: mayEdit ? 'Add the kinds of job a technician can be sent to do, with their charge and pay.' : 'Management adds the kinds of job a technician can be sent to do.',
            action: mayEdit ? { label: 'Add to job list', onClick: () => setCreating(true) } : undefined }}
        />
      )}

      {creating && data && <JobKindModal today={data.today} mayEdit={mayEdit} onClose={() => setCreating(false)}
        onChanged={reload} onSaved={() => { setCreating(false); reload(); }} />}
      {open && data && <JobKindModal key={open.id} kind={open} today={data.today} mayEdit={mayEdit} onClose={() => setOpenId(null)}
        onChanged={reload} onSaved={() => { setOpenId(null); reload(); }} />}
    </div>
  );
}

/** Add a kind of job, or open one: its name, category and what it asks for, its dated prices, and its history. */
function JobKindModal({ kind, today, mayEdit, onClose, onChanged, onSaved }: {
  kind?: JobKind; today: string; mayEdit: boolean; onClose: () => void;
  /** Something was written but the dialog stays open (a dated price taken away, half a save). */
  onChanged: () => void;
  /** Saved: the dialog closes and the list reloads. */
  onSaved: () => void;
}) {
  const toast = useToast();
  const current = kind ? priceOn(kind.prices, today) : null;
  const [name, setName] = useState(kind?.name ?? '');
  const [category, setCategory] = useState<TaskCategory | ''>(kind?.category ?? '');
  const [flags, setFlags] = useState<TaskFlags>(() => Object.fromEntries(TASK_FLAGS.map(f => [f, kind?.[f] ?? false])) as TaskFlags);
  const [from, setFrom] = useState(() => defaultPriceFrom(kind?.prices ?? [], today));
  // A change starts from the prices in force, so only what changes is typed; a blank stays "not set".
  const [charge, setCharge] = useState<number | null>(current?.deptCharge ?? null);
  const [pay, setPay] = useState<number | null>(current?.techPay ?? null);
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});

  // A job sent straight to a contractor has no technician: it cannot also ask Need outsource or take a helper.
  const setFlag = (f: TaskFlag, on: boolean) => setFlags(cur => {
    const next = { ...cur, [f]: on };
    if (f === 'directOutsource' && on) { next.asksOutsource = false; next.withHelper = false; }
    if ((f === 'asksOutsource' || f === 'withHelper') && on) next.directOutsource = false;
    return next;
  });
  const trimmed = name.replace(/\s+/g, ' ').trim();
  const detailsChanged = !kind || trimmed !== kind.name || category !== kind.category || TASK_FLAGS.some(f => flags[f] !== kind[f]);
  const priceTyped = current ? charge !== current.deptCharge || pay !== current.techPay : charge != null || pay != null;
  const ready = !!trimmed && !!category && (!priceTyped || !!from) && (!priceTyped || charge != null || pay != null);

  async function save() {
    if (!ready || busy) return;
    setBusy(true); setErrors({});
    let wrote = false;
    try {
      const price = priceTyped ? { effectiveFrom: from, deptCharge: charge, techPay: pay } : undefined;
      if (!kind) {
        await api.post('/maintenance/task-types', { category, name: trimmed, ...flags, ...(price ? { price } : {}) });
        toast({ tone: 'success', title: `${trimmed} added to the job list.` });
        onSaved();
        return;
      }
      if (detailsChanged) { await api.patch(`/maintenance/task-types/${kind.id}`, { category, name: trimmed, ...flags }); wrote = true; }
      if (price) await api.put(`/maintenance/task-types/${kind.id}/prices`, price);
      toast({ tone: 'success', title: `${trimmed} saved.`, body: price ? `The new prices apply from ${date(from)}.` : undefined });
      onSaved();
    } catch (e) {
      if (e instanceof ApiFailure && e.fields) setErrors(e.fields);
      if (wrote) onChanged();
      toast({ tone: 'critical', title: wrote ? 'The details were saved, the prices were not.' : 'Not saved.', body: errorMessage(e, 'Try again in a moment.') });
    } finally { setBusy(false); }
  }

  async function setActive(active: boolean) {
    if (!kind) return;
    try {
      await api.patch(`/maintenance/task-types/${kind.id}`, { active });
      toast({ tone: 'success', title: active ? `${kind.name} is back on the job list.` : `${kind.name} retired.`, body: active ? undefined : 'No new job can use it. Jobs that used it keep it.' });
      onSaved();
    } catch (e) { toast({ tone: 'critical', title: 'Not changed.', body: errorMessage(e, 'Try again in a moment.') }); }
  }

  async function removePrice(p: TaskPrice) {
    if (!kind) return;
    try {
      await api.del(`/maintenance/task-types/${kind.id}/prices?from=${p.effectiveFrom}`);
      toast({ tone: 'success', title: `The prices from ${date(p.effectiveFrom)} were taken away.` });
      onChanged();
    } catch (e) { toast({ tone: 'critical', title: 'Not taken away.', body: errorMessage(e, 'Try again in a moment.') }); }
  }

  return (
    <Modal title={kind ? kind.name : 'Add a job to the job list'} eyebrow="Maintenance job list" size="md" onClose={onClose} busy={busy}
      dirty={mayEdit && ((!!kind && detailsChanged) || priceTyped || (!kind && !!trimmed))}
      sub={kind ? `${TASK_CATEGORY_LABEL[kind.category]}${kind.active ? '' : ' · Retired'}` : 'A kind of job a technician can be sent to do.'}
      footer={mayEdit ? <>
        {kind && (kind.active
          ? <ConfirmButton variant="secondary" onConfirm={() => setActive(false)} confirm={{ title: `Retire ${kind.name}?`,
              body: 'No new job can use it. Jobs that already used it keep it and its prices. You can bring it back later.', confirmLabel: 'Retire' }}>Retire</ConfirmButton>
          : <Button size="sm" variant="secondary" onClick={() => void setActive(true)}>Bring back</Button>)}
        <div className="flex-1" />
        <Button size="sm" variant="secondary" onClick={onClose}>Cancel</Button>
        <Button size="sm" variant="primary" loading={busy} onClick={() => void save()}
          disabled={!ready || (!!kind && !detailsChanged && !priceTyped)}
          disabledReason={!trimmed ? 'Enter the job\'s name.' : !category ? 'Pick a category.' : !from ? 'Pick the date the prices start.'
            : priceTyped && charge == null && pay == null ? 'Enter the department charge, the technician pay or both.' : 'Change something first.'}>
          {kind ? 'Save' : 'Add to job list'}
        </Button>
      </> : <Button size="sm" variant="secondary" onClick={onClose}>Close</Button>}>
      <Field label="Name" value={name} onChange={e => setName(e.target.value)} maxLength={NAME_MAX} placeholder="Change holder & battery"
        disabled={!mayEdit} error={errors.name} />
      <ChoiceChips<TaskCategory> label="Category" value={category} onChange={setCategory} disabled={!mayEdit} required
        options={TASK_CATEGORIES.map(c => ({ value: c, label: TASK_CATEGORY_LABEL[c] }))} help={errors.category} />

      <div className="flex flex-col gap-2.5">
        <span className="text-meta font-medium text-muted-ink">What it asks for</span>
        {TASK_FLAGS.map(f => (
          <div key={f} className="flex items-start gap-3">
            <Switch checked={flags[f]} onChange={on => setFlag(f, on)} label={TASK_FLAG_LABEL[f]} disabled={!mayEdit} />
            <div className="flex flex-col min-w-0">
              <span className="text-copy font-medium">{TASK_FLAG_LABEL[f]}</span>
              <span className="text-meta text-muted-ink">{TASK_FLAG_HINT[f]}</span>
              {errors[f] && <span className="text-meta text-danger" role="alert">{errors[f]}</span>}
            </div>
          </div>
        ))}
      </div>

      <div className="flex flex-col gap-2">
        <span className="text-meta font-medium text-muted-ink">Prices</span>
        {kind && (kind.prices.length === 0
          ? <span className="text-meta text-muted-ink">No price yet.</span>
          : (
            <div className="flex flex-col rounded-control border border-solid border-line-soft">
              {kind.prices.map(p => (
                <div key={p.effectiveFrom} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-3 py-2 [&+&]:[border-top:1px_solid_var(--color-line-soft)]">
                  <span className="w-[110px] tabular-nums">From {dateShort(p.effectiveFrom)}</span>
                  <span className="flex-1 min-w-[180px] text-meta"><span className="text-muted-ink">Charge</span> {money(p.deptCharge)} · <span className="text-muted-ink">Pay</span> {money(p.techPay)}</span>
                  <StatusBadge size="sm" tone={p === current ? 'success' : p.effectiveFrom > today ? 'info' : 'neutral'}
                    label={p === current ? 'In force' : p.effectiveFrom > today ? 'Scheduled' : 'Earlier'} />
                  {mayEdit && <ConfirmButton variant="tertiary" onConfirm={() => removePrice(p)} confirm={{ title: `Take away the prices from ${date(p.effectiveFrom)}?`,
                    body: 'The prices before that date apply again from then.', confirmLabel: 'Take away' }}>Remove</ConfirmButton>}
                </div>
              ))}
            </div>
          ))}
        {mayEdit && (
          <div className="flex flex-col gap-2 px-3 py-[11px] rounded-control bg-page border border-solid border-line">
            <span className="text-copy font-medium">{kind?.prices.length ? 'New prices' : kind ? 'First prices' : 'First prices (optional)'}</span>
            <div className="grid grid-cols-[repeat(auto-fit,minmax(150px,1fr))] gap-3 items-start">
              <DateField label="From" value={from} onChange={setFrom} error={errors.effectiveFrom} />
              <div className="flex flex-col gap-1.5">
                <span className="text-meta font-medium text-muted-ink">Department charge</span>
                <MoneyInput prefix className={INPUT} valueSen={charge} onChangeSen={setCharge} aria-label="Department charge" placeholder="0.00" />
                {errors.deptCharge && <span className="text-meta text-danger" role="alert">{errors.deptCharge}</span>}
              </div>
              <div className="flex flex-col gap-1.5">
                <span className="text-meta font-medium text-muted-ink">Technician pay</span>
                <MoneyInput prefix className={INPUT} valueSen={pay} onChangeSen={setPay} aria-label="Technician pay" placeholder="0.00" />
                {errors.techPay && <span className="text-meta text-danger" role="alert">{errors.techPay}</span>}
              </div>
            </div>
            <span className="text-meta text-muted-ink">Jobs the technician finishes on or after this date take these prices. Leave one blank if it is not known yet.</span>
          </div>
        )}
      </div>

      {/* Wrapped: the dialog body is a flex column that would squash the box (it clips its overflow) to its border. */}
      {kind && <div className="shrink-0"><HistoryDisclosure entity="maintenance_task_types" id={kind.id} refreshKey={`${kind.updatedAt}:${kind.prices.length}:${current?.effectiveFrom ?? ''}`} /></div>}
    </Modal>
  );
}
