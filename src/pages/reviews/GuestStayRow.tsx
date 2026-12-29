import { useId, useLayoutEffect, useRef } from 'react';
import { Button } from '../../components/Button';
import Icon from '../../components/Icon';
import { StatusBadge } from '../../components/StatusBadge';
import { cx, TONE } from '../../lib/design-tokens';
import { date as fmtDate, dateRange, dateTime, plural } from '../../lib/format';
import { BAD_GUEST_SEND_DAY, GUEST_CATEGORY_LABELS, GUEST_REVIEW_CATEGORIES, timeLeft } from '../../lib/reviewRules';
import type { GuestStay } from './GuestReviews';
import { unitLabel } from './ReviewCard';
import { Notice, ROW_DIVIDER, ROW_FOCUS, TextLink } from './reviewUi';

export const URGENT_TIME_LEFT_MS = 2 * 86_400_000;

type WrittenGuestReview = NonNullable<GuestStay['review']>;

const guestReviewState = ({ review, windowOpen, badGuest }: GuestStay): string => {
  if (!review) return windowOpen ? 'to_write' : 'closed';
  if (review.state === 'scheduled') return badGuest ? 'held' : review.lastError ? 'waiting' : 'scheduled';
  return review.state;
};

export function Countdown({ deadline, now, isInRow }: { deadline: string; now: number; isInRow?: boolean }) {
  const left = timeLeft(deadline, now);
  const isUrgent = !left.closed && left.ms < URGENT_TIME_LEFT_MS;
  return (
    <span className={cx('inline-flex items-center gap-1.5 font-semibold tabular-nums', isInRow ? 'text-meta' : 'text-copy', left.closed ? 'text-muted-ink' : isUrgent ? TONE.critical.text : 'text-ink')}>
      {!isInRow && <Icon name="Clock" size="sm" />}{left.text}
    </span>
  );
}

function MainAction({ stay, isBusy, onWrite, onAct }: {
  stay: GuestStay; isBusy: boolean; onWrite: () => void; onAct: (action: 'approve' | 'retry') => void;
}) {
  const { review } = stay;
  if (!stay.windowOpen) return null;
  if (!review) return <Button size="sm" variant="brand" aria-label="Write a review" onClick={onWrite}>Write<span className="max-md:hidden"> a review</span></Button>;
  if (review.state === 'needs_approval') return <Button size="sm" variant="brand" loading={isBusy} aria-label="Approve and send" onClick={() => onAct('approve')}>Approve<span className="max-md:hidden"> and send</span></Button>;
  if (review.state === 'failed' || (review.state === 'scheduled' && !stay.badGuest)) return <Button size="sm" variant="secondary" loading={isBusy} onClick={() => onAct('retry')}>Retry</Button>;
  return null;
}

function WrittenReview({ review }: { review: WrittenGuestReview }) {
  return (
    <div className="flex flex-col gap-1 pl-3 sm:pl-4 [border-left:2px_solid_var(--color-line)]">
      <span className="text-meta font-semibold">
        Your review{review.source === 'rule' ? ` · written by rule "${review.ruleName ?? 'removed rule'}"` : review.writtenBy ? ` · by ${review.writtenBy}` : ''}
        {review.sentAt ? <span className="font-normal text-muted-ink"> · sent {fmtDate(review.sentAt)}</span> : null}
      </span>
      <span className="text-meta text-muted-ink">
        {GUEST_REVIEW_CATEGORIES.map(category => `${GUEST_CATEGORY_LABELS[category]} ${review[category]}/5`).join(' · ')} · {review.recommend ? 'Would host again' : 'Would not host again'}
      </span>
      <p className="m-0 max-w-[75ch] text-copy whitespace-pre-line [overflow-wrap:anywhere]">{review.publicReview}</p>
      {review.privateNote && <span className="text-meta text-muted-ink [overflow-wrap:anywhere]"><Icon name="Lock" size="sm" /> Private note: {review.privateNote}</span>}
      {review.lastError && review.state !== 'sent' && <span className={cx('text-meta [overflow-wrap:anywhere]', review.state === 'failed' ? TONE.critical.text : 'text-muted-ink')}>{review.lastError}{review.attempts ? ` (${plural(review.attempts, 'try', 'tries')})` : ''}</span>}
    </div>
  );
}

interface GuestStayRowProps {
  stay: GuestStay; now: number; canWrite: boolean; isOpen: boolean; isBusy: boolean;
  onToggle: () => void; onWrite: () => void; onAct: (action: 'approve' | 'retry' | 'discard') => void; onFlag: () => void;
}

