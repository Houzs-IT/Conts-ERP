import { DataTable, type Column } from '../../components/DataTable';
import { Eyebrow, Segmented } from '../../components/Metric';
import { EmptyState } from '../../components/States';
import { StaleBanner } from '../../components/DataState';
import { useApi } from '../../lib/useApi';
import { rating as fmtRating, date as fmtDate, count, plural, buildingName } from '../../lib/format';
import { cx, TONE } from '../../lib/design-tokens';
import { useUrlState } from '../finance/listKit';
import { BAD_REVIEW_MAX, AIRBNB_CATEGORIES, CATEGORY_FLAG_BELOW, categoryLabel, categoryFlagged } from '../../lib/reviewRules';
import { channelName, otherReviewChannels, reviewSourcesText, type ChannelReviews } from '../../lib/reviewSources';
import Icon from '../../components/Icon';
import { CARD_INSET, CategoryGrid, Distribution, ReviewSurface, ReviewTile, ROW_FOCUS, StarMark, TILE_GRID } from './reviewUi';
import type { CategoryAverages } from './ReviewHealth';

interface Summary {
  average: number | null; stars: Record<string, number>; channexConnected: boolean;
  summary: { total: number; replied: number; notPosted: number; unmatched: number; bad: number; hidden: number; imported: number; badNotHandled?: number };
  canMarkHandled?: boolean;
  byChannel: { airbnb: { reviews: number; average: number | null }; booking_com: { reviews: number; average: number | null } };
  channels?: ChannelReviews[];
}
const CHANNEL_CARD = 'relative flex flex-col items-start gap-1 rounded-card border border-solid border-line bg-card p-3 md:p-4 shadow-[var(--shadow-card)] hover:shadow-[var(--shadow-raised)] cursor-pointer [font-family:inherit] text-left text-ink min-w-0 sm:min-w-[150px]';
export interface PlaceRow {
  id: string; unitId: string | null; unitNumber: string | null; propertyId: string | null; propertyName: string | null; units: number;
  reviews: number; average: number | null; lastReviewAt: string | null; bad: number; needsReply: number;
  staysCheckedOut: number; staysReviewed: number; staysWithoutReview: number;
  hidden: number; categories: CategoryAverages; flagged: string[]; topComplaint: { code: string; label: string; count: number } | null;
}
interface GuestCounts { counts: { due: number; notWritten: number; needsApproval: number; failed: number; closingSoon: number } }

function ChannelCard({ label, score, outOf, reviews, hasStar, onClick }: { label: string; score: string; outOf: 5 | 10; reviews: number; hasStar?: boolean; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className={cx(CHANNEL_CARD, ROW_FOCUS)}>
      <Eyebrow className="pr-5">{label}</Eyebrow>
      <span className="text-heading font-semibold tabular-nums inline-flex items-center gap-1">{hasStar && <StarMark />} {score} <span className="text-meta font-normal text-muted-ink">/ {outOf}</span></span>
      <span className="text-meta text-muted-ink">{plural(reviews, 'review')}</span>
      <span aria-hidden className="absolute right-3 top-3 inline-flex text-muted-ink"><Icon name="ChevronRight" size="sm" /></span>
    </button>
  );
}

/** Overview tab, laid out like Airbnb's host Reviews page: the overall rating big with its star and how many reviews,
 *  the six categories each with an icon and a thin bar, and the 5-to-1 spread; each channel on its own scale beside
 *  it. Then the work waiting (replies, guests to review, bad and hidden reviews), and the same by building or unit
 *  with every category's average and the categories under the flag line. */
