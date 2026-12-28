import type { CSSProperties } from 'react';
import { date, dateRange, dateShort, dateTime, monthLabel, relative, time } from '../lib/format';

export function DateText({ iso, to, kind = 'date', fallback = '—', style, className }: {
  iso: string | null | undefined; to?: string | null;
  kind?: 'date' | 'short' | 'month' | 'time' | 'dateTime' | 'relative' | 'range';
  fallback?: string; style?: CSSProperties; className?: string;
}) {
  if (!iso) return <span className={className} style={style}>{fallback}</span>;
  const label = kind === 'range' && to ? dateRange(iso, to)
    : kind === 'short' ? dateShort(iso)
    : kind === 'month' ? monthLabel(iso)
    : kind === 'time' ? time(iso)
    : kind === 'dateTime' ? dateTime(iso)
    : kind === 'relative' ? relative(iso)
    : date(iso);
  return <time dateTime={iso} title={kind === 'relative' ? dateTime(iso) : undefined} className={className} style={{ whiteSpace: 'nowrap', ...style }}>{label}</time>;
}
