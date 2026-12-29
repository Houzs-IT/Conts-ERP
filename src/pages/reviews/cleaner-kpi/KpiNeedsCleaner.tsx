import { useId, useMemo, useState } from 'react';
import Icon from '../../../components/Icon';
import type { KpiReview } from '../../../lib/cleanerKpi';
import { cx } from '../../../lib/design-tokens';
import { buildingName, date, plural } from '../../../lib/format';
import { SearchBox, useUrlState } from '../../finance/listKit';
import { NO_WRITTEN_REVIEW, Stars } from '../reviewUi';
import { PrivateNote, ReviewButtons, unmatchedReason, type ReviewActions } from './KpiReviewList';

const NO_BUILDING_LABEL = 'No building found';
const ALL_BUILDINGS_CLOSED = 'none';

interface BuildingReviews { building: string; reviews: KpiReview[] }

const ROW_FOCUS = 'focus-visible:outline-2 focus-visible:outline-solid focus-visible:-outline-offset-2 focus-visible:outline-gold-ink';
const buildingOf = (review: KpiReview): string => (review.buildingName ? buildingName(review.buildingName) : NO_BUILDING_LABEL);
const unitOf = (review: KpiReview): string => review.unitNumber ?? 'No unit';

function groupByBuilding(reviews: KpiReview[]): BuildingReviews[] {
  const reviewsByBuilding = new Map<string, KpiReview[]>();
  for (const review of reviews) {
    const building = buildingOf(review);
    reviewsByBuilding.set(building, [...reviewsByBuilding.get(building) ?? [], review]);
  }
  return [...reviewsByBuilding]
    .map(([building, buildingReviews]) => ({ building, reviews: buildingReviews }))
    .sort((left, right) => Number(left.building === NO_BUILDING_LABEL) - Number(right.building === NO_BUILDING_LABEL)
      || left.building.localeCompare(right.building, 'en', { numeric: true, sensitivity: 'base' }));
}

function matchesSearch(review: KpiReview, searchText: string): boolean {
  const listing = review.buildingName ? '' : review.listingName;
  return `${buildingOf(review)} ${unitOf(review)} ${listing}`.toLowerCase().includes(searchText.toLowerCase());
}

function largestBuilding(groups: BuildingReviews[]): string {
  const [largest] = [...groups].sort((left, right) => right.reviews.length - left.reviews.length);
  return largest?.building ?? ALL_BUILDINGS_CLOSED;
}

function ReviewExtras({ review }: { review: KpiReview }) {
  return (
    <div className="grid gap-2 justify-items-start pb-3 pr-3 pl-[38px] @min-[47.5rem]:pr-5 @min-[47.5rem]:pl-[74px]">
      {review.comment && review.cleanlinessComment && <p className="m-0 text-meta text-muted-ink [overflow-wrap:anywhere]">Cleanliness comment: {review.cleanlinessComment}</p>}
      <PrivateNote note={review.privateNote} />
      {!review.buildingName && review.listingName && <span className="text-meta text-muted-ink [overflow-wrap:anywhere]">Airbnb listing: {review.listingName}</span>}
      {review.checkIn && review.checkOut && <span className="text-meta text-muted-ink">Stayed {date(review.checkIn)} to {date(review.checkOut)}</span>}
      <span className="text-meta text-muted-ink @min-[64rem]:hidden">Published {date(review.publishedOn)}</span>
    </div>
  );
}

function NeedsCleanerRow({ review, isOpen, onToggle, actions }: { review: KpiReview; isOpen: boolean; onToggle: () => void; actions: ReviewActions }) {
  const extrasId = useId();
  const words = review.comment || review.cleanlinessComment;
  return (
    <li className="min-w-0 [border-top:1px_solid_var(--color-line-soft)]">
      <div className={cx('flex flex-wrap @min-[35rem]:flex-nowrap pb-2.5 @min-[35rem]:pb-0 @min-[35rem]:pr-3 @min-[47.5rem]:pr-5 @min-[35rem]:gap-2 hover:bg-gold-tint', isOpen ? 'items-start' : 'items-center')}>
        <button type="button" data-live aria-expanded={isOpen} aria-controls={isOpen ? extrasId : undefined} onClick={onToggle}
          className={cx('basis-full @min-[35rem]:basis-0 grow min-w-0 min-h-11 grid grid-cols-[16px_auto_minmax(0,1fr)] gap-x-2.5 gap-y-0.5 py-2.5 pr-3 pl-3 @min-[35rem]:pr-0 border-none bg-transparent cursor-pointer font-sans text-copy text-ink text-left',
            '@min-[47.5rem]:grid-cols-[16px_80px_76px_minmax(0,1fr)_minmax(0,168px)] @min-[64rem]:grid-cols-[16px_96px_76px_minmax(0,1fr)_minmax(0,200px)_76px] @min-[47.5rem]:gap-x-3 @min-[47.5rem]:pr-2 @min-[47.5rem]:pl-[46px]',
            isOpen ? 'items-start' : 'items-center', ROW_FOCUS)}>
          <span className={cx('inline-flex', isOpen && 'mt-0.5')}><Icon name={isOpen ? 'ChevronDown' : 'ChevronRight'} size="sm" /></span>
          <b className="font-semibold min-w-0 [overflow-wrap:anywhere]">{unitOf(review)}</b>
          <span className={cx('relative inline-flex justify-self-start', isOpen && 'mt-0.5')}>
            <span aria-hidden className="inline-flex"><Stars n={review.cleanliness} /></span><span className="sr-only">Cleanliness {review.cleanliness} of 5</span>
          </span>
          <span className={cx('min-w-0 col-start-2 col-end-4 @min-[47.5rem]:col-auto', !words && 'text-meta text-muted-ink',
            isOpen ? 'max-w-[75ch] whitespace-pre-line [overflow-wrap:anywhere]' : 'truncate')}>{words || NO_WRITTEN_REVIEW}</span>
          <span className="min-w-0 col-start-2 col-end-4 @min-[47.5rem]:col-auto text-meta text-muted-ink">{unmatchedReason(review)}</span>
          <span className="hidden @min-[64rem]:block text-meta text-muted-ink text-right tabular-nums">{date(review.publishedOn)}</span>
        </button>
        {actions.canEdit && (
          <div className={cx('min-w-0 pl-[38px] pr-3 @min-[35rem]:p-0 @min-[35rem]:flex-none @min-[35rem]:max-w-[50%]', isOpen && '@min-[35rem]:pt-1.5')}><ReviewButtons review={review} actions={actions} /></div>
        )}
      </div>
      {isOpen && <div id={extrasId}><ReviewExtras review={review} /></div>}
    </li>
  );
}

