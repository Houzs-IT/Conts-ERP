import type { ReactNode } from 'react';
import { DataTable, type Column } from '../../../components/DataTable';
import Icon from '../../../components/Icon';
import { amount } from '../../../lib/format';
import { cx, TONE } from '../../../lib/design-tokens';
import { averageText, BONUS_ABOVE_AVERAGE, PAYABLE_FROM_AVERAGE, STAR_RATINGS, type CleanerKpiRow } from '../../../lib/cleanerKpi';
import { StarSplit, starSplitText } from './StarSplit';

function payoutResult(row: CleanerKpiRow): { label: string; tone: 'success' | 'warning' | 'danger' } {
  if (!row.figures.isEligible) return { label: 'No payout', tone: 'danger' };
  return row.money?.bonusSen ? { label: 'Bonus', tone: 'success' } : { label: 'No bonus', tone: 'warning' };
}

function kpiColumns(canSeeMoney: boolean, pickedId: string): Column<CleanerKpiRow>[] {
  const payout: Column<CleanerKpiRow> = {
    key: 'payout', label: 'KPI (RM)', type: 'money', align: 'right', width: 120, phone: 'right',
    value: row => row.money?.payoutSen, render: row => <b className="tabular-nums">{row.money ? amount(row.money.payoutSen) : '-'}</b>,
  };
  const result: Column<CleanerKpiRow> = {
    key: 'result', label: 'Result', type: 'status', width: 120, phone: 'badge', status: payoutResult,
    title: `No payout: average below ${PAYABLE_FROM_AVERAGE.toFixed(2)}. Bonus: average above ${BONUS_ABOVE_AVERAGE.toFixed(2)}.`,
  };
  return [
    { key: 'name', label: 'Cleaner', value: row => row.name, hideable: false, phone: 'title', width: 200,
      render: row => (
        <button type="button" data-live aria-expanded={row.cleanerId === pickedId} onKeyDown={event => event.stopPropagation()}
          className="max-w-full min-h-6 inline-flex items-center gap-2 p-0 bg-transparent border-none cursor-pointer font-sans text-copy font-medium text-ink text-left focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-gold-ink">
          <Icon name={row.cleanerId === pickedId ? 'ChevronDown' : 'ChevronRight'} size="sm" /><span className="min-w-0 truncate">{row.name}</span>
        </button>
      ) },
    ...(canSeeMoney ? [payout] : []),
    { key: 'average', label: 'Average', type: 'number', align: 'right', width: 118, value: row => row.figures.average,
      render: row => <span className={cx('tabular-nums', row.figures.average !== null && row.figures.average < PAYABLE_FROM_AVERAGE && cx('font-semibold', TONE.critical.text))}>{averageText(row.figures.average)}</span> },
    { key: 'reviews', label: 'Reviews', type: 'number', align: 'right', width: 118, value: row => row.figures.reviews },
    { key: 'split', label: 'Distribution', width: 200, sortable: false, filter: false, title: 'Green 5 star, amber 4 star, red 3 star and below',
      value: row => starSplitText(row.figures.stars), render: row => <StarSplit stars={row.figures.stars} /> },
    ...STAR_RATINGS.map((rating): Column<CleanerKpiRow> => ({
      key: `star${rating}`, label: `${rating} star`, type: 'number', align: 'right', width: 66, filter: false, hidden: true, value: row => row.figures.stars[rating],
    })),
    ...(canSeeMoney ? [result] : []),
  ];
}

export function KpiCleanerTable({ rows, canSeeMoney, pickedId, onPick, renderDetail }: {
  rows: CleanerKpiRow[];
  canSeeMoney: boolean;
  pickedId: string;
  onPick: (cleanerId: string | null) => void;
  renderDetail: (row: CleanerKpiRow) => ReactNode;
}) {
  return (
    <DataTable<CleanerKpiRow> id="reviews.cleaner-kpi" urlPrefix="k" columns={kpiColumns(canSeeMoney, pickedId)} rows={rows} rowKey={row => row.cleanerId}
      pageSize={0} noViews maxHeight="none" defaultSort={canSeeMoney ? 'payout:desc' : 'average:desc'} noun={['cleaner', 'cleaners']} exportName="cleaner-kpi"
      rowTone={row => (row.cleanerId === pickedId ? 'gold' : null)}
      renderBelow={row => (row.cleanerId === pickedId ? renderDetail(row) : null)}
      onRowClick={row => onPick(row.cleanerId === pickedId ? null : row.cleanerId)}
      empty={{ title: 'No review is linked to a cleaner yet', icon: 'Sparkles' }} />
  );
}
