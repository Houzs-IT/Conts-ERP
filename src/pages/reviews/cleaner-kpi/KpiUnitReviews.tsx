import { useId, useState } from 'react';
import Icon from '../../../components/Icon';
import { Segmented } from '../../../components/Metric';
import { count, plural } from '../../../lib/format';
import { averageText, DETAIL_MAX_RATING, NO_UNIT_LABEL, type CleanerKpiRow, type CleanerUnitKpi, type KpiReview } from '../../../lib/cleanerKpi';
import { cx } from '../../../lib/design-tokens';
import { useUrlState } from '../../finance/listKit';
import { ROW_FOCUS, StarMark } from '../reviewUi';
import { ReviewItems, type ReviewActions } from './KpiReviewList';

type ReviewFilter = 'low' | 'all' | 'leftOut';

const isInUnit = (review: KpiReview, unit: CleanerUnitKpi): boolean =>
  review.buildingName === unit.buildingName && (review.unitNumber ?? NO_UNIT_LABEL) === unit.unitNumber;
const unitKey = (unit: CleanerUnitKpi): string => `${unit.buildingName}/${unit.unitNumber}`;

function UnitRow({ unit, reviews, filter, isOpen, onToggle, actions }: {
  unit: CleanerUnitKpi; reviews: KpiReview[]; filter: ReviewFilter; isOpen: boolean; onToggle: () => void; actions: ReviewActions;
}) {
  const panelId = useId();
  return (
    <li className="min-w-0 [border-top:1px_solid_var(--color-line-soft)]">
      <button type="button" data-live aria-expanded={isOpen} aria-controls={isOpen ? panelId : undefined} onClick={onToggle}
        className={cx('w-full min-h-11 flex items-center gap-2 py-1 px-2 border-none cursor-pointer font-sans text-copy text-ink text-left', ROW_FOCUS, isOpen ? 'bg-muted' : 'bg-transparent hover:bg-gold-tint')}>
        <Icon name={isOpen ? 'ChevronDown' : 'ChevronRight'} size="sm" />
        <span className="flex-1 min-w-0 [overflow-wrap:anywhere]">{unit.unitNumber}{unit.buildingName ? ` · ${unit.buildingName}` : ''}</span>
        <span className="flex-none text-meta text-muted-ink tabular-nums">{plural(unit.reviews, 'review')}</span>
        <span className="flex-none w-16 inline-flex items-center justify-end gap-1 tabular-nums">{averageText(unit.average)}<span aria-hidden className="inline-flex text-ink"><StarMark /></span></span>
      </button>
      {isOpen && (
        <div id={panelId} className="my-3 px-4 rounded-control border border-solid border-line-soft bg-card min-w-0">
          {reviews.length
            ? <ReviewItems reviews={reviews} actions={actions} />
            : <p className="m-0 py-3 text-copy text-muted-ink">{filter === 'low' ? `No reviews of ${DETAIL_MAX_RATING} stars or below` : 'No reviews'}</p>}
        </div>
      )}
    </li>
  );
}

function UnitList({ units, reviewsOf, filter, actions }: {
  units: CleanerUnitKpi[]; reviewsOf: (unit: CleanerUnitKpi) => KpiReview[]; filter: ReviewFilter; actions: ReviewActions;
}) {
  const [weakestUnit] = units.filter(unit => reviewsOf(unit).length > 0).sort((left, right) => left.average - right.average);
  const [openKey, setOpenKey] = useState<string | null>(weakestUnit ? unitKey(weakestUnit) : null);
  return (
    <ul className="list-none m-0 p-0 flex flex-col">
      {units.map(unit => (
        <UnitRow key={unitKey(unit)} unit={unit} reviews={reviewsOf(unit)} filter={filter} actions={actions}
          isOpen={openKey === unitKey(unit)} onToggle={() => setOpenKey(openKey === unitKey(unit) ? null : unitKey(unit))} />
      ))}
    </ul>
  );
}

export function KpiUnitReviews({ cleaner, reviews, actions }: { cleaner: CleanerKpiRow; reviews: KpiReview[]; actions: ReviewActions }) {
  const url = useUrlState();
  const requestedFilter = url.get('kpiShow');
  const filter: ReviewFilter = requestedFilter === 'all' || requestedFilter === 'leftOut' ? requestedFilter : 'low';
  const counted = reviews.filter(review => review.leftOutReason === null);
  const leftOut = reviews.filter(review => review.leftOutReason !== null);
  const shown = filter === 'low' ? counted.filter(review => review.cleanliness <= DETAIL_MAX_RATING) : counted;
  const withoutUnitRow = shown.filter(review => !cleaner.units.some(unit => isInUnit(review, unit)));
  return (
    <section className="flex flex-col gap-3 min-w-0 py-1">
      <h2 className="m-0 text-heading font-semibold">Units and reviews</h2>
      <div className="min-w-0">
        <Segmented<ReviewFilter> label="Show reviews" value={filter} onChange={next => url.set({ kpiShow: next === 'low' ? null : next })}
          options={[{ key: 'low', label: `${DETAIL_MAX_RATING} stars and below` }, { key: 'all', label: 'All' }, { key: 'leftOut', label: `Left out${leftOut.length ? ` (${count(leftOut.length)})` : ''}` }]} />
      </div>
      {filter === 'leftOut'
        ? leftOut.length ? <ReviewItems reviews={leftOut} actions={actions} /> : <p className="m-0 text-copy text-muted-ink">No reviews left out</p>
        : <UnitList key={filter} units={cleaner.units} filter={filter} actions={actions} reviewsOf={unit => shown.filter(review => isInUnit(review, unit))} />}
      {filter !== 'leftOut' && withoutUnitRow.length > 0 && <ReviewItems key={filter} reviews={withoutUnitRow} actions={actions} />}
    </section>
  );
}
