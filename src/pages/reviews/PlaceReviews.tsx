import { useState } from 'react';
import { LinkAction } from '../../components/Card';
import { StaleBanner, TableSkeleton } from '../../components/DataState';
import { EmptyState } from '../../components/States';
import { count, plural } from '../../lib/format';
import { useApi } from '../../lib/useApi';
import { useUrlState } from '../finance/listKit';
import type { Review } from './ReviewCard';
import { ReviewRow } from './ReviewRow';
import { ReviewSurface } from './reviewUi';

const LATEST_REVIEW_COUNT = 5;

export function PlaceReviews({ place, canReply }: { place: { unitId: string } | { propertyId: string }; canReply: boolean }) {
  const url = useUrlState();
  const [openReviewId, setOpenReviewId] = useState<string | null>(null);
  const query = new URLSearchParams({ ...place, pageSize: String(LATEST_REVIEW_COUNT) });
  const { data: latestReviews, error, reload } = useApi<{ data: Review[]; total: number }>(`/reviews?${query}`);
  const total = latestReviews?.total ?? 0;
  const hasMore = total > LATEST_REVIEW_COUNT;

  return (
    <>
      {error && <StaleBanner message={latestReviews ? `Showing the last reviews we have. ${error}` : error} onRetry={reload} />}
      {(latestReviews || !error) && (
        <ReviewSurface>
          <div className="pl-4 sm:pl-5 pr-2.5 sm:pr-3.5 py-4 flex items-center justify-between gap-3 [border-bottom:1px_solid_var(--color-line-soft)]">
            <h3 className="m-0 text-copy font-semibold">
              Reviews
              {total > 0 && <span className="font-normal text-muted-ink tabular-nums"> · {hasMore ? `latest ${LATEST_REVIEW_COUNT} of ${count(total)}` : plural(total, 'review')}</span>}
            </h3>
            {hasMore && <LinkAction onClick={() => url.set({ tab: 'all', months: null })}>See all {count(total)}</LinkAction>}
          </div>
          {!latestReviews ? <TableSkeleton rows={LATEST_REVIEW_COUNT} cols={3} /> : total === 0 ? <EmptyState bare icon="Star" title="No reviews yet" /> : (
            <ul className="@container list-none m-0 p-0">
              {latestReviews.data.map(review => (
                <ReviewRow key={review.id} review={review} canReply={canReply} isOpen={openReviewId === review.id}
                  onToggle={() => setOpenReviewId(openReviewId === review.id ? null : review.id)} onChanged={reload} />
              ))}
            </ul>
          )}
        </ReviewSurface>
      )}
    </>
  );
}