export function ReviewsOverview() {
  const url = useUrlState();
  const by = url.get('by') === 'building' ? 'building' : 'unit';
  const sum = useApi<Summary>('/reviews?pageSize=1');
  const places = useApi<{ data: PlaceRow[] }>(`/reviews/units?by=${by}`);
  const health = useApi<{ categories: CategoryAverages; flagged: string[] }>('/reviews/health?months=all');
  const guests = useApi<GuestCounts>('/reviews/guest-reviews?view=due');
  const s = sum.data?.summary;
  const total = s?.total ?? 0;
  const replyableCount = total - (s?.imported ?? 0);
  const needsReplyCount = replyableCount - (s?.replied ?? 0);
  const replyRate = replyableCount ? `${Math.round(((s?.replied ?? 0) / replyableCount) * 100)}% replied` : null;
  const isReplyUntracked = total > 0 && replyableCount === 0;
  const badNotHandledCount = sum.data?.canMarkHandled ? s?.badNotHandled : undefined;
  const isCleanlinessFlagged = !!health.data?.flagged.includes('cleanliness');
  const open = (patch: Record<string, string | null>) => url.set({ by: null, ...patch });
  const air = sum.data?.byChannel.airbnb, bdc = sum.data?.byChannel.booking_com;
  // The headline counts every review, so every channel it counts is named and has a card.
  const others = otherReviewChannels(sum.data?.channels ?? []);
  const sources = reviewSourcesText(sum.data?.channels ?? []);
  const g = guests.data?.counts;

  const catCols: Column<PlaceRow>[] = AIRBNB_CATEGORIES.map(k => ({
    key: `cat_${k}`, label: categoryLabel(k), type: 'number' as const, align: 'right' as const, width: 96,
    title: `${categoryLabel(k)}, out of 5, ${sources} together${CATEGORY_FLAG_BELOW[k] ? `. Flagged under ${CATEGORY_FLAG_BELOW[k]}` : ''}`,
    value: (r: PlaceRow) => r.categories[k]?.average ?? null,
    render: (r: PlaceRow) => {
      const c = r.categories[k];
      if (!c) return <span className="text-muted-ink">-</span>;
      const flagged = categoryFlagged(k, c.average);
      return <span className={cx('tabular-nums', flagged && cx('font-semibold', TONE.critical.text))}>{c.average.toFixed(2)}</span>;
    },
  }));

  const columns: Column<PlaceRow>[] = [
    by === 'building'
      ? { key: 'place', label: 'Building', value: r => buildingName(r.propertyName) || 'No building', sub: r => plural(r.units, 'unit'), hideable: false, phone: 'title', width: 180 }
      : { key: 'place', label: 'Unit', value: r => `${r.propertyName ?? ''} ${r.unitNumber ?? ''}`.trim(), render: r => <span className="font-medium">{r.unitNumber}</span>, sub: r => buildingName(r.propertyName ?? ''), hideable: false, phone: 'title', width: 180 },
    { key: 'reviews', label: 'Reviews', type: 'number', value: r => r.reviews, align: 'right', width: 80 },
    { key: 'average', label: 'Average', type: 'number', value: r => r.average, align: 'right', width: 90, phone: 'right', title: `Out of 5, ${sources} together`,
      render: r => r.average == null ? <span className="text-muted-ink">No reviews</span> : <span className="inline-flex items-center gap-1.5 tabular-nums"><StarMark className="text-ink" />{fmtRating(r.average)}</span> },
    ...catCols,
    { key: 'flags', label: 'Flags', hidden: true, sortable: false, width: 140, phone: 'meta',
      value: r => r.flagged.map(categoryLabel).join(', '),
      render: r => r.flagged.length ? <span className={cx('text-meta font-medium', TONE.critical.text)}>{r.flagged.map(k => `${categoryLabel(k)} under ${CATEGORY_FLAG_BELOW[k]}`).join(', ')}</span> : <span className="text-muted-ink">-</span> },
    { key: 'complaint', label: 'Top complaint', width: 150, value: r => r.topComplaint?.label ?? '', render: r => r.topComplaint ? <span className="text-meta">{r.topComplaint.label} <span className="text-muted-ink">({r.topComplaint.count})</span></span> : <span className="text-muted-ink">-</span> },
    { key: 'last', label: 'Last review', type: 'date', value: r => r.lastReviewAt, render: r => r.lastReviewAt ? fmtDate(r.lastReviewAt) : '-', width: 110 },
    { key: 'bad', label: 'Bad reviews', type: 'number', value: r => r.bad, align: 'right', width: 90, title: `${BAD_REVIEW_MAX} stars or fewer`,
      render: r => r.bad ? <span className={cx('font-semibold tabular-nums', TONE.critical.text)}>{r.bad}</span> : <span className="tabular-nums text-muted-ink">0</span> },
    { key: 'needsReply', label: 'Needs reply', type: 'number', value: r => isReplyUntracked ? null : r.needsReply, align: 'right', width: 90,
      render: r => isReplyUntracked ? <span className="text-muted-ink">-</span> : r.needsReply ? <span className={cx('font-semibold tabular-nums', TONE.warning.text)}>{r.needsReply}</span> : <span className="tabular-nums text-muted-ink">0</span> },
    { key: 'hidden', label: 'Hidden', hidden: true, type: 'number', value: r => r.hidden, align: 'right', width: 80, title: 'Airbnb reviews hidden until you review the guest' },
    { key: 'rate', label: 'Review rate', hidden: true, type: 'number', value: r => r.staysCheckedOut ? Math.round((r.staysReviewed / r.staysCheckedOut) * 100) : null, align: 'right', width: 100,
      title: 'Finished reservations that left a review',
      render: r => r.staysCheckedOut ? <span className="tabular-nums">{Math.round((r.staysReviewed / r.staysCheckedOut) * 100)}%</span> : <span className="text-muted-ink">-</span>,
      sub: r => r.staysCheckedOut ? `${r.staysReviewed} of ${r.staysCheckedOut}` : '' },
    { key: 'without', label: 'No review yet', hidden: true, type: 'number', value: r => r.staysWithoutReview, align: 'right', width: 100, title: 'Finished reservations with no review' },
  ];

  return (
    <>
      {(sum.error || places.error) && <StaleBanner message={`Showing the last figures we have. ${sum.error ?? places.error}`} onRetry={() => { sum.reload(); places.reload(); health.reload(); }} />}

      <ReviewSurface>
        <div className={cx(CARD_INSET, 'flex flex-col gap-6')}>
          <div className="flex items-end justify-between gap-4 flex-wrap">
            <div className="flex flex-col gap-1">
              <span className="flex items-center gap-2 text-headline leading-none font-semibold tabular-nums">
                <span aria-hidden className="text-title inline-flex"><StarMark /></span>{sum.data?.average != null ? fmtRating(sum.data.average) : '-'}
              </span>
              <span className="text-copy text-muted-ink">{!sum.data ? 'Loading…' : total ? [plural(total, 'review'), replyRate].filter(Boolean).join(' · ') : 'No reviews yet'}</span>
              <span className="text-meta text-muted-ink">Out of 5, {sources} together</span>
            </div>
            <div className="grid grid-cols-2 sm:flex sm:flex-wrap gap-3 w-full sm:w-auto">
              <ChannelCard label="Airbnb" hasStar score={air?.average != null ? air.average.toFixed(2) : '-'} outOf={5} reviews={air?.reviews ?? 0}
                onClick={() => open({ tab: 'all', channel: 'airbnb' })} />
              <ChannelCard label="Booking.com" score={bdc?.average != null ? bdc.average.toFixed(1) : '-'} outOf={10} reviews={bdc?.reviews ?? 0}
                onClick={() => open({ tab: 'all', channel: 'booking_com' })} />
              {/* Any other channel the headline counts (Agoda, Direct), out of 5 as its reviews show it. */}
              {others.map(c => (
                <ChannelCard key={c.channel} label={channelName(c.channel)} hasStar score={c.average != null ? c.average.toFixed(2) : '-'} outOf={5} reviews={c.reviews}
                  onClick={() => open({ tab: 'all', channel: c.channel })} />
              ))}
            </div>
          </div>
          <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)] gap-6">
            <div className="flex flex-col gap-2">
              <h3 className="m-0 text-copy font-semibold">Overall rating</h3>
              <Distribution stars={sum.data?.stars ?? {}} total={total} onPick={n => open({ tab: 'all', rating: String(n) })} />
            </div>
            <div className="flex flex-col gap-1">
              <h3 className="m-0 text-copy font-semibold">By category</h3>
              <CategoryGrid keys={AIRBNB_CATEGORIES} scores={health.data?.categories ?? {}} max={5} flag />
            </div>
          </div>
        </div>
      </ReviewSurface>

      <div className={cx(TILE_GRID, 'md:grid-cols-3 xl:grid-cols-5')}>
        <ReviewTile label="Needs reply" value={!sum.data ? '-' : isReplyUntracked ? 'Not tracked' : count(needsReplyCount)} tone={!isReplyUntracked && needsReplyCount ? 'warning' : undefined}
          hint={isReplyUntracked ? 'From the Airbnb file' : s?.notPosted ? `${s.notPosted} saved but not posted` : replyRate ?? undefined}
          onClick={isReplyUntracked ? undefined : () => open({ tab: 'all', reply: 'needs_reply' })} />
        <ReviewTile label="Guests to review" value={g ? count(g.due) : '-'} tone={g?.closingSoon ? 'warning' : g?.due ? 'info' : undefined}
          hint={g ? (g.closingSoon ? `${g.closingSoon} close within 2 days` : g.needsApproval ? `${g.needsApproval} need approval` : 'Airbnb, 14 days after checkout') : undefined} onClick={() => open({ tab: 'guests' })} />
        <ReviewTile label="Hidden" value={sum.data ? count(s?.hidden ?? 0) : '-'} tone={s?.hidden ? 'info' : undefined} hint="Until you review the guest" onClick={() => open({ tab: 'all', hidden: '1' })} />
        <ReviewTile label="Bad reviews" value={sum.data ? count(s?.bad ?? 0) : '-'} tone={(badNotHandledCount ?? s?.bad) ? 'critical' : undefined}
          hint={badNotHandledCount == null ? `${BAD_REVIEW_MAX} stars or fewer` : badNotHandledCount ? `${badNotHandledCount} not handled` : 'All handled'} onClick={() => open({ tab: 'bad' })} />
        <ReviewTile label="Cleanliness" value={health.data?.categories.cleanliness?.average.toFixed(2) ?? '-'} tone={isCleanlinessFlagged ? 'critical' : undefined}
          hint={`${isCleanlinessFlagged ? 'Under' : 'Flag under'} ${CATEGORY_FLAG_BELOW.cleanliness}`} onClick={() => open({ tab: 'health' })} />
      </div>

      {sum.data && total === 0 && (
        <EmptyState icon="Star" title="No reviews yet"
          body={sum.data.channexConnected
            ? 'Reviews arrive from Airbnb and Booking.com through Channex. If none come in after guests check out, check that the Messages & Reviews app is installed in Channex.'
            : 'Reviews arrive from Airbnb and Booking.com through Channex, which is not connected on this system.'} />
      )}

      <div className="flex items-center justify-between gap-3 flex-wrap">
        <h2 className="m-0 text-heading font-semibold">{by === 'building' ? 'By building' : 'By unit'}</h2>
        <Segmented label="Group reviews" value={by} onChange={k => url.set({ by: k === 'unit' ? null : k })}
          options={[{ key: 'building', label: 'By building' }, { key: 'unit', label: 'By unit' }]} />
      </div>
      <DataTable<PlaceRow> id={`reviews.${by}.v2`} urlPrefix="o" columns={columns} rows={places.data?.data ?? null} rowKey={r => r.id}
        loading={places.loading} error={places.error} onRetry={places.reload} defaultSort="cat_cleanliness:asc" pageSize={0} noViews
        noun={by === 'building' ? ['building', 'buildings'] : ['unit', 'units']} exportName={`reviews-by-${by}`}
        onRowClick={r => open(by === 'building' ? { tab: 'health', propertyId: r.propertyId, unitId: null } : { tab: 'health', unitId: r.unitId, propertyId: null })}
        empty={{ title: 'No reviews or finished reservations yet', icon: 'Star' }} />
    </>
  );
}
