import { DataTable, type Column } from '../../../components/DataTable';
import { amount } from '../../../lib/format';
import { cx, TONE } from '../../../lib/design-tokens';
import { averageText, BONUS_ABOVE_AVERAGE, PAYABLE_FROM_AVERAGE, STAR_RATINGS, type CleanerKpiRow } from '../../../lib/cleanerKpi';

function payoutResult(row: CleanerKpiRow): { label: string; tone: 'success' | 'warning' | 'danger' } {
  if (!row.figures.isEligible) return { label: 'No payout', tone: 'danger' };
  return row.money?.bonusSen ? { label: 'Bonus', tone: 'success' } : { label: 'Net only', tone: 'warning' };
}

function kpiColumns(canSeeMoney: boolean): Column<CleanerKpiRow>[] {
  const payout: Column<CleanerKpiRow> = {
    key: 'payout', label: 'KPI (RM)', type: 'money', align: 'right', width: 100, phone: 'right',
    value: row => row.money?.payoutSen, render: row => <b className="tabular-nums">{row.money ? amount(row.money.payoutSen) : '-'}</b>,
  };
  const result: Column<CleanerKpiRow> = {
    key: 'result', label: 'Result', type: 'status', width: 120, phone: 'badge', status: payoutResult,
    title: `No payout: average below ${PAYABLE_FROM_AVERAGE.toFixed(2)}. Bonus: average above ${BONUS_ABOVE_AVERAGE.toFixed(2)}.`,
  };
  return [
    { key: 'name', label: 'Cleaner', value: row => row.name, hideable: false, phone: 'title', width: 150 },
    ...(canSeeMoney ? [payout] : []),
    { key: 'average', label: 'Average', type: 'number', align: 'right', width: 118, value: row => row.figures.average,
      render: row => <span className={cx('tabular-nums', row.figures.average !== null && row.figures.average < PAYABLE_FROM_AVERAGE && cx('font-semibold', TONE.critical.text))}>{averageText(row.figures.average)}</span> },
    { key: 'reviews', label: 'Reviews', type: 'number', align: 'right', width: 118, value: row => row.figures.reviews },
    ...STAR_RATINGS.map((rating): Column<CleanerKpiRow> => ({
      key: `star${rating}`, label: `${rating} star`, type: 'number', align: 'right', width: 66, filter: false, value: row => row.figures.stars[rating],
    })),
    ...(canSeeMoney ? [result] : []),
  ];
}

export function KpiCleanerTable({ rows, canSeeMoney, pickedId, onPick }: {
  rows: CleanerKpiRow[];
  canSeeMoney: boolean;
  pickedId: string;
  onPick: (cleanerId: string | null) => void;
}) {
  return (
    <DataTable<CleanerKpiRow> id="reviews.cleaner-kpi" urlPrefix="k" columns={kpiColumns(canSeeMoney)} rows={rows} rowKey={row => row.cleanerId}
      pageSize={0} noViews maxHeight="none" defaultSort={canSeeMoney ? 'payout:desc' : 'average:desc'} noun={['cleaner', 'cleaners']} exportName="cleaner-kpi"
      rowTone={row => (row.cleanerId === pickedId ? 'gold' : null)}
      onRowClick={row => onPick(row.cleanerId === pickedId ? null : row.cleanerId)}
      empty={{ title: 'No review is linked to a cleaner yet', icon: 'Sparkles' }} />
  );
}