function OpenStay({ stay, canWrite, isBusy, onWrite, onAct, onFlag }: Omit<GuestStayRowProps, 'now' | 'isOpen' | 'onToggle'>) {
  const { review, theirReview } = stay;
  const isSent = review?.state === 'sent';
  return (
    <>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-meta text-muted-ink">
        <TextLink to={`/reservations/bookings?open=${encodeURIComponent(stay.reservationId)}`}>Reservation{stay.bookingRef ? ` ${stay.bookingRef}` : ''}</TextLink>
        {!isSent && stay.windowOpen && <span>Closes {dateTime(stay.deadline)}</span>}
        {theirReview
          ? <span className="inline-flex items-center gap-1.5"><Icon name={theirReview.hidden ? 'EyeOff' : 'Eye'} size="sm" />{theirReview.hidden ? 'Their review is in, hidden until you review them' : 'Their review is visible'}</span>
          : <span className="inline-flex items-center gap-1.5"><Icon name="Clock" size="sm" />Airbnb has not opened their review in Channex yet</span>}
        {stay.blacklisted && <span className={cx('inline-flex items-center gap-1.5', TONE.critical.text)}><Icon name="UserX" size="sm" />On the Blacklist: no rule reviews them</span>}
      </div>
      {stay.badGuest && (
        <Notice icon="UserX" tone="critical" title="Bad guest">
          {stay.badGuestNote ? `${stay.badGuestNote} · ` : ''}Their review is held to day {BAD_GUEST_SEND_DAY}: {dateTime(stay.badGuestSendAt)}.
        </Notice>
      )}
      {review && <WrittenReview review={review} />}
      {canWrite && !isSent && (stay.windowOpen || review) && (
        <div className="flex gap-2 flex-wrap">
          {stay.windowOpen && review && <Button size="sm" variant="secondary" onClick={onWrite}>Edit</Button>}
          {review && <Button size="sm" variant="ghost" onClick={() => onAct('discard')}>Drop review</Button>}
          {stay.windowOpen && <Button size="sm" variant="ghost" icon={<Icon name="UserX" size="sm" />} loading={isBusy && !review} onClick={onFlag}>{stay.badGuest ? 'Remove Bad guest' : 'Mark as Bad guest'}</Button>}
        </div>
      )}
    </>
  );
}

export function GuestStayRow(props: GuestStayRowProps) {
  const { stay, now, canWrite, isOpen, isBusy, onToggle, onWrite, onAct } = props;
  const panelId = useId();
  const toggleRef = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    if (isOpen) toggleRef.current?.scrollIntoView({ block: 'nearest' });
  }, [isOpen]);
  const state = guestReviewState(stay);
  return (
    <li className={cx('min-w-0', ROW_DIVIDER)}>
      <div className={cx('flex items-center gap-3 pr-4 sm:pr-5', isOpen ? 'bg-muted' : 'hover:bg-gold-tint')}>
        <button ref={toggleRef} type="button" data-live aria-expanded={isOpen} aria-controls={isOpen ? panelId : undefined} onClick={onToggle}
          className={cx('flex-1 min-w-0 min-h-16 box-border grid grid-cols-[16px_minmax(0,1fr)] content-center items-center gap-x-3 gap-y-0.5 pl-4 sm:pl-5 pr-0 py-3 bg-transparent border-none cursor-pointer font-sans text-copy text-ink text-left',
            '@min-[52rem]:min-h-11 @min-[52rem]:grid-cols-[16px_minmax(0,1fr)_164px_136px_120px] @min-[52rem]:py-2', ROW_FOCUS)}>
          <span className="inline-flex text-muted-ink col-start-1 row-start-1 row-span-3 @min-[52rem]:row-span-1">
            <Icon name={isOpen ? 'ChevronDown' : 'ChevronRight'} size="sm" />
          </span>
          <span className={cx('min-w-0 col-start-2 row-start-1', isOpen ? '[overflow-wrap:anywhere]' : 'truncate')}>
            <span className="font-semibold">{stay.guestName}</span>
            <span className="text-muted-ink"> · {unitLabel(stay)}</span>
          </span>
          <span className="min-w-0 col-start-2 row-start-2 text-meta text-muted-ink tabular-nums @min-[52rem]:col-start-3 @min-[52rem]:row-start-1">{dateRange(stay.checkIn, stay.checkOut)}</span>
          <span className="col-start-2 row-start-3 flex flex-wrap items-center gap-2 min-w-0 @min-[52rem]:contents">
            {state !== 'sent' && stay.windowOpen && (
              <span className="inline-flex @min-[52rem]:col-start-5 @min-[52rem]:row-start-1"><Countdown deadline={stay.deadline} now={now} isInRow /></span>
            )}
            {state !== 'to_write' && (
              <span className="inline-flex min-w-0 @min-[52rem]:col-start-4 @min-[52rem]:row-start-1"><StatusBadge entity="guest_review" value={state} size="sm" /></span>
            )}
          </span>
        </button>
        {canWrite && (
          <span className="inline-flex flex-none justify-end @min-[52rem]:w-36">
            <MainAction stay={stay} isBusy={isBusy} onWrite={onWrite} onAct={onAct} />
          </span>
        )}
      </div>
      {isOpen && (
        <div id={panelId} className="flex flex-col gap-3 pl-11 pr-4 sm:pl-12 sm:pr-5 py-3 bg-card [border-top:1px_solid_var(--color-line-soft)] @min-[52rem]:pb-4">
          <OpenStay {...props} />
        </div>
      )}
    </li>
  );
}
