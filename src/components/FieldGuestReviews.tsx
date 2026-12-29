import { useSearchParams } from 'react-router-dom';
import { Select } from './Select';
import { StatusBadge } from './StatusBadge';
import { StaleBanner } from './DataState';
import { useApi } from '../lib/useApi';
import { rm } from '../lib/format';
import { usePortalText, usePortalDates } from '../lib/portalI18n';
import { DETAIL_MAX_RATING, STAR_RATINGS, averageText, type CleanerKpi, type FieldKpiPayload, type FieldKpiReview } from '../lib/cleanerKpi';

const HIDDEN_FAILURES: readonly string[] = ['Guest reviews are for cleaners.', 'Cleaner KPI is not set up on this system yet.'];
const CARD_CLASS = 'bg-card rounded-card border border-solid border-line px-4';

const signedRm = (amountSen: number): string => (amountSen < 0 ? `- ${rm(-amountSen)}` : `${amountSen > 0 ? '+ ' : ''}${rm(amountSen)}`);

export default function FieldGuestReviews() {
  const [params, setParams] = useSearchParams();
  const askedMonth = params.get('kpiMonth');
  const { data: payload, error, reload } = useApi<FieldKpiPayload>(`/field/reviews${askedMonth && /^\d{4}-\d{2}$/.test(askedMonth) ? `?month=${askedMonth}` : ''}`);
  const text = usePortalText();
  const { month: monthName } = usePortalDates();
  const showMonth = (month: string): void => setParams(current => { const next = new URLSearchParams(current); next.set('kpiMonth', month); return next; }, { replace: true });

  if (error && HIDDEN_FAILURES.includes(error)) return null;
  if (!payload) return error ? <StaleBanner message={error} onRetry={reload} /> : null;
  const { kpi } = payload;

  return (
    <section className="flex flex-col gap-4 min-w-0">
      <div className="flex items-end justify-between gap-3 flex-wrap">
        <div className="flex flex-col gap-0.5">
          <h2 className="m-0 text-title font-semibold">{text.guestReviews.title}</h2>
          <div className="text-copy text-muted-ink">{monthName(payload.month)}</div>
        </div>
        {payload.months.length > 1 && (
          <Select size="lg" label={`${text.guestReviews.title}: ${text.pay.month}`} value={payload.month} onChange={showMonth} options={payload.months.map(month => ({ value: month, label: monthName(month) }))} />
        )}
      </div>
      {error && <StaleBanner message={error} onRetry={reload} />}

      <div className={`${CARD_CLASS} py-4 flex flex-col gap-1`}>
        <span className="flex items-center justify-between gap-2 flex-wrap">
          <span className="text-meta text-muted-ink">{text.guestReviews.myKpi}</span>
          <StatusBadge tone={payload.isApproved ? 'success' : 'warning'} label={payload.isApproved ? text.guestReviews.approved : text.pay.estimate} size="sm" />
        </span>
        <span className="text-[28px] leading-tight font-bold tabular-nums">{rm(kpi.payoutSen)}</span>
        <span className="text-meta text-muted-ink">{kpi.reviews ? text.guestReviews.reviewsAverage(kpi.reviews, averageText(kpi.average)) : text.guestReviews.noReviews}</span>
        {!payload.isApproved && <span className="text-meta text-muted-ink">{text.guestReviews.estimateNote}</span>}
        <span className="text-meta text-muted-ink">{text.guestReviews.separate}</span>
      </div>

      {kpi.reviews > 0 && (
        <>
          <KpiBreakdown kpi={kpi} />
          <LowReviews reviews={payload.lowReviews} />
        </>
      )}
    </section>
  );
}

function KpiBreakdown({ kpi }: { kpi: CleanerKpi }) {
  const text = usePortalText();
  const earnedSen = STAR_RATINGS.reduce((total, rating) => total + kpi.rewardSen[rating], kpi.bonusSen);
  const isFlooredToZero = !kpi.isEligible || earnedSen < 0;
  const line = (label: string, amountSen: number, isTotal = false) => (
    <span key={label} className={`flex justify-between gap-3 py-1.5 text-copy ${isTotal ? 'font-semibold' : ''}`}>
      <span className={`min-w-0 break-words ${isTotal ? '' : 'text-muted-ink'}`}>{label}</span>
      <span className="tabular-nums whitespace-nowrap">{isTotal ? rm(amountSen) : signedRm(amountSen)}</span>
    </span>
  );

  return (
    <div className={`${CARD_CLASS} py-3 flex flex-col`}>
      <h3 className="m-0 pb-1 text-meta font-semibold text-muted-ink">{text.guestReviews.howItAddsUp}</h3>
      {STAR_RATINGS.map(rating => line(text.guestReviews.starLine(rating, kpi.stars[rating]), kpi.rewardSen[rating]))}
      {line(text.guestReviews.bonus, kpi.bonusSen)}
      {isFlooredToZero && line(kpi.isEligible ? text.guestReviews.belowZero : text.guestReviews.belowAverage, kpi.payoutSen - earnedSen)}
      {line(text.guestReviews.myKpi, kpi.payoutSen, true)}
    </div>
  );
}

function LowReviews({ reviews }: { reviews: FieldKpiReview[] }) {
  const text = usePortalText();
  const { day } = usePortalDates();

  return (
    <div className={`${CARD_CLASS} py-3 flex flex-col gap-1`}>
      <h3 className="m-0 text-meta font-semibold text-muted-ink">{text.guestReviews.whatGuestsSaid}</h3>
      {!reviews.length && <span className="text-copy text-muted-ink">{text.guestReviews.noLowReviews}</span>}
      {reviews.map(review => (
        <article key={review.id} className="flex flex-col gap-1.5 py-3 min-w-0 border-0 border-t border-solid border-line-soft break-words [overflow-wrap:anywhere]">
          <span className="flex items-center justify-between gap-2 flex-wrap">
            <span className="text-copy font-semibold">{[review.unitNumber && text.guestReviews.unit(review.unitNumber), review.buildingName].filter(Boolean).join(' · ')}</span>
            <StatusBadge tone={review.cleanliness < DETAIL_MAX_RATING ? 'danger' : 'warning'} label={text.guestReviews.cleanliness(review.cleanliness)} size="sm" />
          </span>
          {review.comment && <p className="m-0 text-copy">{review.comment}</p>}
          {!review.comment && !review.cleanlinessComment && <p className="m-0 text-copy text-muted-ink">{text.guestReviews.noWrittenReview}</p>}
          {review.cleanlinessComment && <p className="m-0 text-copy text-muted-ink">{review.cleanlinessComment}</p>}
          <span className="text-meta text-muted-ink">{[day(review.publishedOn), review.sharedBy > 1 && text.guestReviews.sharedBy(review.sharedBy)].filter(Boolean).join(' · ')}</span>
        </article>
      ))}
    </div>
  );
}
