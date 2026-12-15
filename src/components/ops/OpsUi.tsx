import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Modal } from '../Modal';
import { ChoiceChips } from '../ChoiceChips';
import { Button } from '../Button';
import Icon from '../Icon';
import { MediaSourceSheet } from '../Attachments';
import { cx } from '../../lib/design-tokens';
import { api, ApiFailure, errorMessage } from '../../lib/api';
import { SearchSelect } from '../Select';
import { time, weekdayDate, dateTimeShort, buildingName } from '../../lib/format';
import { stampPhoto } from '../../lib/photoStamp';
import { useToast } from '../Toast';
import { useApi } from '../../lib/useApi';
import { useSession } from '../../lib/session';
import { UnitPicker } from '../UnitPicker';
import type { RosterUnit } from '../../lib/useUnitRoster';
import { DateField, DateTimeField } from '../inputs';
import { LinesEditor, linesPayload, type DraftLine } from './JobMoney';

/* ---------- small pieces shared by Cleaning, Maintenance, Today and the field app ---------- */

/** The status of one clean; its words and colour are entity "cleaning" in lib/status.ts. */
export type CleanStatus = 'done' | 'cleaning' | 'ready' | 'guest_in' | 'unassigned' | 'waiting' | 'unplanned';
/** Short clean types, as the cleaning team writes them (26 Oct 2026). Light is no longer offered; old jobs keep the word. */
export const KIND_LABEL: Record<string, string> = { turnover: 'BC', light_clean: 'Light', deep_clean: 'DC' };

