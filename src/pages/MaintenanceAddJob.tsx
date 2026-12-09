import { useState } from 'react';
import { Button } from '../components/Button';
import { ChoiceChips } from '../components/ChoiceChips';
import { UnitPicker } from '../components/UnitPicker';
import { DateField } from '../components/inputs';
import { useApi } from '../lib/useApi';
import { api, ApiFailure, errorMessage } from '../lib/api';
import { useToast } from '../components/Toast';
import { buildingName } from '../lib/format';
import type { RosterUnit } from '../lib/useUnitRoster';
import {
  OpsModal, FormRow, INPUT, TEXTAREA, AssigneePicker, useTechnicians, ProblemPhotos, usePickedMedia, MaintenanceJobForm, PassKeyJobForm, IN_BUILDING,
} from '../components/ops/OpsUi';
import {
  TASK_CATEGORIES, TASK_CATEGORY_LABEL, CHECK_TARGETS, CHECK_TARGET_LABEL, PASS_KEY_CODE, TITLE_MAX, type TaskCategory, type CheckTarget,
} from '../lib/maintenanceTaskTypes';

interface Kind { id: string; code: string | null; category: TaskCategory; name: string; needsCheckTarget: boolean; needsFreeText: boolean; directOutsource: boolean; active: boolean }
interface KindsPayload { ready: boolean; jobsReady?: boolean; types: Kind[] }
type Errors = Partial<Record<'unitId' | 'building' | 'category' | 'kindId' | 'checkTarget' | 'title' | 'detail' | 'dueOn' | 'assignee' | 'form', string>>;

/** A report waiting for the office (Maintenance > Waiting for office, step 3 of the task flow) to make a job of: where
 *  it is, what it said, its kind of problem and whether it is urgent. */
export interface ReportToJob { id: string; place: string; title: string; category: string; urgent: boolean }

/** Add maintenance job (step 2 of chew's task flow, 9 Dec 2026): the unit, then the job from Maintenance > Job list -
 *  a category, then one of its jobs - and, when the job asks, what to check or the job in words. Normal or Urgent, who
 *  does it (nobody: every technician sees it and the first to pick it up gets it), a due date, notes and photos.
 *  Pass key opens its own form with the unit kept. A job sent straight to a contractor (Pest control) takes a contractor
 *  or nobody, and then stays with the office. A repair with items, a price or who pays uses the repair form, one link
 *  away, until arranging a contractor has its own step. Before the job list can be used (migrations 0459 and 0461),
 *  this is the repair form, as before.
 *  With `report`, Make it a job: the same steps for a report waiting for the office, without the unit, notes and photos
 *  it already has; the kind sets the title and the report's words move to the job's notes (PATCH, step 3). */
