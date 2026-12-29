import { useEffect, useState } from 'react';
import { Switch } from '../../components/Switch';
import { Button } from '../../components/Button';
import { Modal } from '../../components/Modal';
import { Field } from '../../components/Field';
import { Segmented } from '../../components/Metric';
import { EmptyState } from '../../components/States';
import { StaleBanner, TableSkeleton } from '../../components/DataState';
import { ListToolbar } from '../../components/ListToolbar';
import { useToast } from '../../components/Toast';
import { useConfirm } from '../../components/ConfirmDialog';
import Icon from '../../components/Icon';
import { api, errorMessage, ApiFailure } from '../../lib/api';
import { useApi } from '../../lib/useApi';
import { dateRange, dateTime, count, plural } from '../../lib/format';
import { useNow } from '../../lib/useMedia';
import { cx, TONE } from '../../lib/design-tokens';
import { useUrlState, FilterSelect } from '../finance/listKit';
import {
  GUEST_REVIEW_CATEGORIES, GUEST_CATEGORY_LABELS, GUEST_REVIEW_TAGS, GUEST_REVIEW_WINDOW_DAYS, BAD_GUEST_SEND_DAY,
  tagInfo, timeLeft, type GuestReviewCategory,
} from '../../lib/reviewRules';
import { Countdown, GuestStayRow, URGENT_TIME_LEFT_MS } from './GuestStayRow';
import { unitLabel } from './ReviewCard';
import { Notice, ReviewSurface, ReviewTile, ROW_FOCUS, ROW_DIVIDER, StarMark, TILE_GRID } from './reviewUi';

/* Review guests (owner, 3 Nov 2026): Airbnb lets the host review the guest for GUEST_REVIEW_WINDOW_DAYS after checkout,
 * and hides the guest's review of us until we do. The form follows Airbnb's own steps: cleanliness, communication and
 * respect for house rules (stars and tags each), the public review, a private note to the guest, and whether we would
 * host them again. Rules write the easy ones by themselves; a Bad guest's review waits to day BAD_GUEST_SEND_DAY. */

interface GReview {
  id: string; state: 'needs_approval' | 'scheduled' | 'sent' | 'failed'; source: 'manual' | 'rule'; ruleName: string | null;
  cleanliness: number; communication: number; respect_house_rules: number; publicReview: string; privateNote: string; recommend: boolean; tags: string[];
  sendAfter: string | null; attempts: number; lastError: string | null; sentAt: string | null; writtenBy: string | null;
}
export interface GuestStay {
  reservationId: string; guestName: string; unitId: string; unitNumber: string; propertyName: string | null; checkIn: string; checkOut: string; bookingRef: string | null;
  deadline: string; windowOpen: boolean; badGuest: boolean; badGuestNote: string | null; badGuestSendAt: string; blacklisted: boolean;
  theirReview: { id: string; linked: boolean; hidden: boolean; rating: number | null } | null;
  review: GReview | null;
}
interface Payload {
  data: GuestStay[]; channexConnected: boolean;
  counts: { due: number; notWritten: number; needsApproval: number; failed: number; held: number; closingSoon: number };
}
type Send = { state: 'sent' | 'scheduled' | 'failed'; reason?: string };

const SHOWN_STAYS_STEP = 50;
const MINUTE_MS = 60_000;

const isClosingSoon = (stay: GuestStay, now: number): boolean =>
  stay.windowOpen && !stay.review && timeLeft(stay.deadline, now).ms < URGENT_TIME_LEFT_MS;

const matchesFilters = (stay: GuestStay, searchText: string, unitId: string): boolean => {
  if (unitId && stay.unitId !== unitId) return false;
  const needle = searchText.trim().toLowerCase();
  return [stay.guestName, unitLabel(stay), stay.bookingRef ?? ''].some(field => field.toLowerCase().includes(needle));
};

const unitOptionsOf = (stays: GuestStay[]): { value: string; label: string }[] =>
  [...new Map(stays.map(stay => [stay.unitId, unitLabel(stay)]))]
    .map(([value, label]) => ({ value, label }))
    .sort((first, second) => first.label.localeCompare(second.label, undefined, { numeric: true }));

function sendToast(toast: ReturnType<typeof useToast>, send: Send | undefined, guest: string) {
  if (!send) return;
  if (send.state === 'sent') toast({ tone: 'success', title: `Review of ${guest} sent to Airbnb.` });
  else if (send.state === 'scheduled') toast({ tone: 'info', title: 'Review saved, not sent yet.', body: send.reason ?? 'It goes on the next run.' });
  else toast({ tone: 'warning', title: 'Review saved, not sent.', body: `${send.reason ?? 'Airbnb did not take it.'} Use Retry.` });
}

