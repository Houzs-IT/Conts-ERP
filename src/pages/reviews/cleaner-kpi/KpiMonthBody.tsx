import { Segmented, StatRow, StatTile } from '../../../components/Metric';
import { count, rm } from '../../../lib/format';
import { averageText, DETAIL_MAX_RATING, type KpiReview, type OfficeKpiPayload } from '../../../lib/cleanerKpi';
import { useUrlState } from '../../finance/listKit';
import { KpiCleanerTable } from './KpiCleanerTable';
import { KpiPersonDetail } from './KpiPersonDetail';
import { KpiReviewList, lowReviews, type ReviewActions } from './KpiReviewList';

type ReviewFilter = 'low' | 'all' | 'leftOut';

export const needsCleaner = (review: KpiReview): boolean => review.cleaners.length === 0 && review.leftOutReason === null;

function KpiTiles({ payload, canSeeMoney }: { payload: OfficeKpiPayload; canSeeMoney: boolean }) {
  const counted = payload.reviews.filter(review => review.cleaners.length > 0 && review.leftOutReason === null);
  const average = counted.length ? counted.reduce((total, review) => total + review.cleanliness, 0) / counted.length : null;
  const totalPayoutSen = payload.cleaners.reduce((total, cleaner) => total + (cleaner.money?.payoutSen ?? 0), 0);
  return (
    <StatRow cols={canSeeMoney ? 4 : 3}>
      {canSeeMoney && <StatTile label="Total KPI" value={rm(totalPayoutSen)} />}
      <StatTile label="Average" value={averageText(average)} hint="Cleanliness, out of 5" />
      <StatTile label="Reviews" value={count(counted.length)} hint="Counted for a cleaner" />
      <StatTile label="Need a cleaner" value={count(payload.reviews.filter(needsCleaner).length)} />
    </StatRow>
  );
}

function filtered(reviews: KpiReview[], filter: ReviewFilter): KpiReview[] {
  if (filter === 'leftOut') return reviews.filter(review => review.leftOutReason !== null);
  return filter === 'all' ? reviews : lowReviews(reviews);
}

export function KpiMonthBody({ payload, actions }: { payload: OfficeKpiPayload; actions: ReviewActions }) {
  const url = useUrlState();
  const pickedId = url.get('kpiCleaner');
  const requestedFilter = url.get('kpiShow');
  const filter: ReviewFilter = requestedFilter === 'all' || requestedFilter === 'leftOut' ? requestedFilter : 'low';
  const picked = payload.cleaners.find(cleaner => cleaner.cleanerId === pickedId);
  const linked = picked
    ? payload.reviews.filter(review => review.cleaners.some(cleaner => cleaner.id === picked.cleanerId))
    : payload.reviews.filter(review => !needsCleaner(review));
  const unmatched = payload.reviews.filter(needsCleaner);
  const canSeeMoney = actions.canSeeMoney;
  return (
    <>
      <KpiTiles payload={payload} canSeeMoney={canSeeMoney} />
      <KpiCleanerTable rows={payload.cleaners} canSeeMoney={canSeeMoney} pickedId={pickedId} onPick={cleanerId => url.set({ kpiCleaner: cleanerId })} />
      {picked && <KpiPersonDetail cleaner={picked} />}
      <KpiReviewList key={`${payload.month}/${pickedId}/${filter}`} title={picked ? `Reviews for ${picked.name}` : 'Reviews'}
        note="Leave out a review that was not the cleaner's fault." reviews={filtered(linked, filter)} emptyText="No reviews to show here." actions={actions}
        controls={<Segmented<ReviewFilter> label="Show reviews" value={filter} onChange={next => url.set({ kpiShow: next === 'low' ? null : next })}
          options={[{ key: 'low', label: `${DETAIL_MAX_RATING} stars and below` }, { key: 'all', label: 'All' }, { key: 'leftOut', label: 'Left out' }]} />} />
      {unmatched.length > 0 && (
        <KpiReviewList key={payload.month} title={`Needs a cleaner (${unmatched.length})`} note="These count for nobody until the office picks a cleaner."
          reviews={unmatched} emptyText="" actions={actions} />
      )}
    </>
  );
}