export function AddJobForm({ units, report, onClose, onDone }: { units: RosterUnit[]; report?: ReportToJob; onClose: () => void; onDone: (id: string) => void }) {
  const list = useApi<KindsPayload>('/maintenance/task-types');
  const [mode, setMode] = useState<'list' | 'repair' | 'pass_key'>('list');
  const [f, setF] = useState({
    unitId: '', building: '', category: '' as TaskCategory | '', kindId: '', checkTarget: '' as CheckTarget | '', title: '',
    urgent: report?.urgent ?? false, assignee: '', dueOn: '', detail: '',
  });
  const [error, setError] = useState<Errors>({});
  const [busy, setBusy] = useState(false);
  const [sending, setSending] = useState(false);
  const picked = usePickedMedia();
  const toast = useToast();
  const techs = useTechnicians();
  const set = (p: Partial<typeof f>, clear: (keyof Errors)[] = []) => {
    setF(x => ({ ...x, ...p }));
    if (clear.length) setError(x => ({ ...x, ...Object.fromEntries(clear.map(k => [k, undefined])) }));
  };

  if (mode === 'pass_key') {
    return <PassKeyJobForm units={units} unitId={f.unitId === IN_BUILDING.id ? '' : f.unitId} onBack={() => { setMode('list'); set({ kindId: '' }); }} onClose={onClose} onDone={onDone} />;
  }
  if (!report && (mode === 'repair' || list.error || (list.data && !(list.data.ready && list.data.jobsReady)))) {
    // Until jobs can be added from the list (0461), the repair form stands in, with Pass key one link away as before.
    const passKey = mode === 'list' && list.data ? () => setMode('pass_key') : undefined;
    return <MaintenanceJobForm units={units} unitId={f.unitId} building={f.building} onClose={onClose} onDone={onDone} onPassKey={passKey} />;
  }

  // A report becomes a job of any kind but Pass key, which has its own form.
  const kinds = (list.data?.types ?? []).filter(k => k.active && !(report && k.code === PASS_KEY_CODE));
  const inCategory = kinds.filter(k => k.category === f.category);
  const kind = kinds.find(k => k.id === f.kindId) ?? null;
  const inBuilding = f.unitId === IN_BUILDING.id;
  const buildings = [...new Map(units.flatMap(u => u.propertyId ? [[u.propertyId, buildingName(u.propertyName)] as const] : [])).entries()]
    .map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true }));
  const contractors = techs.filter(t => t.kind === 'contractor');

  function pickKind(id: string) {
    const k = kinds.find(x => x.id === id);
    if (k?.code === PASS_KEY_CODE) { set({ kindId: id }); setMode('pass_key'); return; }
    // A contractor-only job drops an in-house technician picked for another job.
    const keep = !k?.directOutsource || !f.assignee || contractors.some(t => t.name === f.assignee);
    // From a report: what to check is its kind of problem, the job in words is what it said.
    const target = report && k?.needsCheckTarget && !f.checkTarget && report.category !== 'other' && (CHECK_TARGETS as readonly string[]).includes(report.category) ? report.category as CheckTarget : null;
    const words = report && k?.needsFreeText && !f.title.trim() ? report.title.slice(0, TITLE_MAX) : null;
    set({ kindId: id, ...(keep ? {} : { assignee: '' }), ...(target ? { checkTarget: target } : {}), ...(words ? { title: words } : {}) }, ['kindId', 'checkTarget', 'title', 'assignee']);
  }

  async function submit() {
    const bad: Errors = {
      unitId: report || f.unitId ? undefined : 'Pick the unit.',
      building: inBuilding && !f.building ? 'Pick the building.' : undefined,
      category: f.category ? undefined : 'Pick a category.',
      kindId: f.category && !kind ? 'Pick the job.' : undefined,
      checkTarget: kind?.needsCheckTarget && !f.checkTarget ? 'Pick what to check.' : undefined,
      title: kind?.needsFreeText && !f.title.trim() ? 'Say what the job is.' : undefined,
      detail: inBuilding && !f.detail.trim() ? 'Say where in the building.' : undefined,
    };
    if (!kind || Object.values(bad).some(Boolean)) { setError(bad); return; }
    setBusy(true); setError({});
    if (report) {
      try {
        await api.patch(`/maintenance/issues/${report.id}`, {
          taskTypeId: kind.id,
          ...(kind.needsCheckTarget ? { checkTarget: f.checkTarget } : {}),
          ...(kind.needsFreeText ? { title: f.title.trim() } : {}),
          jobType: f.urgent ? 'urgent' : 'normal',
          ...(f.dueOn ? { dueOn: f.dueOn } : {}),
          ...(f.assignee.trim() ? { assigneeName: f.assignee.trim() } : {}),
        });
      } catch (e) {
        const fields = e instanceof ApiFailure ? e.fields ?? {} : {};
        const mapped: Errors = { kindId: fields.taskTypeId, checkTarget: fields.checkTarget, title: fields.title, dueOn: fields.dueOn, assignee: fields.assigneeName };
        setError({ ...mapped, form: Object.values(mapped).some(Boolean) ? undefined : errorMessage(e, 'Not saved. Try again.') });
        setBusy(false);
        return;
      }
      onDone(report.id);
      return;
    }
    let id: string;
    try {
      ({ id } = await api.post<{ id: string }>('/maintenance/issues', {
        ...(inBuilding ? { propertyId: f.building } : { unitId: f.unitId }),
        taskTypeId: kind.id,
        ...(kind.needsCheckTarget ? { checkTarget: f.checkTarget } : {}),
        ...(kind.needsFreeText ? { title: f.title.trim() } : {}),
        detail: f.detail.trim() || undefined,
        jobType: f.urgent ? 'urgent' : 'normal',
        ...(f.dueOn ? { dueOn: f.dueOn } : {}),
        ...(f.assignee.trim() ? { assigneeName: f.assignee.trim() } : {}),
        reportSource: 'staff', source: 'web',
      }));
    } catch (e) {
      const fields = e instanceof ApiFailure ? e.fields ?? {} : {};
      const mapped: Errors = {
        unitId: fields.unitId ?? fields.unitNumber, building: fields.propertyId, kindId: fields.taskTypeId, checkTarget: fields.checkTarget,
        title: fields.title, detail: fields.detail, dueOn: fields.dueOn, assignee: fields.assigneeName,
      };
      setError({ ...mapped, form: Object.values(mapped).some(Boolean) ? undefined : errorMessage(e, 'Not saved. Try again.') });
      setBusy(false);
      return;
    }
    // The job is saved; a photo that fails is named, not a reason to undo it.
    if (picked.files.length) {
      setSending(true);
      const place = inBuilding ? buildings.find(b => b.id === f.building)?.name : units.filter(u => u.id === f.unitId).map(u => `${buildingName(u.propertyName)} ${u.unitNumber}`)[0];
      const failed = await picked.send(place ?? '', id);
      if (failed.length) toast({ tone: 'warning', title: 'Job added, but some photos were not.', body: `Not added: ${failed.join(', ')}. Add them in the job's photos, under The problem.` });
    }
    onDone(id);
  }

  const action = report ? 'Make it a job' : 'Add maintenance job';
  return (
    <OpsModal title={action} eyebrow="Maintenance" size="md" sub={report ? `${report.place}: ${report.title}` : 'The unit and the job, from the job list.'} onClose={onClose} busy={busy}
      footer={<><Button size="sm" variant="secondary" onClick={onClose} disabled={busy}>Cancel</Button><Button size="sm" variant="primary" loading={busy || sending} onClick={() => void submit()}>{action}</Button></>}>
      {!report && <FormRow label="Unit" error={error.unitId} hint={inBuilding ? 'A job in the lobby, lift or corridor. No owner is charged.' : 'Type the building or the unit, e.g. agile 13a. Others for a spot outside the units.'}>
        <UnitPicker units={units} value={f.unitId} error={error.unitId} pinned={IN_BUILDING} placeholder="Search building or unit, or Others"
          onChange={v => set({ unitId: v }, ['unitId'])} />
      </FormRow>}
      {report && list.error && <span className="text-meta text-danger" role="alert">The job list did not load. Close this and try again.</span>}
      {inBuilding && (
        <FormRow label="Building" error={error.building}>
          <select className={INPUT} value={f.building} onChange={e => set({ building: e.target.value }, ['building'])}>
            <option value="" disabled>Pick the building</option>
            {buildings.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}
          </select>
        </FormRow>
      )}
      <div className="flex flex-col gap-1">
        <ChoiceChips<TaskCategory> label="Category" required value={f.category}
          options={TASK_CATEGORIES.map(c => ({ value: c, label: TASK_CATEGORY_LABEL[c] }))}
          onChange={v => { if (v !== f.category) set({ category: v, kindId: '', checkTarget: '', title: '' }, ['category', 'kindId', 'checkTarget', 'title']); }} />
        {error.category && <span className="text-meta text-danger">{error.category}</span>}
      </div>
      {f.category && (
        <div className="flex flex-col gap-1">
          {list.loading && !list.data ? <span className="text-meta text-muted-ink">Loading the job list…</span>
            : inCategory.length ? (
              <ChoiceChips<string> label="Job" required value={f.kindId} options={inCategory.map(k => ({ value: k.id, label: k.name }))} onChange={pickKind}
                help={kind?.directOutsource ? 'Goes straight to a contractor: no technician.' : undefined} />
            ) : <span className="text-meta text-muted-ink">No jobs in {TASK_CATEGORY_LABEL[f.category]} on the job list.</span>}
          {error.kindId && <span className="text-meta text-danger">{error.kindId}</span>}
        </div>
      )}
      {kind?.needsCheckTarget && (
        <div className="flex flex-col gap-1">
          <ChoiceChips<CheckTarget> label="What to check" required value={f.checkTarget}
            options={CHECK_TARGETS.map(c => ({ value: c, label: CHECK_TARGET_LABEL[c] }))} onChange={v => set({ checkTarget: v }, ['checkTarget'])} />
          {error.checkTarget && <span className="text-meta text-danger">{error.checkTarget}</span>}
        </div>
      )}
      {kind?.needsFreeText && (
        <FormRow label="What is the job" error={error.title}>
          <input className={INPUT} value={f.title} maxLength={TITLE_MAX} placeholder="e.g. Collect a parcel from the guard house"
            onChange={e => set({ title: e.target.value }, ['title'])} />
        </FormRow>
      )}
      {kind && (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <ChoiceChips<'normal' | 'urgent'> label="Job type" value={f.urgent ? 'urgent' : 'normal'} onChange={v => set({ urgent: v === 'urgent' })}
              options={[{ value: 'normal', label: 'Normal' }, { value: 'urgent', label: 'Urgent' }]}
              help={f.urgent ? 'Affects the next guest; done first.' : 'Done in date order.'} />
            <FormRow label="Due (optional)" error={error.dueOn} hint="Normal jobs are worked one by one in this order.">
              <DateField aria-label="Due date" className={INPUT} value={f.dueOn} onChange={v => set({ dueOn: v }, ['dueOn'])} />
            </FormRow>
          </div>
          {kind.directOutsource ? (
            <FormRow label="Contractor (optional)" error={error.assignee} hint="Leave empty: the job stays with the office to arrange a contractor. Technicians do not see it.">
              <AssigneePicker value={f.assignee} onChange={v => set({ assignee: v }, ['assignee'])} techs={contractors} />
            </FormRow>
          ) : (
            <FormRow label="Who does it (optional)" error={error.assignee} hint="Leave empty: every technician sees it, and the first to pick it up gets it.">
              <AssigneePicker value={f.assignee} onChange={v => set({ assignee: v }, ['assignee'])} techs={techs} />
            </FormRow>
          )}
          {/* A report keeps its own notes and photos: what it said moves to the notes. */}
          {!report && <>
            <FormRow label={inBuilding ? 'Where in the building' : 'Notes (optional)'} error={error.detail}>
              <textarea className={TEXTAREA} value={f.detail} maxLength={2000} onChange={e => set({ detail: e.target.value }, ['detail'])}
                placeholder={inBuilding ? 'e.g. Lobby, lift B, level 12 corridor' : 'e.g. Key at the guard house, guest in until 2 pm'} />
            </FormRow>
            <ProblemPhotos picked={picked} sending={sending} />
          </>}
          {report && <span className="text-meta text-muted-ink">What the report said and its photos stay with the job.</span>}
        </>
      )}
      {error.form && <span className="text-meta text-danger" role="alert">{error.form}</span>}
      {!report && <span className="text-meta text-muted-ink">
        A repair with items, a price or who pays?{' '}
        <button type="button" className="text-accent cursor-pointer font-medium" disabled={busy} onClick={() => setMode('repair')}>Use the repair form</button>
      </span>}
    </OpsModal>
  );
}