/** "1 h 20 m" / "45 min". */
export function minutesLabel(min: number): string {
  const m = Math.max(0, Math.round(min));
  if (m < 60) return `${m} min`;
  return `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} m` : ''}`;
}

/** Time left until an instant. Red under two hours, struck through once past. */
export function TimeLeft({ at, now, done }: { at: string | null | undefined; now: number; done?: boolean }) {
  if (!at || done) return <span className="text-faint">—</span>;
  const min = (Date.parse(at) - now) / 60000;
  if (min <= 0) return <span className="text-danger font-semibold">Guest due now</span>;
  return <span className={cx('[font-variant-numeric:tabular-nums]', min < 120 ? 'text-danger font-semibold' : 'text-ink')}>{minutesLabel(min)}</span>;
}

/** HH:MM in Malaysia from an ISO instant. */
export const hm = (iso: string | null | undefined) => (iso ? time(iso) : '');
/** "Sat 10 Oct" for a YYYY-MM-DD day. */
export const dayLabel = (day: string) => weekdayDate(day);
/** "10 Oct 14:00" from an ISO instant. */
export const stamp = (iso: string | null | undefined) => (iso ? dateTimeShort(iso) : '');
/** YYYY-MM-DD in Malaysia, offset by days. */
export const mytDay = (offset = 0) => new Date(Date.now() + 8 * 3600e3 + offset * 864e5).toISOString().slice(0, 10);

/** One row of choices that reads as tabs: [Today][Tomorrow][Pick date]. Drawn like Metric's Segmented pill switch,
 *  but kept as a tablist because these swap the whole view. */
export function Segmented<T extends string>({ value, options, onChange, label, className }: {
  value: T; options: { value: T; label: ReactNode }[]; onChange: (v: T) => void; label: string; className?: string;
}) {
  return (
    <div role="tablist" aria-label={label}
      className={cx('inline-flex items-center box-border p-[3px] gap-[2px] rounded-control bg-muted max-w-full overflow-x-auto [scrollbar-width:none] flex-none', className)}>
      {options.map(o => {
        const on = o.value === value;
        return (
          <button key={o.value} type="button" role="tab" aria-selected={on} onClick={() => onChange(o.value)}
            className={cx('h-8 px-3 rounded-[6px] cursor-pointer text-copy whitespace-nowrap transition-colors duration-[var(--motion-fast)]',
              on ? 'bg-card text-ink font-medium shadow-[var(--shadow-card)]' : 'text-muted-ink hover:text-ink')}>
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

/** Pill tabs with counts: Open 7 · Awaiting owner approval 1 · Done · History. */
export function PillTabs<T extends string>({ value, tabs, onChange }: { value: T; tabs: { value: T; label: string; count?: number }[]; onChange: (v: T) => void }) {
  return (
    <div role="tablist" className="flex gap-2 overflow-x-auto [scrollbar-width:none] -mx-4 px-4 md:mx-0 md:px-0 md:flex-wrap">
      {tabs.map(t => (
        <button key={t.value} type="button" role="tab" aria-selected={t.value === value} onClick={() => onChange(t.value)}
          className={cx('h-9 px-3.5 rounded-pill text-copy font-medium cursor-pointer whitespace-nowrap border border-solid flex-none',
            t.value === value ? 'bg-black text-white border-black' : 'bg-card text-ink border-line hover:bg-muted')}>
          {t.label}{t.count !== undefined && <span className={cx('ml-1.5 [font-variant-numeric:tabular-nums]', t.value === value ? 'text-gold' : 'text-muted-ink')}>{t.count}</span>}
        </button>
      ))}
    </div>
  );
}

/** A form dialog: title, body, and the buttons at the bottom right (secondary left of primary). */
export function OpsModal({ title, sub, children, footer, onClose, busy, width = 480, size, eyebrow, aside, footNote }: {
  title: string; sub?: ReactNode; children: ReactNode; footer: ReactNode; onClose: () => void; busy?: boolean; width?: number;
  /** The phase-1 kit: sm | md | lg width, a gold eyebrow, a right-hand summary panel and a quiet note left of the buttons. */
  size?: 'sm' | 'md' | 'lg'; eyebrow?: string; aside?: ReactNode; footNote?: ReactNode;
}) {
  return <Modal title={title} sub={sub} onClose={onClose} busy={busy} width={width} size={size} eyebrow={eyebrow} aside={aside} footNote={footNote} footer={footer}>{children}</Modal>;
}

/** Label above a control, error under it. */
export function FormRow({ label, children, error, hint }: { label: string; children: ReactNode; error?: string | null; hint?: string }) {
  return (
    <label className="flex flex-col gap-1.5 min-w-0">
      <span className="text-meta font-medium text-muted-ink">{label}</span>
      {children}
      {error ? <span className="text-meta text-danger">{error}</span> : hint ? <span className="text-meta text-muted-ink">{hint}</span> : null}
    </label>
  );
}
export const INPUT = 'h-10 w-full box-border px-3 rounded-control border border-solid border-line bg-card text-copy text-ink';
export const TEXTAREA = 'w-full box-border px-3 py-2 rounded-control border border-solid border-line bg-card text-copy text-ink min-h-[76px] resize-y';

/** The X at the top of a detail panel (shown as a drawer on narrow screens): the shared drawer close button. */
export { CloseButton } from '../CloseButton';

/* ---------- proof photos and videos: drawn by components/Attachments ---------- */

export type { MediaItem } from '../Attachments';

/** Uploads one file to an endpoint as multipart `file` plus extra fields. With `stamp` (the unit), a photo first gets
 *  the unit and the date and time burnt into its corner (lib/photoStamp.ts). */
export function uploadTo(path: string, extra: Record<string, string> = {}, stamp?: string) {
  return async (file: File) => {
    const fd = new FormData();
    fd.append('file', stamp !== undefined ? await stampPhoto(file, stamp) : file);
    Object.entries(extra).forEach(([k, v]) => fd.append(k, v));
    return api.post(path, fd);
  };
}

/* ---------- checklist ---------- */

export interface ChecklistItem { key: string; label: string; done: boolean; doneBy: string | null; custom: boolean }

export function Checklist({ taskId, items, readOnly, onChange }: { taskId: string; items: ChecklistItem[]; readOnly?: boolean; onChange: (items: ChecklistItem[]) => void }) {
  const [adding, setAdding] = useState('');
  const [error, setError] = useState<string | null>(null);
  async function toggle(it: ChecklistItem) {
    const optimistic = items.map(x => x.key === it.key ? { ...x, done: !x.done } : x);
    onChange(optimistic);
    try { const r = await api.post<{ data: ChecklistItem[] }>(`/housekeeping/tasks/${taskId}/checklist`, { key: it.key, done: !it.done }); onChange(r.data); setError(null); }
    catch (e) { onChange(items); setError(errorMessage(e, 'Not saved. Try again.')); }
  }
  const [saving, setSaving] = useState(false);
  async function add() {
    const label = adding.trim();
    if (!label || saving) return;
    if (items.some(x => x.label.trim().toLowerCase() === label.toLowerCase())) { setError('That item is already on the list.'); return; }
    setSaving(true);
    try { const r = await api.post<{ data: ChecklistItem[] }>(`/housekeeping/tasks/${taskId}/checklist`, { label }); onChange(r.data); setAdding(''); setError(null); }
    catch (e) { setError(errorMessage(e, 'Not saved. Try again.')); }
    finally { setSaving(false); }
  }
  return (
    <div className="flex flex-col">
      {items.map(it => (
        <label key={it.key} className={cx('flex items-center gap-2.5 min-h-9 text-copy', readOnly ? 'cursor-default' : 'cursor-pointer')}>
          <input type="checkbox" checked={it.done} disabled={readOnly} onChange={() => void toggle(it)} className="w-[18px] h-[18px] accent-black flex-none" />
          <span className={cx('flex-1', it.done && 'text-muted-ink line-through')}>{it.label}</span>
        </label>
      ))}
      {!readOnly && (
        <div className="flex gap-2 mt-1.5">
          <input value={adding} onChange={e => setAdding(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); void add(); } }}
            placeholder="Add an item, e.g. Replace kettle" aria-label="Add a checklist item" className={cx(INPUT, 'h-9')} />
          <Button size="sm" variant="secondary" type="button" loading={saving} onClick={() => void add()} disabled={!adding.trim()} disabledReason="Write the item first.">Add</Button>
        </div>
      )}
      {error && <span className="text-meta text-danger mt-1">{error}</span>}
    </div>
  );
}

/* ---------- who does a repair ---------- */

export interface Technician { name: string; kind: 'in_house' | 'contractor'; role: string | null; userId?: string | null }
export const KIND_WORD: Record<'in_house' | 'contractor', string> = { in_house: 'In-house', contractor: 'Contractor' };
export const PASS_KEY_URGENCY_HINT = 'Urgent by itself on the day before check-in, on the day and when missed.';

/** Who can be given a job: the company's own people and every contractor used before (GET /maintenance/technicians).
 *  The kind (in-house or contractor) follows from who is picked; a contractor not on the list is typed once. */
export function useTechnicians(on = true) {
  const r = useApi<{ data: Technician[] }>(on ? '/maintenance/technicians' : null);
  return r.data?.data ?? [];
}

/** A repair window's end once its start is picked: three hours on, the same day (local "YYYY-MM-DDTHH:MM"). */
export const windowEndFor = (start: string) => `${start.slice(0, 11)}${String(Math.min(23, Number(start.slice(11, 13)) + 3)).padStart(2, '0')}${start.slice(13)}`;

/** `contractors`: only contractors are listed (Arrange a contractor); with none on the list yet, a new one is typed. */
export function AssigneePicker({ value, onChange, techs, autoFocus, contractors }: { value: string; onChange: (name: string) => void; techs: Technician[]; autoFocus?: boolean; contractors?: boolean }) {
  const list = contractors ? techs.filter(t => t.kind === 'contractor') : techs;
  const known = list.some(t => t.name === value);
  const [typing, setTyping] = useState(!!value && !known && list.length > 0);
  const typed = typing || (!!contractors && list.length === 0);
  const picked = list.find(t => t.name.toLowerCase() === value.trim().toLowerCase());
  const kind = picked?.kind ?? (value.trim() ? 'contractor' : null);
  return (
    <div className="flex flex-col gap-1.5 min-w-0">
      {typed ? (
        <input className={INPUT} value={value} onChange={e => onChange(e.target.value)} placeholder="Contractor or company name" aria-label="New contractor name" maxLength={80} autoFocus={autoFocus} />
      ) : (
        <SearchSelect label={contractors ? 'Contractor' : 'Technician or contractor'} value={known ? value : ''} onChange={onChange} size="md"
          placeholder={contractors ? 'Search contractors' : 'Search technicians and contractors'}
          options={list.map(t => ({ value: t.name, label: t.name, group: t.kind === 'in_house' ? 'In-house' : 'Contractors' }))} />
      )}
      <span className="text-meta text-muted-ink flex gap-1.5 flex-wrap items-center">
        {kind && !contractors && <span>{KIND_WORD[kind]}{kind === 'in_house' && picked?.userId ? ', a staff account' : ''}.</span>}
        {kind === 'in_house' && picked && !picked.userId && <span className="text-warning">No app access: they will not see this job on a phone. Give it under HR &gt; Employees.</span>}
        {kind === 'contractor' && value.trim() && <span>No app: tell them about the job yourself.</span>}
        {(!contractors || list.length > 0) && <button type="button" className="text-accent cursor-pointer font-medium" onClick={() => { setTyping(!typing); onChange(''); }}>
          {typing ? 'Pick from the list' : 'New contractor'}
        </button>}
      </span>
    </div>
  );
}

/* ---------- damage report: opens a Maintenance job linked to the unit (and the clean) ---------- */

export const CATEGORY: Record<string, string> = { plumbing: 'Plumbing', electrical: 'Electrical', aircon: 'Aircon', furniture: 'Furniture', appliance: 'Appliance', other: 'Other' };

interface CatalogItem { id: string; code: string; name: string; category: string; active: boolean; defaultPrice?: number | null; internalCost?: number | null }
const FIELD = ['housekeeper', 'technician'];
export const IN_BUILDING = { id: 'others', label: 'Others (not in a unit)' } as const;

/** The one maintenance job form (owner, Oct 2026). "Add maintenance job" on Maintenance and "Report damage" from a
 *  clean are the same form and send the same fields; from a clean the unit is filled in and locked, and the job is
 *  linked to the cleaning task. The office also picks the catalog item (or Other), who does it and a first repair
 *  window here (request M6); the quote and who pays are decided in the job. Cleaners and technicians see the problem
 *  fields only. */
export function MaintenanceJobForm({ unit, units, unitId: firstUnitId, building: firstBuilding, taskId, onClose, onDone, onPassKey }: {
  /** Fixed unit (from a clean or a unit page). Leave out to pick one. */
  unit?: { id: string; label: string };
  /** Units to pick from when `unit` is not given. */
  units?: RosterUnit[];
  /** The unit (or Others and its building) already picked, when Add maintenance job hands over to this form. */
  unitId?: string; building?: string;
  taskId?: string; onClose: () => void; onDone: (id: string) => void;
  /** Opens the Pass key form instead: offered when this form stands in for Add maintenance job (pages/MaintenanceAddJob). */
  onPassKey?: () => void;
}) {
  const { user } = useSession();
  const office = !!user && !FIELD.includes(user.role) && user.role !== 'owner';
  const [f, setF] = useState({ unitId: unit?.id ?? firstUnitId ?? '', building: firstBuilding ?? '', skuId: '', title: '', category: '', jobType: 'normal' as 'normal' | 'urgent', severity: 'minor' as 'minor' | 'major', dueOn: '', needsParts: false, detail: '', assignee: '', from: '', to: '', windowNote: '',
    /* Who pays, chosen by the office when the job is added (chew, 21 Nov 2026); the field app never sees it. */
    chargeTo: 'owner' as 'owner' | 'the_conts' | 'guest_deposit' });
  const [lines, setLines] = useState<DraftLine[]>([]);
  const [cats, setCats] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<{ unitId?: string; building?: string; title?: string; category?: string; detail?: string; dueOn?: string; window?: string; form?: string }>({});
  const picked = usePickedMedia();
  const toast = useToast();
  const techs = useTechnicians(office);
  const catalog = useApi<{ data: CatalogItem[] }>(office ? '/maintenance/skus?active=1' : null);
  const items = (catalog.data?.data ?? []).filter(s => s.active);
  const fromClean = !!taskId;
  const inBuilding = f.unitId === IN_BUILDING.id;
  const buildings = [...new Map((units ?? []).flatMap(u => u.propertyId ? [[u.propertyId, buildingName(u.propertyName)] as const] : [])).entries()]
    .map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true }));
  // A cleaner's damage report can name several kinds of problem at once; each becomes its own job (Conts field app, Nov 2026).
  const multi = fromClean && !office;
  const set = (p: Partial<typeof f>) => setF(x => ({ ...x, ...p }));

  /** The items picked (owner, 17 Oct 2026): the first one fills the kind of problem and, when nothing is written yet,
   *  what is wrong; both can still be changed. Their total is the job's owner price. */
  function pickLines(next: DraftLine[]) {
    setLines(next);
    const s = items.find(x => x.id === next.find(l => l.itemId && l.itemId !== 'other')?.itemId);
    if (s && !f.skuId) {
      set({ skuId: s.id, category: f.category || (CATEGORY[s.category] ? s.category : 'other'), title: f.title.trim() ? f.title : s.name });
      setError(x => ({ ...x, category: undefined, title: undefined }));
    }
  }
  async function submit() {
    // A damage report may leave the kind empty when the cleaner is not sure: it goes in as Other for the office to sort.
    const kinds = multi ? (cats.length ? cats : ['other']) : f.category ? [f.category] : fromClean ? ['other'] : [];
    const bad = { unitId: f.unitId ? undefined : 'Pick the unit.', building: inBuilding && !f.building ? 'Pick the building.' : undefined,
      title: f.title.trim() ? undefined : 'Say what is wrong.', category: kinds.length ? undefined : 'Pick the kind of problem.',
      detail: inBuilding && !f.detail.trim() ? 'Say where in the building.' : undefined,
      window: (f.from || f.to) && !(f.from && f.to) ? 'Give the window a start and an end, or leave both empty.' : f.from && f.to && f.to <= f.from ? 'The window must end after it starts.' : undefined };
    if (Object.values(bad).some(Boolean)) { setError(bad); return; }
    setBusy(true); setError({});
    const ids: string[] = [];
    let overlaps = 0;
    try {
      for (const category of kinds) {
        const r = await api.post<{ id: string; overlaps?: unknown[] }>('/maintenance/issues', {
          ...(inBuilding ? { propertyId: f.building } : { unitId: f.unitId }), title: f.title.trim(), detail: f.detail.trim() || undefined, category,
          // Job type (staff comment sheet): Pass key jobs have their own form; a cleaner reporting damage says Normal or Urgent.
          ...(office ? { jobType: f.jobType, severity: f.severity, ...(f.dueOn ? { dueOn: f.dueOn } : {}), ...(f.needsParts ? { needsParts: true } : {}) } : { urgency: f.jobType === 'urgent' ? 'urgent' : 'normal' }),
          reportSource: fromClean ? 'cleaner' : 'staff', sourceTaskId: taskId, source: 'web',
          ...(office && !inBuilding && lines.some(l => l.itemId) ? { items: linesPayload(lines), ...(lines.find(l => l.itemId && l.itemId !== 'other') ? { skuId: lines.find(l => l.itemId && l.itemId !== 'other')!.itemId } : {}) } : {}),
          ...(office && f.assignee.trim() ? { assigneeName: f.assignee.trim() } : {}),
          ...(office && !inBuilding ? { chargeTo: f.chargeTo } : {}),
          ...(office && f.from && f.to ? { window: { startsAt: f.from, endsAt: f.to, note: f.windowNote.trim() || undefined } } : {}),
        });
        ids.push(r.id); overlaps = r.overlaps?.length ?? 0;
      }
    } catch (e) {
      // Jobs already saved stay saved: name the kinds that were not, rather than lose the ones that were.
      if (ids.length) toast({ tone: 'warning', title: `${ids.length} of ${kinds.length} jobs added.`, body: `Not added: ${kinds.slice(ids.length).map(k => CATEGORY[k] ?? k).join(', ')}. ${errorMessage(e, 'Try again.')}` });
      else {
        const fields = e instanceof ApiFailure ? e.fields ?? {} : {};
        const win = fields.windowStartsAt || fields.windowEndsAt;
        setError({ unitId: fields.unitId, building: fields.propertyId, title: fields.title, category: fields.category, detail: fields.detail, dueOn: fields.dueOn, window: win,
          form: fields.unitId || fields.propertyId || fields.title || fields.category || fields.detail || fields.dueOn || win ? undefined : errorMessage(e, 'Not saved. Try again.') });
        setBusy(false); return;
      }
    }
    if (overlaps) toast({ tone: 'warning', title: 'The repair window overlaps a reservation.', body: `It overlaps ${overlaps} ${overlaps === 1 ? 'reservation' : 'reservations'}. Make sure the guest agreed.` });
    // The job is saved; a photo that fails is named, not a reason to undo it.
    if (picked.files.length) {
      setSending(true);
      const placeLabel = inBuilding ? buildings.find(b => b.id === f.building)?.name : (units ?? []).filter(u => u.id === f.unitId).map(u => `${buildingName(u.propertyName)} ${u.unitNumber}`)[0];
      const failed = await picked.send(unit?.label ?? placeLabel ?? '', ...ids);
      if (failed.length) toast({ tone: 'warning', title: 'Job added, but some photos were not.', body: `Not added: ${failed.join(', ')}. Add them in the job's photos, under The problem.` });
    }
    onDone(ids[0]);
  }
  const label = fromClean ? 'Report damage' : 'Add maintenance job';
  return (
    <OpsModal title={label} eyebrow="Maintenance" size="md" sub={unit ? `${unit.label}. Opens a Maintenance job on this unit.` : office ? 'The unit, the problem and, if known, who fixes it and when. Who pays can be changed in the job later; the quote is set there.' : 'Pick the unit and say what is wrong.'}
      onClose={onClose} busy={busy}
      footNote={onPassKey && <span>A key hand-over or collection? <button type="button" className="text-accent cursor-pointer font-medium" disabled={busy} onClick={onPassKey}>Add a Pass key job</button></span>}
      footer={<><Button size="sm" variant="secondary" onClick={onClose} disabled={busy}>Cancel</Button><Button size="sm" variant="primary" loading={busy} onClick={() => void submit()}>{label}</Button></>}>
      {!unit && (
        <FormRow label="Unit" error={error.unitId} hint={inBuilding ? 'A job in the lobby, lift or corridor. The Conts pays, no owner is charged.' : 'Grouped by building. Type the building or the unit, e.g. agile 13a. Others for a spot outside the units.'}>
          <UnitPicker units={units ?? []} value={f.unitId} error={error.unitId} pinned={IN_BUILDING} placeholder="Search building or unit, or Others"
            onChange={v => { set({ unitId: v }); setError(x => ({ ...x, unitId: undefined })); }} />
        </FormRow>
      )}
      {inBuilding && (
        <FormRow label="Building" error={error.building}>
          <select className={INPUT} value={f.building} onChange={e => { set({ building: e.target.value }); setError(x => ({ ...x, building: undefined })); }}>
            <option value="" disabled>Pick the building</option>
            {buildings.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}
          </select>
        </FormRow>
      )}
      {office && !inBuilding && (
        <FormRow label="Items (optional)" hint={items.length ? 'Pick the items and how many, from Service prices; their total is the owner price. Other only when it is not on the list.' : catalog.data ? 'The list is empty. Add items under Item catalog on Maintenance.' : undefined}>
          <LinesEditor lines={lines} catalog={items} onChange={pickLines} money={false} />
        </FormRow>
      )}
      {multi && (
        <FormRow label="Problem category (optional)" error={error.category} hint={cats.length > 1 ? `${cats.length} jobs will open, one for each, with the same photos.` : 'Pick one or more. Not sure? Leave it empty: it goes in as Other.'}>
          <div className="flex flex-wrap gap-2">
            {Object.entries(CATEGORY).map(([v, l]) => {
              const on = cats.includes(v);
              return (
                <button key={v} type="button" aria-pressed={on} onClick={() => { setCats(cs => (on ? cs.filter(c => c !== v) : [...cs, v])); setError(x => ({ ...x, category: undefined })); }}
                  className={cx('inline-flex items-center gap-1.5 h-11 px-3.5 rounded-pill border border-solid cursor-pointer font-sans text-copy font-medium', on ? 'bg-gold-tint border-[var(--color-gold)] text-ink' : 'bg-card border-line text-ink hover:bg-page')}>
                  {on && <Icon name="Check" size="sm" />}{l}
                </button>
              );
            })}
          </div>
        </FormRow>
      )}
      {/* Six kinds or fewer, two types, two severities: one-tap chips (the kit's ChoiceChips), not dropdowns. */}
      {!multi && (
        <div className="flex flex-col gap-1">
          <ChoiceChips<string> label={fromClean ? 'Problem category (optional)' : 'Problem category'} required={!fromClean} value={f.category}
            options={Object.entries(CATEGORY).map(([value, label]) => ({ value, label }))}
            onChange={v => { set({ category: f.category === v && fromClean ? '' : v }); setError(x => ({ ...x, category: undefined })); }}
            help={fromClean && !error.category ? 'Not sure? Leave it empty: it goes in as Other.' : undefined} />
          {error.category && <span className="text-meta text-danger">{error.category}</span>}
        </div>
      )}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <ChoiceChips<'normal' | 'urgent'> label={office ? 'Job type' : 'Urgency'} value={f.jobType} onChange={v => set({ jobType: v })}
          options={[{ value: 'normal', label: 'Normal' }, { value: 'urgent', label: 'Urgent' }]}
          help={f.jobType === 'urgent' ? 'Affects the next guest; done first.' : office ? 'Done in date order.' : undefined} />
        {office && (
          <ChoiceChips<'minor' | 'major'> label="Severity" value={f.severity} onChange={v => set({ severity: v })}
            options={[{ value: 'minor', label: 'Minor' }, { value: 'major', label: 'Major' }]}
            help="Management's approval rules can ask the owner first for major jobs." />
        )}
      </div>
      {office && !inBuilding && (
        <ChoiceChips<'owner' | 'the_conts' | 'guest_deposit'> label="Who pays" value={f.chargeTo} onChange={v => set({ chargeTo: v })}
          options={[{ value: 'owner', label: 'Owner (sharing)' }, { value: 'the_conts', label: 'Company' }, { value: 'guest_deposit', label: 'Guest (from the deposit)' }]}
          help="Can still be changed on the job, and when it is finished." />
      )}
      {office && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <FormRow label="Due (optional)" error={error.dueOn} hint="Normal jobs are worked one by one in this order.">
            <DateField aria-label="Due date" className={INPUT} value={f.dueOn} onChange={v => { set({ dueOn: v }); setError(x => ({ ...x, dueOn: undefined })); }} />
          </FormRow>
        </div>
      )}
      {office && (
        <label className="flex items-center gap-2 text-copy cursor-pointer">
          <input type="checkbox" className="w-4 h-4 accent-black" checked={f.needsParts} onChange={e => set({ needsParts: e.target.checked })} />
          Needs parts or stock (tick Parts arrived on the job when they come)
        </label>
      )}
      <FormRow label="What is wrong" error={error.title}>
        <input className={INPUT} value={f.title} onChange={e => { set({ title: e.target.value }); setError(x => ({ ...x, title: undefined })); }} placeholder="e.g. Aircon not cooling, guest complained" maxLength={160} />
      </FormRow>
      <FormRow label={inBuilding ? 'Where in the building' : 'Details (optional)'} error={error.detail}>
        <textarea className={TEXTAREA} value={f.detail} onChange={e => { set({ detail: e.target.value }); setError(x => ({ ...x, detail: undefined })); }}
          placeholder={inBuilding ? 'e.g. Lobby, lift B, level 12 corridor' : 'Where it is, what you saw'} maxLength={2000} />
      </FormRow>
      {office && (
        <FormRow label="Who fixes it (optional)" hint="An in-house technician or a contractor. Leave empty to assign later.">
          <AssigneePicker value={f.assignee} onChange={v => set({ assignee: v })} techs={techs} />
        </FormRow>
      )}
      {office && (
        <FormRow label="Repair window (optional)" error={error.window} hint="When the technician may enter, Malaysia time. Leave empty to plan it later.">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <DateTimeField aria-label="Window from" className={INPUT} value={f.from}
              onChange={v => { set({ from: v, ...(v && !f.to ? { to: windowEndFor(v) } : {}) }); setError(x => ({ ...x, window: undefined })); }} />
            <DateTimeField aria-label="Window to" className={INPUT} value={f.to} min={f.from || undefined}
              onChange={v => { set({ to: v }); setError(x => ({ ...x, window: undefined })); }} />
          </div>
          {f.from && <input className={cx(INPUT, 'mt-2')} value={f.windowNote} onChange={e => set({ windowNote: e.target.value })} maxLength={300} placeholder="Note for the window (optional), e.g. Between guests" aria-label="Window note" />}
        </FormRow>
      )}
      <ProblemPhotos picked={picked} sending={sending} />
      {error.form && <span className="text-meta text-danger" role="alert">{error.form}</span>}
    </OpsModal>
  );
}

