import { useEffect, useRef, useState } from 'react';
import { Button } from '../../components/Button';
import { Eyebrow, Segmented } from '../../components/Metric';
import { EmptyState } from '../../components/States';
import { StaleBanner, TableSkeleton } from '../../components/DataState';
import { DateField } from '../../components/inputs/DateField';
import { api, errorMessage } from '../../lib/api';
import { count, date, plural, buildingName } from '../../lib/format';
import { useUrlState, FilterSelect, BusyBar } from '../finance/listKit';
import { ListToolbar } from '../../components/ListToolbar';
import { type Review } from './ReviewCard';
import { ReviewRow } from './ReviewRow';
import { ReviewSurface } from './reviewUi';
import { BAD_REVIEW_MAX, tagInfo } from '../../lib/reviewRules';

interface Page {
  data: Review[]; total: number; channexConnected: boolean; canMarkHandled: boolean;
  units: { id: string; label: string; propertyId: string | null }[]; buildings: { id: string; label: string }[];
}
const PAGE = 50;
const HANDLED_OPTIONS: { key: '' | 'no' | 'yes'; label: string }[] = [{ key: '', label: 'All' }, { key: 'no', label: 'Not handled' }, { key: 'yes', label: 'Handled' }];
const CHANNELS = [{ value: 'airbnb', label: 'Airbnb' }, { value: 'booking_com', label: 'Booking.com' }, { value: 'agoda', label: 'Agoda' }, { value: 'direct', label: 'Direct' }];

/** All reviews and Bad reviews: newest first, every filter in the address. Pages of 50 load as the list is scrolled
 *  to its end (or with Show more), so nothing is cut off: the count above always says how many match. */
