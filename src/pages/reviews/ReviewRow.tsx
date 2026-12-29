import { useId, useLayoutEffect, useRef, useState } from 'react';
import ChannelMark, { channelLabel } from '../../components/ChannelMark';
import { SampleMark } from '../../components/DemoMode';
import Icon from '../../components/Icon';
import { StatusBadge } from '../../components/StatusBadge';
import { cx } from '../../lib/design-tokens';
import { date as fmtDate } from '../../lib/format';
import { isBadReview } from '../../lib/reviewRules';
import { statusOf } from '../../lib/status';
import { ReviewCard, replyState, unitLabel, type Review } from './ReviewCard';
import { NO_WRITTEN_REVIEW, NativeScore, ROW_DIVIDER, ROW_FOCUS, ROW_INSET, Stars } from './reviewUi';

interface RowBadgeOptions { isBadList?: boolean; isHandledShown: boolean }

function RowBadges({ review, isBadList, isHandledShown }: { review: Review } & RowBadgeOptions) {
  const state = replyState(review);
  return (
    <span className={cx('inline-flex items-center gap-1.5 @min-[44rem]:col-start-5 @min-[44rem]:row-start-1', isBadList ? 'flex-wrap min-w-0' : '@max-[44rem]:[&>*:not(:last-child)]:hidden')}>
      {!isBadList && isBadReview(review.rating) && <StatusBadge entity="review" value="bad" size="sm" />}
      {review.hidden && <StatusBadge tone="info" label="Hidden" title={statusOf('review', 'hidden').label} dot size="sm" />}
      {state && state !== 'replied' && <StatusBadge entity="review" value={state} size="sm" />}
      {isHandledShown && isBadReview(review.rating) && <StatusBadge entity="review" value={review.handled ? 'handled' : 'not_handled'} size="sm" />}
    </span>
  );
}

function RowSummary({ review, isOpen, ...badgeOptions }: { review: Review; isOpen: boolean } & RowBadgeOptions) {
  const unit = unitLabel(review);
  return (
    <>
      <span className="inline-flex text-muted-ink col-start-1 row-start-1 row-span-2 @min-[44rem]:row-span-1">
        <Icon name={isOpen ? 'ChevronDown' : 'ChevronRight'} size="sm" />
      </span>
      <span className={cx('min-w-0 col-start-2 row-start-1 @min-[44rem]:col-start-3', isOpen ? '[overflow-wrap:anywhere] @min-[44rem]:col-span-2' : 'truncate')}>
        <span className="font-semibold">{review.guestName}</span> <SampleMark kind={review.sample} />
        {unit && <span className="text-muted-ink"> · {unit}</span>}
      </span>
      <span className="flex items-center gap-2 min-w-0 col-start-2 row-start-2 @min-[44rem]:contents">
        <span className="inline-flex @min-[44rem]:col-start-2 @min-[44rem]:row-start-1">
          {review.native.max === 10 ? <NativeScore s={review.native} /> : <Stars n={review.native.value} />}
        </span>
        <RowBadges review={review} {...badgeOptions} />
      </span>
      {!isOpen && <span className="min-w-0 truncate text-muted-ink col-start-2 col-end-4 row-start-3 @min-[44rem]:col-start-4 @min-[44rem]:col-end-5 @min-[44rem]:row-start-1">{review.comment || NO_WRITTEN_REVIEW}</span>}
      <span className="inline-flex justify-self-end col-start-3 row-start-2 @min-[44rem]:col-start-6 @min-[44rem]:row-start-1">
        <ChannelMark ch={review.channel} size={18} />
        <span className="sr-only">{channelLabel(review.channel)}</span>
      </span>
      <span className="text-meta text-muted-ink tabular-nums text-right col-start-3 row-start-1 @min-[44rem]:col-start-7">{fmtDate(review.reviewedAt)}</span>
    </>
  );
}

export function ReviewRow({ review, canReply, isOpen, onToggle, onChanged, isBadList, onHandledChange }: {
  review: Review; canReply: boolean; isOpen: boolean; onToggle: () => void; onChanged: () => void;
  isBadList?: boolean; onHandledChange?: (handled: Review['handled']) => void;
}) {
  const panelId = useId();
  const buttonRef = useRef<HTMLButtonElement>(null);
  const [hasBeenOpened, setHasBeenOpened] = useState(isOpen);
  if (isOpen && !hasBeenOpened) setHasBeenOpened(true);
  useLayoutEffect(() => {
    if (isOpen) buttonRef.current?.scrollIntoView({ block: 'nearest' });
  }, [isOpen]);

  return (
    <li data-review-id={review.id} className={cx('min-w-0', ROW_DIVIDER)}>
      <button ref={buttonRef} type="button" data-live aria-expanded={isOpen} aria-controls={isOpen ? panelId : undefined} onClick={onToggle}
        className={cx('w-full box-border min-h-16 grid grid-cols-[16px_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-0.5 py-3 border-none cursor-pointer font-sans text-copy text-ink text-left', ROW_INSET,
          '@min-[44rem]:min-h-11 @min-[44rem]:grid-cols-[16px_74px_minmax(0,280px)_minmax(0,1fr)_auto_18px_76px] @min-[44rem]:py-2',
          ROW_FOCUS,
          isOpen ? 'bg-muted' : 'bg-transparent hover:bg-gold-tint')}>
        <RowSummary review={review} isOpen={isOpen} isBadList={isBadList} isHandledShown={onHandledChange !== undefined} />
      </button>
      {hasBeenOpened && (
        <div id={panelId} hidden={!isOpen} className="bg-card [border-top:1px_solid_var(--color-line-soft)]">
          <ReviewCard review={review} canReply={canReply} onChanged={onChanged} isUnderRow onHandledChange={onHandledChange} />
        </div>
      )}
    </li>
  );
}