export function GuestReviews({ canWrite }: { canWrite: boolean }) {
  const url = useUrlState();
  const toast = useToast();
  const [confirmUi, ask] = useConfirm();
  const v = url.get('gview');
  const view = v === 'sent' || v === 'all' || v === 'soon' ? v : 'due';
  const { data: payload, loading, error, reload } = useApi<Payload>(`/reviews/guest-reviews?view=${view === 'soon' ? 'due' : view}`);
  const [writing, setWriting] = useState<GuestStay | null>(null);
  const [panel, setPanel] = useState<'templates' | 'rules' | 'settings' | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const counts = payload?.counts;
  const searchText = url.get('gq');
  const unitId = url.get('gunit');
  const now = useNow(MINUTE_MS);
  const [openStayId, setOpenStayId] = useState<string | null>(null);
  const [shownLimit, setShownLimit] = useState(SHOWN_STAYS_STEP);
  useEffect(() => { setOpenStayId(null); setShownLimit(SHOWN_STAYS_STEP); }, [view, searchText, unitId]);
  const listedStays = payload?.data ?? [];
  const stays = view === 'soon' ? listedStays.filter(stay => isClosingSoon(stay, now)) : listedStays;
  const matchingStays = stays.filter(stay => matchesFilters(stay, searchText, unitId));
  const shownStays = matchingStays.slice(0, shownLimit);
  const unitOptions = unitOptionsOf(stays);
  const tiles: { label: string; total: number | undefined; tone: 'warning' | 'critical'; hint?: string }[] = [
    { label: 'To review', total: counts?.due, tone: 'warning', hint: 'Window open' },
    { label: 'Close soon', total: counts?.closingSoon, tone: 'critical', hint: 'Within 2 days' },
    { label: 'Need approval', total: counts?.needsApproval, tone: 'warning', hint: 'Written by a rule' },
    { label: 'Not sent', total: counts?.failed, tone: 'critical', hint: counts?.held ? `${count(counts.held)} held for Bad guests` : counts?.failed ? 'Use Retry' : undefined },
  ];

  async function act(s: GuestStay, action: 'approve' | 'retry' | 'discard') {
    if (!s.review) return;
    if (action === 'discard') {
      const ok = await ask({ title: `Drop this review of ${s.guestName}?`, body: 'It has not been sent. You can write it again while the window is open.', confirmLabel: 'Drop review', cancelLabel: 'Keep review', danger: true });
      if (ok === null) return;
    }
    setBusy(s.reservationId);
    try {
      const res = await api.post<{ send?: Send }>(`/reviews/guest-reviews/${s.review.id}/${action}`, {});
      if (action === 'discard') toast({ tone: 'success', title: 'Review dropped.' }); else sendToast(toast, res.send, s.guestName);
      reload();
    } catch (e) { toast({ tone: 'critical', title: 'That did not work.', body: errorMessage(e) }); }
    finally { setBusy(null); }
  }

  async function flag(s: GuestStay) {
    let note: string | null = null;
    if (!s.badGuest) {
      note = await ask({ title: `Mark ${s.guestName} as a Bad guest?`, body: `No rule will review them. The review you write is held and sent on day ${BAD_GUEST_SEND_DAY} after checkout (${dateTime(s.badGuestSendAt)}), just before Airbnb closes the window, so they cannot answer it with a review of their own.`, confirmLabel: 'Mark as Bad guest', cancelLabel: 'Back', danger: true, reason: { label: 'What happened (kept here only)', placeholder: 'Smoking in the unit, party, damage ...', optional: true, maxLength: 500 } });
      if (note === null) return;
    }
    setBusy(s.reservationId);
    try {
      await api.post('/reviews/guest-reviews/bad-guest', { reservationId: s.reservationId, badGuest: !s.badGuest, note: note || null });
      toast({ tone: 'success', title: s.badGuest ? 'Bad guest flag removed.' : 'Marked as Bad guest.' });
      reload();
    } catch (e) { toast({ tone: 'critical', title: 'That did not work.', body: errorMessage(e) }); }
    finally { setBusy(null); }
  }

  async function runNow() {
    setBusy('run');
    try {
      const r = await api.post<{ written: number; approval: number; sent: number; waiting: number; failed: number }>('/reviews/guest-reviews/run', {});
      toast({ tone: 'success', title: 'Rules ran.', body: `${plural(r.written + r.approval, 'review')} written (${r.approval} for approval), ${r.sent} sent, ${r.waiting} waiting for Airbnb, ${r.failed} not sent.` });
      reload();
    } catch (e) { toast({ tone: 'critical', title: 'Rules did not run.', body: errorMessage(e) }); }
    finally { setBusy(null); }
  }

  return (
    <>
      {confirmUi}
      {error && <StaleBanner message={`Showing the last list we have. ${error}`} onRetry={reload} />}
      {canWrite && (
        <div className="grid grid-cols-2 gap-2 sm:flex sm:justify-end">
          <Button size="sm" variant="secondary" icon={<Icon name="Play" size="sm" />} loading={busy === 'run'} onClick={runNow}>Run rules now</Button>
          <Button size="sm" variant="secondary" onClick={() => setPanel('templates')}>Templates</Button>
          <Button size="sm" variant="secondary" onClick={() => setPanel('rules')}>Auto rules</Button>
          <Button size="sm" variant="secondary" icon={<Icon name="Settings" size="sm" />} onClick={() => setPanel('settings')}>Settings</Button>
        </div>
      )}

      <div className={cx(TILE_GRID, 'md:grid-cols-4')}>
        {tiles.map(tile => (
          <ReviewTile key={tile.label} label={tile.label} value={tile.total === undefined ? (error ? '-' : undefined) : count(tile.total)}
            tone={tile.total ? tile.tone : undefined} hint={tile.hint} />
        ))}
      </div>

      <div className="flex min-w-0"><Segmented label="Which stays" value={view} onChange={k => url.set({ gview: k === 'due' ? null : k })}
        options={[{ key: 'due', label: 'To review', count: counts?.due }, { key: 'soon', label: 'Close soon', count: counts?.closingSoon }, { key: 'sent', label: 'Sent' }, { key: 'all', label: 'Last 30 days' }]} /></div>

      {payload && !payload.channexConnected && (
        <Notice icon="TriangleAlert" tone="warning" title="Channex is not connected here">Reviews are saved, and sent once Channex is connected.</Notice>
      )}

      <ListToolbar
        search={{ value: searchText, onChange: value => url.set({ gq: value || null }, { replace: true }), placeholder: 'Guest, unit or reservation', label: 'Search guests' }}
        leading={<FilterSelect className="flex-[0_1_190px] min-w-[150px]" label="Unit" all="All units" value={unitId} onChange={value => url.set({ gunit: value || null })} options={unitOptions} />}
        chips={unitId ? [{ key: 'unit', label: `Unit: ${unitOptions.find(option => option.value === unitId)?.label ?? 'not in this view'}`, onRemove: () => url.set({ gunit: null }) }] : []}
        right={payload && <span className="text-meta text-muted-ink tabular-nums">Showing {count(shownStays.length)} of {count(matchingStays.length)}</span>}
      />

      {!payload && loading ? <ReviewSurface><TableSkeleton rows={4} cols={3} /></ReviewSurface> : stays.length === 0 ? (
        <EmptyState icon="Star" title={view === 'due' ? 'No Airbnb guest is waiting for a review' : view === 'soon' ? 'No window closes within 2 days' : view === 'sent' ? 'No guest reviews sent in this period' : 'No Airbnb checkouts in the last 30 days'}
          body={view === 'due' ? `Airbnb stays show here from checkout until the ${GUEST_REVIEW_WINDOW_DAYS}-day window closes.` : undefined} />
      ) : matchingStays.length === 0 ? (
        <EmptyState kind="filtered" title="No guests match these filters." action={{ label: 'Clear filters', onClick: () => url.set({ gq: null, gunit: null }) }} />
      ) : (
        <ReviewSurface>
          <ul className="@container list-none m-0 p-0">
            {shownStays.map(stay => (
              <GuestStayRow key={stay.reservationId} stay={stay} now={now} canWrite={canWrite} isOpen={openStayId === stay.reservationId} isBusy={busy === stay.reservationId}
                onToggle={() => setOpenStayId(openStayId === stay.reservationId ? null : stay.reservationId)}
                onWrite={() => setWriting(stay)} onAct={action => void act(stay, action)} onFlag={() => void flag(stay)} />
            ))}
          </ul>
          {shownStays.length < matchingStays.length && (
            <div className="flex justify-center p-3 [border-top:1px_solid_var(--color-line-soft)]">
              <Button size="sm" variant="secondary" live onClick={() => setShownLimit(shownLimit + SHOWN_STAYS_STEP)}>Show {SHOWN_STAYS_STEP} more</Button>
            </div>
          )}
        </ReviewSurface>
      )}

      {writing && <GuestReviewForm stay={writing} onClose={() => setWriting(null)} onSaved={() => { setWriting(null); reload(); }} />}
      {panel === 'templates' && <TemplatesPanel onClose={() => setPanel(null)} />}
      {panel === 'rules' && <RulesPanel onClose={() => setPanel(null)} />}
      {panel === 'settings' && <SettingsPanel onClose={() => setPanel(null)} />}
    </>
  );
}

