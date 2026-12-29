import { SectionCard } from '../../../components/Card';
import { MoneyLines, type MoneyLine } from '../../../components/MoneyLines';
import { cx } from '../../../lib/design-tokens';
import {
  BONUS_ABOVE_AVERAGE, PAYABLE_FROM_AVERAGE, STAR_RATINGS,
  type CleanerKpiFigures, type CleanerKpiMoney, type CleanerKpiRow, type KpiReview,
} from '../../../lib/cleanerKpi';
import type { ReviewActions } from './KpiReviewList';
import { KpiUnitReviews } from './KpiUnitReviews';

function totalLabel(figures: CleanerKpiFigures): string {
  if (figures.isEligible) return 'Total KPI';
  return figures.reviews ? `Total KPI, average below ${PAYABLE_FROM_AVERAGE.toFixed(2)}` : 'Total KPI, no reviews';
}

function payLines(figures: CleanerKpiFigures, money: CleanerKpiMoney): MoneyLine[] {
  return [
    ...STAR_RATINGS.map((rating): MoneyLine => ({
      label: `${rating} star x ${figures.stars[rating]}`, sen: money.rewardSen[rating], kind: money.rewardSen[rating] < 0 ? 'neg' : undefined,
    })),
    { label: `Bonus, average above ${BONUS_ABOVE_AVERAGE.toFixed(2)}`, sen: money.bonusSen },
    { label: totalLabel(figures), sen: money.payoutSen, kind: 'total' },
  ];
}

export function KpiPersonDetail({ cleaner, reviews, actions }: { cleaner: CleanerKpiRow; reviews: KpiReview[]; actions: ReviewActions }) {
  return (
    <div className="@container/kpi min-w-0 pt-3">
      <div className={cx('grid grid-cols-1 gap-3 items-start min-w-0', cleaner.money && '@3xl/kpi:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]')}>
        <KpiUnitReviews cleaner={cleaner} reviews={reviews} actions={actions} />
        {cleaner.money && (
          <SectionCard title="Reward and deduction" note="Never deducted from basic salary.">
            <MoneyLines lines={payLines(cleaner.figures, cleaner.money)} />
          </SectionCard>
        )}
      </div>
    </div>
  );
}