export function ReviewFeed({ bad, canReply, fixed }: { bad: boolean; canReply: boolean; fixed?: Record<string, string> }) {
  const url = useUrlState();
  const handledFilter = (bad && HANDLED_OPTIONS.find(option => option.key === url.get('handled'))?.key) || '';
  const f = {
    q: url.get('q'), channel: url.get('channel'), propertyId: url.get('propertyId'), unitId: url.get('unitId'),
    rating: bad ? '' : url.get('rating'), reply: url.get('reply'), from: url.get('from'), to: url.get('to'), matched: url.get('matched'),
    hidden: url.get('hidden'), tag: url.get('tag'), lowClean: url.get('lowClean'), handled: handledFilter,
  };
  const key = JSON.stringify({ ...f, bad, ...fixed });
  const [rows, setRows] = useState<Review[] | null>(null);
  const [meta, setMeta] = useState<Omit<Page, 'data'> | null>(null);
  const [page, setPage] = useState(1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const live = useRef(key);
  const [openReviewId, setOpenReviewId] = useState<string | null>(null);
  const shownPageCount = useRef(page);
  shownPageCount.current = page;
  const latestRequestId = useRef(0);

  const fetchPage = (pageNumber: number) => api.get<Page>('/reviews', { ...f, ...fixed, bad: bad ? '1' : '', page: pageNumber, pageSize: PAGE });
  const toMeta = ({ total, channexConnected, canMarkHandled, units, buildings }: Page) => ({ total, channexConnected, canMarkHandled, units, buildings });

  async function load(p: number) {
    setBusy(true);
    const requestId = ++latestRequestId.current;
    try {
      const res = await fetchPage(p);
      if (latestRequestId.current !== requestId) return;
      setRows(prev => (p === 1 ? res.data : [...(prev ?? []), ...res.data]));
      setMeta(toMeta(res));
      setPage(p);
      setError(null);
    } catch (e) {
      if (latestRequestId.current === requestId) setError(errorMessage(e, 'Reviews could not be loaded.'));
    } finally { if (latestRequestId.current === requestId) setBusy(false); }
  }
  async function refreshShownPages() {
    if (live.current !== key) return;
    const requestId = ++latestRequestId.current;
    const pageCount = shownPageCount.current;
    setBusy(true);
    try {
      const responses = await Promise.all(Array.from({ length: pageCount }, (_, index) => fetchPage(index + 1)));
      if (latestRequestId.current !== requestId) return;
      setRows(responses.flatMap(response => response.data));
      setMeta(toMeta(responses[0]));
      setPage(pageCount);
      setError(null);
    } catch (refreshError) {
      if (latestRequestId.current === requestId) setError(errorMessage(refreshError, 'Reviews could not be loaded.'));
    } finally { if (latestRequestId.current === requestId) setBusy(false); }
  }
  const latestRefresh = useRef(refreshShownPages);
  useEffect(() => { latestRefresh.current = refreshShownPages; });
  useEffect(() => { live.current = key; setOpenReviewId(null); void load(1); }, [key]); // eslint-disable-line react-hooks/exhaustive-deps

  const more = (rows?.length ?? 0) < (meta?.total ?? 0);
  // Loads the next page when the end of the list comes into view.
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = end.current;
    if (!el || !more) return undefined;
    const io = new IntersectionObserver(es => { if (es.some(e => e.isIntersecting) && !busy) void load(page + 1); }, { rootMargin: '400px' });
    io.observe(el);
    return () => io.disconnect();
  }); // eslint-disable-line react-hooks/exhaustive-deps

  const listRef = useRef<HTMLUListElement>(null);
  const handledSwitchRef = useRef<HTMLDivElement>(null);
  const leavingRow = useRef<{ reviewId: string; neighbourId: string | undefined } | null>(null);
  useEffect(() => {
    const leaving = leavingRow.current;
    if (!leaving || rows?.some(review => review.id === leaving.reviewId)) return;
    leavingRow.current = null;
    if (document.activeElement !== document.body) return;
    const neighbour = listRef.current?.querySelector<HTMLButtonElement>(`[data-review-id="${leaving.neighbourId}"] > button`);
    (neighbour ?? handledSwitchRef.current?.querySelector<HTMLButtonElement>('[aria-pressed="true"]'))?.focus();
  }, [rows]);
  const applyHandled = (reviewId: string, handled: Review['handled']) => {
    const isLeavingList = handledFilter !== '' && (handledFilter === 'yes') !== Boolean(handled);
    if (isLeavingList && rows) {
      const position = rows.findIndex(review => review.id === reviewId);
      leavingRow.current = { reviewId, neighbourId: (rows[position + 1] ?? rows[position - 1])?.id };
    }
    setRows(previous => previous?.map(review => (review.id === reviewId ? { ...review, handled } : review)) ?? null);
    void latestRefresh.current();
  };
  const canMarkHandled = bad && meta?.canMarkHandled === true;

  const filtered = Object.entries(f).some(([, v]) => v);
  const set = (patch: Record<string, string | null>) => url.set(patch);
  const units = (meta?.units ?? []);
  const visibleUnits = f.propertyId ? units.filter(u => u.propertyId === f.propertyId) : units;

  return (
    <>
      {bad && (
        <div ref={handledSwitchRef} className="flex flex-wrap items-center gap-3">
          {canMarkHandled && <Segmented label="Handled" options={HANDLED_OPTIONS} value={handledFilter} onChange={choice => set({ handled: choice || null })} />}
          <p className="m-0 text-copy text-muted-ink">{BAD_REVIEW_MAX} stars or fewer</p>
        </div>
      )}
      <ListToolbar
        search={{ value: f.q, onChange: v => set({ q: v.trim() || null }), placeholder: 'Search guest, unit, reservation or words in the review', label: 'Search reviews' }}
        leading={<FilterSelect className="flex-[0_1_190px] min-w-[150px]" label="Unit" all="All units" value={f.unitId} onChange={v => set({ unitId: v || null })}
          options={visibleUnits.map(u => ({ value: u.id, label: u.label }))} />}
        filters={[
          { key: 'channel', label: 'Channel', value: f.channel, onChange: v => set({ channel: v || null }), allLabel: 'All channels', options: CHANNELS },
          { key: 'building', label: 'Building', value: f.propertyId, onChange: v => set({ propertyId: v || null, unitId: null }), allLabel: 'All buildings',
            options: (meta?.buildings ?? []).map(b => ({ value: b.id, label: buildingName(b.label) })) },
          ...(!bad ? [{ key: 'rating', label: 'Rating', value: f.rating, onChange: (v: string) => set({ rating: v || null }), allLabel: 'Any rating',
            options: [5, 4, 3, 2, 1].map(n => ({ value: String(n), label: `${n} ${n === 1 ? 'star' : 'stars'}` })) }] : []),
          { key: 'reply', label: 'Reply', value: f.reply, onChange: v => set({ reply: v || null }), allLabel: 'Any reply state',
            options: [{ value: 'needs_reply', label: 'Needs reply' }, { value: 'replied', label: 'Replied' }, { value: 'not_posted', label: 'Saved, not posted' }] },
          { key: 'show', label: 'Show', value: f.hidden === '1' ? 'hidden' : f.lowClean === '1' ? 'lowClean' : '', allLabel: 'Every review',
            onChange: v => set({ hidden: v === 'hidden' ? '1' : null, lowClean: v === 'lowClean' ? '1' : null }),
            options: [{ value: 'hidden', label: 'Hidden until you review the guest' }, { value: 'lowClean', label: 'Low cleanliness' }] },
          { key: 'matched', label: 'Reservation', value: f.matched, onChange: v => set({ matched: v || null }), allLabel: 'Every review',
            options: [{ value: 'no', label: 'No reservation matched' }] },
        ]}
        panelExtra={<>
          <h3 className="m-0 mb-1.5 text-caption"><Eyebrow>Reviewed</Eyebrow></h3>
          <div className="grid grid-cols-2 gap-1.5">
            <DateField aria-label="Reviewed from" value={f.from} onChange={v => set({ from: v || null })} max={f.to || undefined} />
            <DateField aria-label="Reviewed to" value={f.to} onChange={v => set({ to: v || null })} min={f.from || undefined} />
          </div>
        </>}
        chips={[
          ...(f.unitId ? [{ key: 'unit', label: `Unit: ${units.find(u => u.id === f.unitId)?.label ?? f.unitId}`, onRemove: () => set({ unitId: null }) }] : []),
          ...(f.from || f.to ? [{ key: 'dates', label: `Reviewed: ${f.from ? date(f.from) : 'any'} to ${f.to ? date(f.to) : 'any'}`, onRemove: () => set({ from: null, to: null }) }] : []),
          ...(f.tag ? [{ key: 'tag', label: `Tag: ${tagInfo(f.tag).label}`, onRemove: () => set({ tag: null }) }] : []),
        ]}
        right={<span className="text-meta text-muted-ink tabular-nums">{meta ? (rows && rows.length < meta.total ? `Showing ${count(rows.length)} of ${plural(meta.total, bad ? 'bad review' : 'review')}` : plural(meta.total, bad ? 'bad review' : 'review')) : 'Loading reviews'}</span>}
      />
      {error && <StaleBanner message={`Showing the last reviews we have. ${error}`} onRetry={() => load(1)} />}
      {rows === null ? (
        <ReviewSurface><TableSkeleton rows={4} cols={3} /></ReviewSurface>
      ) : rows.length === 0 ? (
        filtered
          ? <EmptyState kind="filtered" title={bad ? 'No bad reviews match these filters.' : 'No reviews match these filters.'} action={{ label: 'Clear filters', onClick: () => set({ q: null, channel: null, propertyId: null, unitId: null, rating: null, reply: null, from: null, to: null, matched: null, hidden: null, tag: null, lowClean: null, handled: null }) }} />
          : bad
            ? <EmptyState icon="Star" title="No bad reviews" body={`No guest has given ${BAD_REVIEW_MAX} stars or fewer.`} />
            : <EmptyState icon="Star" title="No reviews yet"
                body={meta?.channexConnected ? 'Reviews arrive from Airbnb and Booking.com through Channex once guests leave them.' : 'Reviews arrive from Airbnb and Booking.com through Channex, which is not connected on this system.'} />
      ) : (
        <div className="relative flex flex-col gap-3">
          <BusyBar on={busy} />
          <ReviewSurface>
            <ul ref={listRef} className="@container list-none m-0 p-0">
              {rows.map(review => (
                <ReviewRow key={review.id} review={review} canReply={canReply} isOpen={openReviewId === review.id}
                  onToggle={() => setOpenReviewId(openReviewId === review.id ? null : review.id)} onChanged={() => void refreshShownPages()}
                  isBadList={bad} onHandledChange={canMarkHandled ? handled => applyHandled(review.id, handled) : undefined} />
              ))}
            </ul>
          </ReviewSurface>
          <div ref={end} />
          {more && <Button variant="secondary" className="self-center" loading={busy} onClick={() => load(page + 1)}>Show more ({count((meta?.total ?? 0) - rows.length)} left)</Button>}
        </div>
      )}
    </>
  );
}