/** Five big stars to pick from. */
export function StarPicker({ value, onChange, label }: { value: number; onChange: (n: number) => void; label: string }) {
  return (
    <div role="radiogroup" aria-label={label} className="flex gap-1">
      {[1, 2, 3, 4, 5].map(n => (
        <button key={n} type="button" role="radio" aria-checked={value === n} aria-label={`${n} ${n === 1 ? 'star' : 'stars'}`} onClick={() => onChange(n)}
          className={cx('w-11 h-11 grid place-items-center bg-transparent border-none cursor-pointer text-headline leading-none p-0', ROW_FOCUS, n <= value ? 'text-ink' : 'text-line')}><StarMark /></button>
      ))}
    </div>
  );
}

function TagPicker({ cat, value, onChange, rating }: { cat: GuestReviewCategory; value: string[]; onChange: (t: string[]) => void; rating: number }) {
  // Airbnb offers compliments for a good score and problems for a low one.
  const list = rating >= 4 ? GUEST_REVIEW_TAGS[cat].positive : rating > 0 ? GUEST_REVIEW_TAGS[cat].negative : [];
  if (!list.length) return null;
  return (
    <div className="flex flex-col gap-2">
      <span className="text-meta text-muted-ink">{rating >= 4 ? 'What went well? (optional)' : 'What went wrong? (optional)'}</span>
      <div className="flex flex-wrap gap-2">
        {list.map(code => {
          const on = value.includes(code);
          return (
            <button key={code} type="button" aria-pressed={on} onClick={() => onChange(on ? value.filter(x => x !== code) : [...value, code])}
              className={cx('h-9 max-md:h-11 px-3 rounded-full border border-solid cursor-pointer [font-family:inherit] text-meta', ROW_FOCUS,
                on ? 'border-black bg-black text-white' : 'border-line-strong bg-card text-ink hover:bg-muted')}>{tagInfo(code).label}</button>
          );
        })}
      </div>
    </div>
  );
}