/** Kept so existing callers (Cleaning, Field today) need no change: the same form with the unit fixed. */
export function ReportDamageModal({ unitId, unitLabel, taskId, onClose, onDone }: {
  unitId: string; unitLabel: string; taskId?: string; onClose: () => void; onDone: (id: string) => void;
}) {
  return <MaintenanceJobForm unit={{ id: unitId, label: unitLabel }} taskId={taskId} onClose={onClose} onDone={onDone} />;
}

const PASS_KEY_ACTION = { hand_over: 'Hand over', collect: 'Collect' } as const;
type PassKeyAction = keyof typeof PASS_KEY_ACTION;
const PHONE_INPUT = cx(INPUT, 'max-md:h-11 max-md:text-[16px]');

/** One key hand-over or collection. Opened from Add maintenance job's Pass key (step 2 of the task flow), with the unit
 *  picked there (`unitId`) and Back to the other jobs (`onBack`). */
export function PassKeyJobForm({ units, unitId: firstUnitId, onBack, onClose, onDone }: { units: RosterUnit[]; unitId?: string; onBack?: () => void; onClose: () => void; onDone: (id: string) => void }) {
  const [form, setForm] = useState({ unitId: firstUnitId ?? '', action: 'hand_over' as PassKeyAction, startsAt: `${mytDay(0)}T15:00`, guestName: '', assignee: '', note: '', urgentByHand: false });
  const [isBusy, setIsBusy] = useState(false);
  const [error, setError] = useState<{ unitId?: string; startsAt?: string; form?: string }>({});
  const techs = useTechnicians();
  const update = (patch: Partial<typeof form>) => setForm(current => ({ ...current, ...patch }));

  async function submit() {
    const { unitId, action, startsAt, guestName, assignee, note, urgentByHand } = form;
    const missing = { unitId: unitId ? undefined : 'Pick the unit.', startsAt: startsAt ? undefined : 'Pick the day and time.' };
    if (missing.unitId || missing.startsAt) { setError(missing); return; }
    setIsBusy(true); setError({});
    const guest = guestName.trim();
    const title = `Pass key: ${PASS_KEY_ACTION[action].toLowerCase()}${guest ? `${action === 'hand_over' ? ' to' : ' from'} ${guest}` : ''}`;
    const endsAt = new Date(Date.parse(`${startsAt}:00+08:00`) + 3600e3).toISOString();
    try {
      const { id } = await api.post<{ id: string }>('/maintenance/issues', {
        unitId, title, detail: note.trim() || undefined, category: 'other', jobType: 'pass_key', severity: 'minor',
        dueOn: startsAt.slice(0, 10), reportSource: 'staff', source: 'web', window: { startsAt, endsAt }, ...(urgentByHand ? { urgentByHand: true } : {}),
        ...(assignee.trim() ? { assigneeName: assignee.trim() } : {}),
      });
      onDone(id);
    } catch (failure) {
      const fields = failure instanceof ApiFailure ? failure.fields ?? {} : {};
      const when = fields.windowStartsAt ?? fields.windowEndsAt ?? fields.dueOn;
      setError({ unitId: fields.unitId, startsAt: when, form: fields.unitId || when ? undefined : errorMessage(failure, 'Not saved. Try again.') });
      setIsBusy(false);
    }
  }

  return (
    <OpsModal title="Add pass key job" eyebrow="Maintenance" size="md" sub="One key hand-over or collection on one unit." onClose={onClose} busy={isBusy}
      footer={<><Button size="sm" variant="secondary" onClick={onBack ?? onClose} disabled={isBusy}>{onBack ? 'Back' : 'Cancel'}</Button><Button size="sm" variant="primary" loading={isBusy} onClick={() => void submit()}>Add pass key job</Button></>}>
      <FormRow label="Unit" error={error.unitId} hint="Type the building or the unit, e.g. agile 13a.">
        <UnitPicker units={units} value={form.unitId} error={error.unitId} onChange={unitId => { update({ unitId }); setError(current => ({ ...current, unitId: undefined })); }} />
      </FormRow>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <ChoiceChips<PassKeyAction> label="Key" value={form.action} onChange={action => update({ action })}
          options={Object.entries(PASS_KEY_ACTION).map(([value, label]) => ({ value: value as PassKeyAction, label }))} />
        <FormRow label="When" error={error.startsAt} hint="Malaysia time.">
          <DateTimeField aria-label="When" className={PHONE_INPUT} value={form.startsAt}
            onChange={startsAt => { update({ startsAt }); setError(current => ({ ...current, startsAt: undefined })); }} />
        </FormRow>
      </div>
      <ChoiceChips<'normal' | 'urgent'> label="Urgency" value={form.urgentByHand ? 'urgent' : 'normal'} onChange={v => update({ urgentByHand: v === 'urgent' })}
        options={[{ value: 'normal', label: 'Normal' }, { value: 'urgent', label: 'Urgent' }]} help={PASS_KEY_URGENCY_HINT} />
      <FormRow label="Guest (optional)">
        <input className={PHONE_INPUT} value={form.guestName} onChange={event => update({ guestName: event.target.value })} maxLength={80} placeholder="e.g. Tan Wei Ming" autoComplete="off" />
      </FormRow>
      <FormRow label="Who does it (optional)" hint="Leave empty to assign later.">
        <AssigneePicker value={form.assignee} onChange={assignee => update({ assignee })} techs={techs} />
      </FormRow>
      <FormRow label="Note (optional)">
        <textarea className={cx(TEXTAREA, 'max-md:text-[16px]')} value={form.note} onChange={event => update({ note: event.target.value })} maxLength={2000} placeholder="e.g. Key box code, where to meet" />
      </FormRow>
      {error.form && <span className="text-meta text-danger" role="alert">{error.form}</span>}
    </OpsModal>
  );
}

