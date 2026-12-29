import { useState, type ReactNode } from 'react';
import { Button } from '../../../components/Button';
import { SectionCard } from '../../../components/Card';
import { StatusBadge } from '../../../components/StatusBadge';
import { date, plural } from '../../../lib/format';
import { DETAIL_MAX_RATING, type KpiReview, type MatchProblem } from '../../../lib/cleanerKpi';
import { Clamp, Stars } from '../reviewUi';

const REVIEWS_SHOWN_FIRST = 10;

const PROBLEM_WORDS: Record<MatchProblem, string> = {
  no_booking: 'No reservation has this code',
  several_bookings: 'More than one reservation has this code',
  no_clean: 'No finished clean before check-in',
  no_cleaner: 'The clean has no cleaner on it',
};

export interface ReviewActions {
  canEdit: boolean;
  canSeeMoney: boolean;
  lockedReason: string | null;
  busyKey: string | null;
  failure: { key: string; message: string } | null;
  onAssign: (review: KpiReview) => void;
  onLeaveOut: (review: KpiReview) => void;
  onPutBack: (review: KpiReview) => void;
}

function ReviewButtons({ review, actions }: { review: KpiReview; actions: ReviewActions }) {
  const isLocked = actions.lockedReason !== null;
  const lockedReason = actions.lockedReason ?? undefined;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button size="sm" className="max-md:!h-11" disabled={isLocked} disabledReason={lockedReason} onClick={() => actions.onAssign(review)}>
        {review.cleaners.length ? 'Change cleaner' : 'Pick cleaner'}
      </Button>
      <Button size="sm" variant="tertiary" className="max-md:!h-11" disabled={isLocked} disabledReason={lockedReason}
        loading={actions.busyKey === review.id}
        onClick={() => (review.leftOutReason === null ? actions.onLeaveOut(review) : actions.onPutBack(review))}>
        {review.leftOutReason === null ? 'Leave out' : 'Put back'}
      </Button>
      {actions.failure?.key === review.id && <span role="alert" className="text-meta text-danger">{actions.failure.message}</span>}
    </div>
  );
}

function ReviewWords({ review }: { review: KpiReview }) {
  return (
    <>
      {review.comment && <Clamp text={review.comment} />}
      {review.cleanlinessComment && <p className="m-0 text-meta text-muted-ink [overflow-wrap:anywhere]">Cleanliness comment: {review.cleanlinessComment}</p>}
      {review.privateNote && (
        <div className="rounded-control bg-muted px-3 py-2 min-w-0">
          <span className="text-meta font-semibold">Private note, office only</span>
          <p className="m-0 text-copy whitespace-pre-line [overflow-wrap:anywhere]">{review.privateNote}</p>
        </div>
      )}
    </>
  );
}

function ReviewItem({ review, actions }: { review: KpiReview; actions: ReviewActions }) {
  const names = review.cleaners.map(cleaner => cleaner.name).join(', ');
  const sharedBy = review.cleaners.length;
  const unmatchedReason = review.problem ? PROBLEM_WORDS[review.problem] : 'No cleaner yet';
  return (
    <li className="flex flex-col gap-2 py-3 min-w-0 [border-top:1px_solid_var(--color-line-soft)]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <b className="text-copy min-w-0 [overflow-wrap:anywhere]">
          {review.unitNumber ? `Unit ${review.unitNumber}` : 'No unit'}{review.buildingName ? ` · ${review.buildingName}` : ''}
        </b>
        <span className="inline-flex items-center gap-2 text-meta text-muted-ink">
          Cleanliness <span aria-hidden className="inline-flex"><Stars n={review.cleanliness} /></span> {review.cleanliness} of 5
        </span>
      </div>
      <span className="text-meta text-muted-ink [overflow-wrap:anywhere]">
        Published {date(review.publishedOn)} · {names || unmatchedReason}
        {sharedBy > 1 && ` · ${actions.canSeeMoney ? 'RM split between' : 'Shared by'} ${sharedBy}`}
      </span>
      <ReviewWords review={review} />
      {review.leftOutReason !== null && (
        <span className="flex flex-wrap items-center gap-2 text-meta"><StatusBadge tone="neutral" label="Left out" /><span className="[overflow-wrap:anywhere]">{review.leftOutReason}</span></span>
      )}
      {actions.canEdit && <ReviewButtons review={review} actions={actions} />}
    </li>
  );
}

export function KpiReviewList({ title, note, controls, reviews, emptyText, actions }: {
  title: string;
  note?: string;
  controls?: ReactNode;
  reviews: KpiReview[];
  emptyText: string;
  actions: ReviewActions;
}) {
  const [isShowingAll, setIsShowingAll] = useState(false);
  const shown = isShowingAll ? reviews : reviews.slice(0, REVIEWS_SHOWN_FIRST);
  return (
    <SectionCard title={title} note={note}>
      {controls && <div className="min-w-0">{controls}</div>}
      {reviews.length === 0
        ? <p className="m-0 text-copy text-muted-ink">{emptyText}</p>
        : <ul className="list-none m-0 p-0 flex flex-col">{shown.map(review => <ReviewItem key={review.id} review={review} actions={actions} />)}</ul>}
      {shown.length < reviews.length && (
        <div><Button size="sm" className="max-md:!h-11" live onClick={() => setIsShowingAll(true)}>Show all {plural(reviews.length, 'review')}</Button></div>
      )}
    </SectionCard>
  );
}

export function lowReviews(reviews: KpiReview[]): KpiReview[] {
  return reviews.filter(review => review.cleanliness <= DETAIL_MAX_RATING);
}