function BuildingGroup({ group, isOpen, onToggle, actions }: { group: BuildingReviews; isOpen: boolean; onToggle: () => void; actions: ReviewActions }) {
  const panelId = useId();
  const [openReviewId, setOpenReviewId] = useState<string | null>(null);
  return (
    <li className="min-w-0 [border-top:1px_solid_var(--color-line-soft)]">
      <button type="button" data-live aria-expanded={isOpen} aria-controls={isOpen ? panelId : undefined} onClick={onToggle}
        className={cx('w-full min-h-11 flex items-center gap-2.5 px-3 @min-[47.5rem]:px-5 py-1.5 border-none cursor-pointer font-sans text-copy text-ink text-left', ROW_FOCUS, isOpen ? 'bg-muted' : 'bg-transparent hover:bg-gold-tint')}>
        <Icon name={isOpen ? 'ChevronDown' : 'ChevronRight'} size="sm" />
        <span className="flex-1 min-w-0 font-semibold [overflow-wrap:anywhere]">{group.building}</span>
        <span className="flex-none text-meta text-muted-ink tabular-nums">{plural(group.reviews.length, 'review')}</span>
      </button>
      {isOpen && (
        <ul id={panelId} className="list-none m-0 p-0">
          {group.reviews.map(review => (
            <NeedsCleanerRow key={review.id} review={review} actions={actions} isOpen={openReviewId === review.id}
              onToggle={() => setOpenReviewId(openReviewId === review.id ? null : review.id)} />
          ))}
        </ul>
      )}
    </li>
  );
}

export function KpiNeedsCleaner({ reviews, actions }: { reviews: KpiReview[]; actions: ReviewActions }) {
  const url = useUrlState();
  const [firstOpenBuilding] = useState(() => largestBuilding(groupByBuilding(reviews)));
  const searchText = url.get('kpiFind');
  const openBuilding = url.get('kpiBuilding', firstOpenBuilding);
  const groups = useMemo(() => groupByBuilding(reviews.filter(review => matchesSearch(review, searchText))), [reviews, searchText]);
  const isOnlyMatch = searchText !== '' && groups.length === 1;
  return (
    <section className="@container rounded-card border border-solid border-line bg-card [overflow:clip] min-w-0">
      <div className="flex flex-wrap items-center justify-between gap-3 p-3 @min-[47.5rem]:px-5">
        <h2 className="m-0 text-[15px] font-semibold">Needs a cleaner ({reviews.length})</h2>
        <SearchBox className="w-full @min-[35rem]:w-[260px] max-md:[&_input]:h-11" label="Search building or unit" placeholder="Search building or unit" value={searchText}
          onChange={value => url.set({ kpiFind: value || null, ...(openBuilding === ALL_BUILDINGS_CLOSED ? { kpiBuilding: null } : {}) }, { replace: true })} />
      </div>
      {groups.length === 0 && <p role="status" className="m-0 p-5 text-copy text-muted-ink [border-top:1px_solid_var(--color-line-soft)]">No building or unit matches.</p>}
      <ul className="list-none m-0 p-0">
        {groups.map(group => {
          const isOpen = openBuilding === group.building || (isOnlyMatch && openBuilding !== ALL_BUILDINGS_CLOSED);
          return (
            <BuildingGroup key={group.building} group={group} actions={actions} isOpen={isOpen}
              onToggle={() => url.set({ kpiBuilding: isOpen ? ALL_BUILDINGS_CLOSED : group.building })} />
          );
        })}
      </ul>
    </section>
  );
}