/* ---------- photos of the problem, picked before the job exists and sent once it does ---------- */

export interface PickedMedia { key: string; file: File; preview: string | null; video: boolean; state: 'ready' | 'uploading' | 'done' | 'failed'; error?: string }

/** The photos and videos picked in a create form. Previews are freed when the form closes. */
export function usePickedMedia() {
  const [files, setFiles] = useState<PickedMedia[]>([]);
  const live = useRef(files);
  live.current = files;
  useEffect(() => () => live.current.forEach(f => f.preview && URL.revokeObjectURL(f.preview)), []);
  const add = (list: FileList | File[]) => {
    const media = Array.from(list).filter(f => f.type.startsWith('image/') || f.type.startsWith('video/'));
    setFiles(fs => [...fs, ...media.map(f => ({ key: crypto.randomUUID(), file: f, video: f.type.startsWith('video/'), state: 'ready' as const, preview: f.type.startsWith('image/') ? URL.createObjectURL(f) : null }))]);
    return Array.from(list).length - media.length;
  };
  const remove = (key: string) => setFiles(fs => { const f = fs.find(x => x.key === key); if (f?.preview) URL.revokeObjectURL(f.preview); return fs.filter(x => x.key !== key); });
  /** Sends every picked file as a Before photo of each job, one request each, in order. Returns the names that failed;
   *  the jobs themselves are already saved, so a failed photo never undoes them. */
  async function send(unitLabel: string, ...issueIds: string[]): Promise<string[]> {
    const failed: string[] = [];
    for (const f of live.current) {
      if (f.state === 'done') continue;
      setFiles(fs => fs.map(x => (x.key === f.key ? { ...x, state: 'uploading' } : x)));
      try {
        for (const issueId of issueIds) await uploadTo(`/maintenance/issues/${issueId}/photos`, { kind: 'before' }, unitLabel)(f.file);
        setFiles(fs => fs.map(x => (x.key === f.key ? { ...x, state: 'done' } : x)));
      } catch (e) {
        failed.push(f.file.name);
        setFiles(fs => fs.map(x => (x.key === f.key ? { ...x, state: 'failed', error: errorMessage(e, 'Not added.') } : x)));
      }
    }
    return failed;
  }
  return { files, add, remove, send };
}

