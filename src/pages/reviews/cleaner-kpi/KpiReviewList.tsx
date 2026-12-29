import { useState } from 'react';
import { Button } from '../../../components/Button';
import { SectionCard } from '../../../components/Card';
import { StatusBadge } from '../../../components/StatusBadge';
import { date, plural } from '../../../lib/format';
import type { KpiReview, MatchProblem } from '../../../lib/cleanerKpi';
import { Clamp, NO_WRITTEN_REVIEW, Stars } from '../reviewUi';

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

export const unmatchedReason = (review: KpiReview): string => (review.problem ? PROBLEM_WORDS[review.problem] : 'No cleaner yet');

export function ReviewButtons({ review, actions }: { review: KpiReview; actions: ReviewActions }) {
  const isLocked = actions.lockedReason !== null;
  const lockedReason = actions.lockedReason ?? undefined;
  const isLeftOut = review.leftOutReason !== null;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button size="sm" className="max-md:!h-11" disabled={isLocked} disabledReason={lockedReason} onClick={() => actions.onAssign(review)}>
        {review.cleaners.length ? 'Change cleaner' : 'Pick cleaner'}
      </Button>
      <Button size="sm" variant="tertiary" className="max-md:!h-11" disabled={isLocked} disabledReason={lockedReason}
        loading={actions.busyKey === review.id}
        onClick={() => (isLeftOut ? actions.onPutBack(review) : actions.onLeaveOut(review))}>
        {isLeftOut ? 'Put back' : <span className={isLocked ? undefined : 'text-danger'}>Leave out</span>}
      </Button>
      {actions.failure?.key === review.id && <span role="alert" className="text-meta text-danger">{actions.failure.message}</span>}
    </div>
  );
}

export function PrivateNote({ note }: { note: string }) {
  if (!note) return null;
  return (
    <div className="rounded-control bg-muted px-3 py-2 min-w-0">
      <span className="text-meta font-semibold">Private note, office only</span>
      <p className="m-0 max-w-[75ch] text-copy whitespace-pre-line [overflow-wrap:anywhere]">{note}</p>
    </div>
  );
}

function ReviewWords({ review }: { review: KpiReview }) {
  return (
    <>
      {review.comment && <div className="max-w-[75ch] min-w-0"><Clamp text={review.comment} /></div>}
      {!review.comment && !review.cleanlinessComment && <p className="m-0 text-copy text-muted-ink">{NO_WRITTEN_REVIEW}</p>}
      {review.cleanlinessComment && <p className="m-0 text-meta text-muted-ink [overflow-wrap:anywhere]">Cleanliness comment: {review.cleanlinessComment}</p>}
      <PrivateNote note={review.privateNote} />
    </>
  );
}

function ReviewItem({ review, actions }: { review: KpiReview; actions: ReviewActions }) {
  const names = review.cleaners.map(cleaner => cleaner.name).join(', ');
  const sharedBy = review.cleaners.length;
  return (
    <li className="flex flex-col gap-2 py-3 min-w-0 [&+&]:[border-top:1px_solid_var(--color-line-soft)]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <b className="text-copy min-w-0 [overflow-wrap:anywhere]">
          {review.unitNumber ? `Unit ${review.unitNumber}` : 'No unit'}{review.buildingName ? ` · ${review.buildingName}` : ''}
        </b>
        <span className="inline-flex items-center gap-2 text-meta text-muted-ink">
          Cleanliness <span aria-hidden className="inline-flex"><Stars n={review.cleanliness} /></span> {review.cleanliness} of 5
        </span>
      </div>
      <span className="text-meta text-muted-ink [overflow-wrap:anywhere]">
        Published {date(review.publishedOn)} · {names || unmatchedReason(review)}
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

export function ReviewItems({ reviews, actions }: { reviews: KpiReview[]; actions: ReviewActions }) {
  const [isShowingAll, setIsShowingAll] = useState(false);
  const shown = isShowingAll ? reviews : reviews.slice(0, REVIEWS_SHOWN_FIRST);
  return (
    <>
      <ul className="list-none m-0 p-0 flex flex-col">{shown.map(review => <ReviewItem key={review.id} review={review} actions={actions} />)}</ul>
      {shown.length < reviews.length && (
        <div className="pb-3"><Button size="sm" className="max-md:!h-11" live onClick={() => setIsShowingAll(true)}>Show all {plural(reviews.length, 'review')}</Button></div>
      )}
    </>
  );
}

export function KpiReviewList({ title, reviews, actions }: { title: string; reviews: KpiReview[]; actions: ReviewActions }) {
  return <SectionCard title={title}><ReviewItems reviews={reviews} actions={actions} /></SectionCard>;
}
