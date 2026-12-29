import { DataTable, type Column } from '../../../components/DataTable';
import { SectionCard } from '../../../components/Card';
import { MoneyLines, type MoneyLine } from '../../../components/MoneyLines';
import {
  averageText, BONUS_ABOVE_AVERAGE, PAYABLE_FROM_AVERAGE, STAR_RATINGS,
  type CleanerKpiFigures, type CleanerKpiMoney, type CleanerKpiRow, type CleanerUnitKpi,
} from '../../../lib/cleanerKpi';

const UNIT_COLUMNS: Column<CleanerUnitKpi>[] = [
  { key: 'unit', label: 'Unit', value: row => row.unitNumber, sub: row => row.buildingName, phone: 'title', width: 150 },
  { key: 'reviews', label: 'Reviews', type: 'number', align: 'right', width: 80, filter: false, value: row => row.reviews, phone: 'right' },
  ...STAR_RATINGS.map((rating): Column<CleanerUnitKpi> => ({
    key: `star${rating}`, label: `${rating} star`, type: 'number', align: 'right', width: 64, filter: false, value: row => row.stars[rating],
  })),
  { key: 'average', label: 'Average', type: 'number', align: 'right', width: 80, filter: false, value: row => row.average, render: row => averageText(row.average) },
];

function totalLabel(figures: CleanerKpiFigures): string {
  if (figures.isEligible) return 'KPI';
  return figures.reviews ? `KPI, average below ${PAYABLE_FROM_AVERAGE.toFixed(2)}` : 'KPI, no reviews';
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

export function KpiPersonDetail({ cleaner }: { cleaner: CleanerKpiRow }) {
  return (
    <div className="flex flex-col gap-4 min-w-0">
      <SectionCard title={`${cleaner.name} by unit`}>
        <DataTable<CleanerUnitKpi> id="reviews.cleaner-kpi.units" urlPrefix="u" columns={UNIT_COLUMNS} rows={cleaner.units}
          rowKey={row => `${row.buildingName}/${row.unitNumber}`} pageSize={0} noViews maxHeight="none" noToolbar bare noun={['unit', 'units']} />
      </SectionCard>
      {cleaner.money && (
        <SectionCard title="Reward and deduction" note="Deductions come off the KPI only, never basic salary.">
          <MoneyLines lines={payLines(cleaner.figures, cleaner.money)} />
        </SectionCard>
      )}
    </div>
  );
}