/** "Photos of the problem" in a create form: thumbnails of what was picked, a remove button on each, and an add tile.
 *  While sending, each tile shows waiting, uploading, added or not added. */
export function ProblemPhotos({ picked, sending, label = 'Photos of the problem (optional)' }: { picked: ReturnType<typeof usePickedMedia>; sending: boolean; label?: string }) {
  const input = useRef<HTMLInputElement>(null);
  const cam = useRef<HTMLInputElement>(null);
  const vid = useRef<HTMLInputElement>(null);
  const [source, setSource] = useState<null | 'choose' | 'again'>(null);
  const [lastKind, setLastKind] = useState<'photo' | 'video'>('photo');
  const isTouch = typeof window !== 'undefined' && 'matchMedia' in window && window.matchMedia('(pointer: coarse)').matches;
  const [skipped, setSkipped] = useState(0);
  const done = picked.files.filter(f => f.state === 'done').length;
  return (
    <div className="flex flex-col gap-1.5 min-w-0">
      <span className="text-meta font-medium text-muted-ink">{label}</span>
      <div className="grid grid-cols-4 max-[420px]:grid-cols-3 gap-2">
        {picked.files.map(f => (
          <div key={f.key} title={f.error ?? f.file.name} className={cx('relative aspect-square rounded-control overflow-hidden bg-sunken', f.state === 'failed' && 'border border-solid border-danger-line')}>
            {f.preview ? <img src={f.preview} alt={f.file.name} className={cx('w-full h-full object-cover block', f.state === 'failed' && 'opacity-40')} />
              : <span className="absolute inset-0 grid place-items-center bg-charcoal text-white"><Icon name="Play" size="base" /></span>}
            {f.state === 'uploading' && <span className="absolute inset-0 grid place-items-center bg-[var(--color-surface-scrim)] text-white text-caption font-medium">Uploading</span>}
            {f.state === 'done' && <span className="absolute right-1 bottom-1 w-5 h-5 grid place-items-center rounded-full bg-card text-success"><Icon name="Check" size="sm" style={{ width: 12, height: 12 }} /></span>}
            {f.state === 'failed' && <span className="absolute inset-0 grid place-items-center text-danger text-caption font-medium text-center px-1">Not added</span>}
            {!sending && f.state !== 'done' && (
              <button type="button" onClick={() => picked.remove(f.key)} aria-label={`Remove ${f.file.name}`}
                className="absolute top-1 right-1 w-6 h-6 grid place-items-center rounded-full bg-card text-ink shadow-[var(--shadow-raised)] cursor-pointer hover:bg-muted">
                <Icon name="X" size="sm" style={{ width: 13, height: 13 }} />
              </button>
            )}
          </div>
        ))}
        {!sending && (
          <button type="button" onClick={() => (isTouch ? setSource('choose') : input.current?.click())}
            className="aspect-square flex flex-col items-center justify-center gap-1 p-1.5 rounded-control border border-dashed border-line-strong bg-page text-muted-ink cursor-pointer text-center hover:border-gold hover:text-ink">
            <Icon name="ImagePlus" size="base" />
            <span className="text-meta font-medium leading-tight">Add photos</span>
          </button>
        )}
      </div>
      <input ref={input} type="file" multiple accept="image/*,video/*" className="hidden" aria-label="Photos of the problem"
        onChange={e => { if (e.target.files?.length) setSkipped(picked.add(e.target.files)); e.target.value = ''; }} />
      <input ref={cam} type="file" accept="image/*" capture="environment" className="hidden"
        onChange={e => { if (e.target.files?.length) { setSkipped(picked.add(e.target.files)); setLastKind('photo'); setSource('again'); } e.target.value = ''; }} />
      <input ref={vid} type="file" accept="video/*" capture="environment" className="hidden"
        onChange={e => { if (e.target.files?.length) { setSkipped(picked.add(e.target.files)); setLastKind('video'); setSource('again'); } e.target.value = ''; }} />
      {source && <MediaSourceSheet again={source === 'again'} lastKind={lastKind} count={picked.files.length}
        onPhoto={() => { setSource(null); cam.current?.click(); }} onVideo={() => { setSource(null); vid.current?.click(); }}
        onLibrary={() => { setSource(null); input.current?.click(); }} onClose={() => setSource(null)} />}
      {sending && picked.files.length > 0 && <span className="text-meta text-muted-ink" aria-live="polite">Uploading photos: {done} of {picked.files.length} added.</span>}
      {!sending && skipped > 0 && <span className="text-meta text-danger">{skipped === 1 ? '1 file was' : `${skipped} files were`} not a photo or video and was left out.</span>}
      {!sending && !picked.files.length && <span className="text-meta text-muted-ink">Saved as the job's Before photos. Photos and videos.</span>}
    </div>
  );
}
