import { useRef } from 'react';
import { StatRow, StatTile } from '../../../components/Metric';
import { cx, TONE } from '../../../lib/design-tokens';
import { count, rm } from '../../../lib/format';
import { averageText, type KpiReview, type OfficeKpiPayload } from '../../../lib/cleanerKpi';
import { useUrlState } from '../../finance/listKit';
import { KpiCleanerTable } from './KpiCleanerTable';
import { KpiNeedsCleaner } from './KpiNeedsCleaner';
import { KpiPersonDetail } from './KpiPersonDetail';
import { KpiReviewList, type ReviewActions } from './KpiReviewList';

export const needsCleaner = (review: KpiReview): boolean => review.cleaners.length === 0 && review.leftOutReason === null;

function KpiTiles({ payload, canSeeMoney, onShowUnmatched }: { payload: OfficeKpiPayload; canSeeMoney: boolean; onShowUnmatched: () => void }) {
  const counted = payload.reviews.filter(review => review.cleaners.length > 0 && review.leftOutReason === null);
  const average = counted.length ? counted.reduce((total, review) => total + review.cleanliness, 0) / counted.length : null;
  const totalPayoutSen = payload.cleaners.reduce((total, cleaner) => total + (cleaner.money?.payoutSen ?? 0), 0);
  const unmatchedCount = payload.reviews.filter(needsCleaner).length;
  return (
    <StatRow cols={canSeeMoney ? 4 : 3}>
      {canSeeMoney && <StatTile label="Total KPI" value={rm(totalPayoutSen)} hint="Not added to payslips" />}
      <StatTile label="Average" value={averageText(average)} hint="Cleanliness, out of 5" />
      <StatTile label="Reviews" value={count(counted.length)} hint="Counted for a cleaner" />
      {unmatchedCount > 0
        ? <StatTile label="Need a cleaner" value={count(unmatchedCount)} hint="Not counted yet" hintTone="warning" className={cx(TONE.warning.bg, TONE.warning.border)} onClick={onShowUnmatched} />
        : <StatTile label="Need a cleaner" value={count(0)} />}
    </StatRow>
  );
}

export function KpiMonthBody({ payload, actions }: { payload: OfficeKpiPayload; actions: ReviewActions }) {
  const url = useUrlState();
  const unmatchedList = useRef<HTMLDivElement>(null);
  const unmatched = payload.reviews.filter(needsCleaner);
  const hasTableRow = (review: KpiReview): boolean => review.cleaners.some(({ id }) => payload.cleaners.some(row => row.cleanerId === id));
  const leftOutWithoutRow = payload.reviews.filter(review => review.leftOutReason !== null && !hasTableRow(review));
  return (
    <>
      <KpiTiles payload={payload} canSeeMoney={actions.canSeeMoney} onShowUnmatched={() => unmatchedList.current?.scrollIntoView({ block: 'start' })} />
      <KpiCleanerTable rows={payload.cleaners} canSeeMoney={actions.canSeeMoney} pickedId={url.get('kpiCleaner')} onPick={cleanerId => url.set({ kpiCleaner: cleanerId })}
        renderDetail={row => <KpiPersonDetail cleaner={row} actions={actions} reviews={payload.reviews.filter(review => review.cleaners.some(({ id }) => id === row.cleanerId))} />} />
      {unmatched.length > 0 && (
        <div ref={unmatchedList} className="min-w-0 scroll-mt-20"><KpiNeedsCleaner reviews={unmatched} actions={actions} /></div>
      )}
      {leftOutWithoutRow.length > 0 && <KpiReviewList title={`Left out (${leftOutWithoutRow.length})`} reviews={leftOutWithoutRow} actions={actions} />}
    </>
  );
}