type Draft = { cleanliness: number; communication: number; respect_house_rules: number; publicReview: string; privateNote: string; recommend: boolean | null; tags: string[] };
const STEPS = ['cleanliness', 'communication', 'respect_house_rules', 'public', 'private', 'recommend'] as const;

/** Airbnb's host-reviews-guest form, one step at a time. */
export function GuestReviewForm({ stay, onClose, onSaved }: { stay: GuestStay; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const r = stay.review;
  const [d, setD] = useState<Draft>({
    cleanliness: r?.cleanliness ?? 0, communication: r?.communication ?? 0, respect_house_rules: r?.respect_house_rules ?? 0,
    publicReview: r?.publicReview ?? '', privateNote: r?.privateNote ?? '', recommend: r ? r.recommend : null, tags: r?.tags ?? [],
  });
  const [step, setStep] = useState(0);
  const [busy, setBusy] = useState(false);
  const [templ, setTempl] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const first = stay.guestName.split(' ')[0];
  const key = STEPS[step];
  const isCat = (GUEST_REVIEW_CATEGORIES as readonly string[]).includes(key);
  const ready = isCat ? d[key as GuestReviewCategory] > 0 : key === 'public' ? d.publicReview.trim().length > 0 : key === 'recommend' ? d.recommend !== null : true;
  const missingAnswer = isCat ? 'Pick a star rating.' : key === 'public' ? 'Write the review.' : 'Pick yes or no.';
  const now = useNow(MINUTE_MS);
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setD(x => ({ ...x, [k]: v }));
  // A tag of one category belongs to it; changing a rating clears tags that no longer fit.
  const catTags = (cat: GuestReviewCategory) => d.tags.filter(t => [...GUEST_REVIEW_TAGS[cat].positive, ...GUEST_REVIEW_TAGS[cat].negative].includes(t));
  const setCatTags = (cat: GuestReviewCategory, list: string[]) => set('tags', [...d.tags.filter(t => !catTags(cat).includes(t)), ...list]);
  const rate = (cat: GuestReviewCategory, n: number) => {
    const keep = (n >= 4 ? GUEST_REVIEW_TAGS[cat].positive : GUEST_REVIEW_TAGS[cat].negative);
    setD(x => ({ ...x, [cat]: n, tags: x.tags.filter(t => ![...GUEST_REVIEW_TAGS[cat].positive, ...GUEST_REVIEW_TAGS[cat].negative].includes(t) || keep.includes(t)) }));
  };

  async function useTemplate() {
    setTempl(true);
    try {
      const res = await api.get<{ text: string }>('/reviews/guest-templates', { pick: stay.reservationId });
      set('publicReview', res.text);
    } catch (e) {
      toast({ tone: 'warning', title: 'No template.', body: e instanceof ApiFailure && e.code === 'NO_TEMPLATE' ? 'Add one under Templates first.' : errorMessage(e) });
    } finally { setTempl(false); }
  }

  async function send() {
    setBusy(true);
    try {
      const res = await api.post<{ send: Send }>('/reviews/guest-reviews', { reservationId: stay.reservationId, ...d, recommend: d.recommend === true });
      sendToast(toast, res.send, stay.guestName);
      onSaved();
    } catch (e) {
      if (e instanceof ApiFailure && e.fields) setErrors(e.fields);
      toast({ tone: 'critical', title: 'Review not saved.', body: errorMessage(e) });
    } finally { setBusy(false); }
  }

  const title = isCat ? `How was ${first}'s ${GUEST_CATEGORY_LABELS[key as GuestReviewCategory].toLowerCase()}?`
    : key === 'public' ? `Write a public review for ${first}` : key === 'private' ? `Add a private note for ${first}` : `Would you host ${first} again?`;
  const help = key === 'cleanliness' ? 'Did they leave the place the way they found it?'
    : key === 'communication' ? 'Were they responsive and easy to deal with?'
    : key === 'respect_house_rules' ? 'Did they follow the house rules?'
    : key === 'public' ? 'Shown on their Airbnb profile. Future hosts read it.'
    : key === 'private' ? 'Only they see this. Optional.' : 'Kept between you and Airbnb.';

  return (
    <Modal title={`Review ${stay.guestName}`} sub={`${dateRange(stay.checkIn, stay.checkOut)} · ${unitLabel(stay)}`} onClose={onClose} width={560} footNote={ready ? undefined : missingAnswer}
      footer={<>
        {step > 0 ? <Button variant="secondary" onClick={() => setStep(step - 1)}>Previous step</Button> : <Button variant="secondary" onClick={onClose}>Close</Button>}
        {step < STEPS.length - 1
          ? <Button variant="primary" disabled={!ready} disabledReason={missingAnswer} onClick={() => setStep(step + 1)}>Next</Button>
          : <Button variant="brand" loading={busy} disabled={!ready} disabledReason={missingAnswer} onClick={send}>{stay.badGuest ? 'Save, send on day 13' : 'Submit review'}</Button>}
      </>}>
      <div className="flex flex-col gap-4">
        <div className="flex items-center justify-between gap-3 flex-wrap rounded-control bg-muted px-3 py-2">
          <Countdown deadline={stay.deadline} now={now} />
          <span className="text-meta text-muted-ink">to review {first} on Airbnb</span>
        </div>
        {stay.badGuest && <Notice icon="UserX" tone="critical" title="Bad guest">Saved now, sent on {dateTime(stay.badGuestSendAt)} so they cannot answer it.</Notice>}
        <div className="flex gap-1" aria-hidden>
          {STEPS.map((s, i) => <span key={s} className={cx('h-1 flex-1 rounded-full', i <= step ? 'bg-ink' : 'bg-line')} />)}
        </div>
        <div className="flex flex-col gap-1">
          <span className="text-caption text-muted-ink">Step {step + 1} of {STEPS.length}</span>
          <h3 className="m-0 text-heading font-semibold">{title}</h3>
          <span className="text-copy text-muted-ink">{help}</span>
        </div>

        {isCat && (
          <>
            <StarPicker value={d[key as GuestReviewCategory]} onChange={n => rate(key as GuestReviewCategory, n)} label={GUEST_CATEGORY_LABELS[key as GuestReviewCategory]} />
            <TagPicker cat={key as GuestReviewCategory} rating={d[key as GuestReviewCategory]} value={catTags(key as GuestReviewCategory)} onChange={l => setCatTags(key as GuestReviewCategory, l)} />
          </>
        )}
        {key === 'public' && (
          <div className="flex flex-col gap-2">
            <textarea value={d.publicReview} onChange={e => set('publicReview', e.target.value)} rows={6} maxLength={1000} aria-label="Public review"
              placeholder={`${first} was a great guest ...`}
              className="w-full box-border px-3 py-2.5 [font-family:inherit] text-copy text-ink bg-card border border-solid border-line rounded-control outline-none resize-y" />
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <Button size="sm" variant="secondary" loading={templ} onClick={useTemplate}>{d.publicReview ? 'Another template' : 'Use a template'}</Button>
              <span className="text-caption text-muted-ink tabular-nums">{d.publicReview.length} / 1,000</span>
            </div>
            {errors.publicReview && <span className={cx('text-meta', TONE.critical.text)}>{errors.publicReview}</span>}
          </div>
        )}
        {key === 'private' && (
          <textarea value={d.privateNote} onChange={e => set('privateNote', e.target.value)} rows={4} maxLength={1000} aria-label="Private note"
            placeholder="Thanks for looking after the place ..."
            className="w-full box-border px-3 py-2.5 [font-family:inherit] text-copy text-ink bg-card border border-solid border-line rounded-control outline-none resize-y" />
        )}
        {key === 'recommend' && (
          <div className="grid grid-cols-2 gap-3">
            {[{ v: true, label: 'Yes', icon: 'Check' }, { v: false, label: 'No', icon: 'X' }].map(o => (
              <button key={o.label} type="button" aria-pressed={d.recommend === o.v} onClick={() => set('recommend', o.v)}
                className={cx('h-20 rounded-card border border-solid cursor-pointer [font-family:inherit] text-heading font-semibold flex items-center justify-center gap-2', ROW_FOCUS,
                  d.recommend === o.v ? 'border-black bg-black text-white' : 'border-line-strong bg-card text-ink hover:bg-muted')}>
                <Icon name={o.icon} />{o.label}
              </button>
            ))}
          </div>
        )}
        {key === 'recommend' && d.recommend !== null && (
          <div className="flex flex-col gap-1 text-meta text-muted-ink">
            <span>{GUEST_REVIEW_CATEGORIES.map(k => `${GUEST_CATEGORY_LABELS[k]} ${d[k]}/5`).join(' · ')}</span>
            {d.tags.length > 0 && <span>Tags: {d.tags.map(t => tagInfo(t).label).join(', ')}</span>}
          </div>
        )}
      </div>
    </Modal>
  );
}

interface Template { id: string; title: string; body: string; active: boolean; useCount: number }
function TemplatesPanel({ onClose }: { onClose: () => void }) {
  const toast = useToast();
  const { data, reload } = useApi<{ data: Template[] }>('/reviews/guest-templates');
  const [edit, setEdit] = useState<{ id?: string; title: string; body: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  async function save() {
    if (!edit) return;
    setBusy(true);
    try {
      if (edit.id) await api.patch(`/reviews/guest-templates/${edit.id}`, { title: edit.title, body: edit.body });
      else await api.post('/reviews/guest-templates', { title: edit.title, body: edit.body });
      toast({ tone: 'success', title: 'Template saved.' });
      setEdit(null); setErrors({}); reload();
    } catch (e) { if (e instanceof ApiFailure && e.fields) setErrors(e.fields); toast({ tone: 'critical', title: 'Template not saved.', body: errorMessage(e) }); }
    finally { setBusy(false); }
  }
  async function toggle(t: Template) {
    try { await api.patch(`/reviews/guest-templates/${t.id}`, { active: !t.active }); reload(); }
    catch (e) { toast({ tone: 'critical', title: 'Not changed.', body: errorMessage(e) }); }
  }
  async function remove(t: Template) {
    try { await api.del(`/reviews/guest-templates/${t.id}`); toast({ tone: 'success', title: 'Template removed.' }); reload(); }
    catch (e) { toast({ tone: 'critical', title: 'Not removed.', body: errorMessage(e) }); }
  }
  return (
    <Modal title="Guest review templates" sub="A review written by a rule or with Use a template takes one at random among the least used, so guests do not all read the same words. {guest} is the guest's first name, {unit} the unit." onClose={onClose} width={620}
      footer={edit
        ? <><Button variant="secondary" onClick={() => setEdit(null)}>Cancel</Button><Button variant="primary" loading={busy} onClick={save}>Save template</Button></>
        : <><Button variant="secondary" onClick={onClose}>Close</Button><Button variant="primary" onClick={() => setEdit({ title: '', body: '' })}>Add template</Button></>}>
      {edit ? (
        <div className="flex flex-col gap-4">
          <Field label="Name" value={edit.title} onChange={e => setEdit({ ...edit, title: e.target.value })} error={errors.title} maxLength={80} />
          <label className="flex flex-col gap-1.5 text-meta font-medium text-muted-ink">Review text
            <textarea value={edit.body} onChange={e => setEdit({ ...edit, body: e.target.value })} rows={5} maxLength={1000}
              className="w-full box-border px-3 py-2.5 [font-family:inherit] text-copy text-ink bg-card border border-solid border-line rounded-control outline-none resize-y" />
          </label>
          {errors.body && <span className={cx('text-meta', TONE.critical.text)}>{errors.body}</span>}
        </div>
      ) : (
        <div className="flex flex-col">
          {(data?.data ?? []).length === 0 && <EmptyState bare icon="FileText" title="No templates yet" body="Add three or four so rules can vary the words." />}
          {(data?.data ?? []).map(t => (
            <div key={t.id} className={cx('flex items-start gap-3 py-3', ROW_DIVIDER)}>
              <div className="flex-1 min-w-0 flex flex-col gap-0.5">
                <span className={cx('text-copy font-medium', !t.active && 'text-muted-ink')}>{t.title}{!t.active ? ' (off)' : ''}</span>
                <span className="text-meta text-muted-ink [overflow-wrap:anywhere]">{t.body}</span>
                <span className="text-meta text-muted-ink">Used {plural(t.useCount, 'time')}</span>
              </div>
              <div className="flex gap-2 flex-wrap justify-end">
                <Button size="sm" variant="ghost" onClick={() => setEdit({ id: t.id, title: t.title, body: t.body })}>Edit</Button>
                <Button size="sm" variant="ghost" onClick={() => toggle(t)}>{t.active ? 'Turn off' : 'Turn on'}</Button>
                <Button size="sm" variant="ghost" onClick={() => remove(t)}>Remove</Button>
              </div>
            </div>
          ))}
        </div>
      )}
    </Modal>
  );
}

interface Rule { id: string; name: string; condition: 'no_issues' | 'always'; mode: 'auto' | 'approval'; active: boolean; cleanliness: number; communication: number; respect_house_rules: number; recommend: boolean; tags: string[] }
const BLANK_RULE: Omit<Rule, 'id'> = { name: '', condition: 'no_issues', mode: 'approval', active: true, cleanliness: 5, communication: 5, respect_house_rules: 5, recommend: true, tags: [] };
function RulesPanel({ onClose }: { onClose: () => void }) {
  const toast = useToast();
  const { data, reload } = useApi<{ data: Rule[] }>('/reviews/guest-rules');
  const [edit, setEdit] = useState<(Omit<Rule, 'id'> & { id?: string }) | null>(null);
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  async function save() {
    if (!edit) return;
    setBusy(true);
    try {
      const { id, ...body } = edit;
      if (id) await api.patch(`/reviews/guest-rules/${id}`, body); else await api.post('/reviews/guest-rules', body);
      toast({ tone: 'success', title: 'Rule saved.' });
      setEdit(null); setErrors({}); reload();
    } catch (e) { if (e instanceof ApiFailure && e.fields) setErrors(e.fields); toast({ tone: 'critical', title: 'Rule not saved.', body: errorMessage(e) }); }
    finally { setBusy(false); }
  }
  async function remove(r: Rule) {
    try { await api.del(`/reviews/guest-rules/${r.id}`); toast({ tone: 'success', title: 'Rule removed.' }); reload(); }
    catch (e) { toast({ tone: 'critical', title: 'Not removed.', body: errorMessage(e) }); }
  }
  const cond = (c: string) => (c === 'always' ? 'Every finished stay' : 'No repair reported during the stay');
  return (
    <Modal title="Auto rules" sub="After checkout, the first rule that fits writes the review with its stars and a random template. Never for a Bad guest or a guest on the Blacklist." onClose={onClose} width={620}
      footer={edit
        ? <><Button variant="secondary" onClick={() => setEdit(null)}>Cancel</Button><Button variant="primary" loading={busy} onClick={save}>Save rule</Button></>
        : <><Button variant="secondary" onClick={onClose}>Close</Button><Button variant="primary" onClick={() => setEdit({ ...BLANK_RULE })}>Add rule</Button></>}>
      {edit ? (
        <div className="flex flex-col gap-4">
          <Field label="Name" value={edit.name} onChange={e => setEdit({ ...edit, name: e.target.value })} error={errors.name} maxLength={80} placeholder="No issues: 5 stars" />
          <div className="flex flex-col gap-1.5"><span className="text-meta font-medium text-muted-ink">When</span>
            <Segmented label="When" value={edit.condition} onChange={k => setEdit({ ...edit, condition: k })}
              options={[{ key: 'no_issues', label: 'No issues reported' }, { key: 'always', label: 'Every stay' }]} />
          </div>
          {GUEST_REVIEW_CATEGORIES.map(k => (
            <div key={k} className="flex items-center justify-between gap-3 flex-wrap">
              <span className="text-copy">{GUEST_CATEGORY_LABELS[k]}</span>
              <StarPicker value={edit[k]} onChange={n => setEdit({ ...edit, [k]: n })} label={GUEST_CATEGORY_LABELS[k]} />
            </div>
          ))}
          <div className="flex flex-col gap-1.5"><span className="text-meta font-medium text-muted-ink">Would host again</span>
            <Segmented label="Would host again" value={edit.recommend ? 'yes' : 'no'} onChange={k => setEdit({ ...edit, recommend: k === 'yes' })}
              options={[{ key: 'yes', label: 'Yes' }, { key: 'no', label: 'No' }]} />
          </div>
          <div className="flex flex-col gap-1.5"><span className="text-meta font-medium text-muted-ink">Then</span>
            <Segmented label="Then" value={edit.mode} onChange={k => setEdit({ ...edit, mode: k })}
              options={[{ key: 'approval', label: 'Needs approval' }, { key: 'auto', label: 'Send by itself' }]} />
          </div>
          <div className="flex flex-col gap-1.5"><span className="text-meta font-medium text-muted-ink">Rule is</span>
            <Segmented label="Rule is" value={edit.active ? 'on' : 'off'} onChange={k => setEdit({ ...edit, active: k === 'on' })}
              options={[{ key: 'on', label: 'On' }, { key: 'off', label: 'Off' }]} />
          </div>
        </div>
      ) : (
        <div className="flex flex-col">
          {(data?.data ?? []).length === 0 && <EmptyState bare icon="Play" title="No rules yet" body="Add one such as: no issues reported, 5 stars, needs approval." />}
          {(data?.data ?? []).map((r, i) => (
            <div key={r.id} className={cx('flex items-start gap-3 py-3', ROW_DIVIDER)}>
              <span className="w-6 text-meta text-muted-ink tabular-nums">{i + 1}.</span>
              <div className="flex-1 min-w-0 flex flex-col gap-0.5">
                <span className={cx('text-copy font-medium', !r.active && 'text-muted-ink')}>{r.name}{!r.active ? ' (off)' : ''}</span>
                <span className="text-meta text-muted-ink">{cond(r.condition)} · {GUEST_REVIEW_CATEGORIES.map(k => `${r[k]}/5`).join(' ')} · {r.recommend ? 'host again' : 'not again'} · {r.mode === 'auto' ? 'sends by itself' : 'needs approval'}</span>
              </div>
              <div className="flex gap-2">
                <Button size="sm" variant="ghost" onClick={() => setEdit({ ...r })}>Edit</Button>
                <Button size="sm" variant="ghost" onClick={() => remove(r)}>Remove</Button>
              </div>
            </div>
          ))}
        </div>
      )}
    </Modal>
  );
}

function SettingsPanel({ onClose }: { onClose: () => void }) {
  const toast = useToast();
  const { data, reload } = useApi<{ aiConfigured: boolean; aiDrafts: boolean }>('/reviews/settings');
  const [busy, setBusy] = useState(false);
  async function flip() {
    if (!data) return;
    setBusy(true);
    try { await api.put('/reviews/settings', { aiDrafts: !data.aiDrafts }); toast({ tone: 'success', title: data.aiDrafts ? 'AI draft replies turned off.' : 'AI draft replies turned on.' }); reload(); }
    catch (e) { toast({ tone: 'critical', title: 'Not changed.', body: errorMessage(e) }); }
    finally { setBusy(false); }
  }
  return (
    <Modal title="Reviews settings" onClose={onClose} footer={<Button variant="secondary" onClick={onClose}>Close</Button>}>
      <div className="flex flex-col gap-4">
        <div className="flex items-start justify-between gap-4">
          <div className="flex flex-col gap-1">
            <span className="text-copy font-semibold">AI draft replies</span>
            <span className="text-meta text-muted-ink">Draft reply on a review or a guest message writes a suggestion into the reply box. It is never posted or sent by itself: someone reads it and presses Post.</span>
          </div>
          <Switch checked={!!data?.aiDrafts} label="AI draft replies" disabled={!data?.aiConfigured || busy} onChange={() => flip()} />
        </div>
        {data && !data.aiConfigured && (
          <Notice icon="TriangleAlert" tone="warning" title="AI drafting is not set up">
            It needs an AI key on this system (the secret ANTHROPIC_API_KEY), which management adds in Cloudflare. Until then Draft reply says it is not set up.
          </Notice>
        )}
      </div>
    </Modal>
  );
}
