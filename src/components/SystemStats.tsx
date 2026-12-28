import { StatTile } from './Metric';

export interface SystemStat { label: string; value: string | undefined; hint?: string; warn?: boolean }

export function SystemStats({ stats, loading }: { stats: SystemStat[]; loading?: boolean }) {
  return (
    <div className={stats.length === 3 ? 'ds-tiles grid grid-cols-2 lg:grid-cols-3 gap-3 sm:gap-4' : 'ds-tiles grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4'}>
      {stats.map((s, i) => (
        <StatTile key={s.label} label={s.label} value={s.value} hint={s.hint} loading={loading}
          hero={i === 0} tone={s.warn ? 'warning' : undefined} className={stats.length === 3 && i === 0 ? 'col-span-2 lg:col-span-1' : undefined} />
      ))}
    </div>
  );
}
