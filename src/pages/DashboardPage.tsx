import { useEffect, useState, type ReactNode } from 'react';
import { mayWork } from '../lib/areaAccess';
import { Modal as SharedModal } from '../components/Modal';
import { TileSkeleton } from '../components/Loading';
import { BarTrend, Eyebrow, Figure, Segmented, StatTile, TotalsRow } from '../components/Metric';
import { Card, CardHeader, LinkAction } from '../components/Card';
import PageHeader from '../components/PageHeader';
import Icon from '../components/Icon';
import { StatusBadge } from '../components/StatusBadge';
import { Button } from '../components/Button';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { useToast } from '../components/Toast';
import { StaleBanner, TableSkeleton } from '../components/DataState';
import { DataTable, type Column } from '../components/DataTable';
import { useApi } from '../lib/useApi';
import { channelCard, failureBanner, FIRST_PAINT_WAIT_MS, firstPaintReady } from '../lib/dashboardPaint';
import { useCrew } from '../lib/useCrew';
import { useSession } from '../lib/session';
import { api, ApiFailure, notifyFailure } from '../lib/api';
import { deliveryToast, type Delivery } from '../lib/emailDelivery';
import { rm, rmCompact, time, percent, monthLabel, MONTHS, plural, count, humanize, weekdayDate, buildingName, personName, todayMyt } from '../lib/format';
import ChannelMark from '../components/ChannelMark';
import type { BookingChannel } from '../lib/types';
import { Select } from '../components/Select';
import { EmptyState } from '../components/States';
import { TONE, cx } from '../lib/design-tokens';
import type { Tone } from '../lib/types';
import { tone } from '../theme';
import { Link } from 'react-router-dom';
import { go } from '../lib/go';
import { useOnNewDay } from '../lib/useToday';

/* ------------------------------------------------------------------ KPIs -- */
/* Kept as the existing read-only KPI row — see the brief: keep KPI row + chart. */

interface Kpi { key: string; value: number | string; currency?: string; unit?: string; estimate?: boolean; units?: number }
interface KpiPayload { kpis: Kpi[]; period: string; generatedAt: string }

const KPI_LABEL: Record<string, string> = {
  accommodation_revenue: 'Reservation Income', income_per_unit: 'Avg per live unit', occupancy: 'Occupancy', adr: 'Avg nightly price',
  revpar: 'Earnings per night (all nights)', net_owner_payout: 'Net Payout to Owner',
};

const KPI_FALLBACK: KpiPayload = {
  period: '2026-09', generatedAt: '2026-09-16T06:06:00Z',
  kpis: [
    { key: 'occupancy', value: '86.2', unit: 'percent' },
    { key: 'accommodation_revenue', value: 12190000, currency: 'MYR' },
    { key: 'adr', value: 27600, currency: 'MYR' },
    { key: 'revpar', value: 23800, currency: 'MYR' },
    { key: 'net_owner_payout', value: 8890000, currency: 'MYR' },
  ],
};

/** The one figure shown as the dark statement tile. */
const HERO_KPI = 'accommodation_revenue';
/** Where each KPI tile goes when tapped (design: every card opens its module). */
const KPI_LINK: Record<string, string> = {
  occupancy: '/portfolio', adr: '/performance/pricing', revpar: '/portfolio', net_owner_payout: '/finance/statements',
};

/** Revenue statement tile (design "Redesign Desktop A" Dashboard, and the phone Dashboard): dark card, the month's
 *  earnings in gold, the change against the last complete month, and a 12-month line drawn from /dashboard/trend. */
function RevenueHero({ label, value, period, points, delta, className }: {
  label: string; value: string; period: string | undefined; points: TrendPoint[];
  delta: { value: number; direction: 'up' | 'down' | 'flat'; tone: Tone; period?: string; against?: string };
  className?: string;
}) {
  const vals = points.map(p => p.revenue);
  const max = Math.max(1, ...vals), min = Math.min(...vals, max);
  const W = 240, H = 56;
  const xy = vals.map((v, i) => [vals.length > 1 ? (i / (vals.length - 1)) * W : W, H - 4 - ((v - min) / Math.max(1, max - min)) * (H - 10)]);
  const line = xy.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
  const area = xy.length ? `${line} L${W},${H} L0,${H} Z` : '';
  const last = xy[xy.length - 1];
  return (
    <div className={cx('dash-hero relative overflow-hidden rounded-card p-4 sm:p-5 flex flex-col gap-2 text-white', className)}
      style={{ background: 'radial-gradient(120% 140% at 100% 0%, color-mix(in srgb, var(--color-gold) 22%, var(--color-black)) 0%, var(--color-charcoal) 46%, var(--color-black) 100%)' }}>
      <span aria-hidden className="absolute left-4 sm:left-5 top-0 h-[2px] w-8 bg-gold" />
      <Eyebrow className="text-gold">{label}</Eyebrow>
      <Figure value={value} className="leading-none font-semibold tracking-[-0.02em] text-gold text-headline" />
      <span className="text-meta text-on-dark">
        {delta.period && delta.against
          ? <><span className="font-semibold" style={{ color: tone[delta.tone === 'critical' || delta.tone === 'warning' ? delta.tone : 'success'].bg }}>{ARROW[delta.direction]} {delta.value.toFixed(1)}%</span> {shortMonth(delta.period)} vs {shortMonth(delta.against)}, the last two full months</>
          : period ? `${monthLabel(period)} to date` : null}
      </span>
      {xy.length > 1 && (
        <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden className="block w-full h-[56px] mt-1">
          <defs><linearGradient id="dash-hero-fill" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stopColor="var(--color-gold)" stopOpacity="0.32" /><stop offset="1" stopColor="var(--color-gold)" stopOpacity="0" /></linearGradient></defs>
          <path d={area} fill="url(#dash-hero-fill)" />
          <path d={line} fill="none" stroke="var(--color-gold)" strokeWidth="1.75" vectorEffect="non-scaling-stroke" strokeLinejoin="round" strokeLinecap="round" />
          {last && <circle cx={last[0]} cy={last[1]} r="3" fill="var(--color-gold)" />}
        </svg>
      )}
    </div>
  );
}

/** Occupancy as a ring under the figure: gold at 90% and up, amber under 70%. */
function OccupancyRing({ pct }: { pct: number }) {
  const r = 9, c = 2 * Math.PI * r, p = Math.max(0, Math.min(100, pct));
  const col = p >= 90 ? 'var(--color-gold)' : p < 70 ? 'var(--color-warning-line)' : 'var(--color-ink)';
  return (
    <span className="inline-flex items-center gap-2">
      <svg width="24" height="24" viewBox="0 0 24 24" aria-hidden>
        <circle cx="12" cy="12" r={r} fill="none" stroke="var(--color-line)" strokeWidth="3" />
        <circle cx="12" cy="12" r={r} fill="none" stroke={col} strokeWidth="3" strokeLinecap="round"
          strokeDasharray={`${(p / 100) * c} ${c}`} transform="rotate(-90 12 12)" />
      </svg>
      <span className="text-meta text-muted-ink">of available nights</span>
    </span>
  );
}

function kpiValue(k: Kpi) {
  if (k.unit === 'percent') return `${k.value}%`;
  if (k.currency) return rm(Number(k.value));
  return String(k.value);
}

/* ----------------------------------------------------------------- Trend -- */
/* The revenue chart, now range-aware. 3M / 12M / YTD re-reads the chart from
 * /api/dashboard/trend?range=. `delta.tone` is decided by the backend — the sign
 * of the number never picks the colour (an expected seasonal dip is not red). */

type Range = '3m' | '12m' | 'ytd' | 'next';

/** activeUnits: the units live that month, each by the days it was live (0.5 for half the month); perUnit: the month's income over them (owner, 19 Nov 2026). */
interface TrendPoint { period: string; revenue: number; occupancy: number; isCurrent?: boolean; isFuture?: boolean; activeUnits?: number; perUnit?: number }
interface TrendTotals { grossBookingValue: number; collectedRevenue: number; managementFees: number; netOwnerPayout: number; statementIncome?: number; ownerCosts?: number; estimate?: boolean }
interface TrendPayload {
  generatedAt: string; currency: string;
  points: TrendPoint[];
  totals: TrendTotals;
  /** Server-supplied. `tone` is authoritative; `direction` is display only. */
  delta: { value: number; direction: 'up' | 'down' | 'flat'; tone: Tone; period?: string; against?: string };
}

const RANGES: { key: Range; label: string }[] = [
  { key: '3m', label: '3 months' },
  { key: '12m', label: '12 months' },
  { key: 'ytd', label: 'Year to date' },
  { key: 'next', label: 'Next 6 months' },
];

const p = (period: string, revenue: number, occupancy: number, isCurrent?: boolean): TrendPoint =>
  ({ period, revenue, occupancy, isCurrent });

const EMPTY_TREND: TrendPayload = {
  generatedAt: '', currency: 'MYR', points: [],
  totals: { grossBookingValue: 0, collectedRevenue: 0, managementFees: 0, netOwnerPayout: 0 },
  delta: { value: 0, direction: 'flat', tone: 'neutral' },
};

const TREND: Record<Range, TrendPayload> = {
  '3m': {
    generatedAt: '2026-09-16T06:06:00Z', currency: 'MYR',
    points: [
      p('2026-07', 10800000, 82.4),
      p('2026-08', 11600000, 84.1),
      p('2026-09', 12200000, 86.2, true),
    ],
    totals: { grossBookingValue: 42100000, collectedRevenue: 35800000, managementFees: 8950000, netOwnerPayout: 26850000 },
    // Down against the previous three months, but an expected post-peak easing —
    // the backend keeps it neutral rather than red.
    delta: { value: 3.1, direction: 'down', tone: 'neutral' },
  },
  '12m': {
    generatedAt: '2026-09-16T06:06:00Z', currency: 'MYR',
    points: [
      p('2025-10', 9200000, 74.0), p('2025-11', 9600000, 76.2), p('2025-12', 11400000, 88.6),
      p('2026-01', 9800000, 76.8), p('2026-02', 10100000, 78.4), p('2026-03', 10600000, 80.1),
      p('2026-04', 9600000, 75.9), p('2026-05', 10400000, 79.7), p('2026-06', 11200000, 82.9),
      p('2026-07', 10800000, 82.4), p('2026-08', 11600000, 84.1), p('2026-09', 12200000, 86.2, true),
    ],
    totals: { grossBookingValue: 162400000, collectedRevenue: 139200000, managementFees: 34800000, netOwnerPayout: 104400000 },
    delta: { value: 9.4, direction: 'up', tone: 'success' },
  },
  'ytd': {
    generatedAt: '2026-09-16T06:06:00Z', currency: 'MYR',
    points: [
      p('2026-01', 9800000, 76.8), p('2026-02', 10100000, 78.4), p('2026-03', 10600000, 80.1),
      p('2026-04', 9600000, 75.9), p('2026-05', 10400000, 79.7), p('2026-06', 11200000, 82.9),
      p('2026-07', 10800000, 82.4), p('2026-08', 11600000, 84.1), p('2026-09', 12200000, 86.2, true),
    ],
    totals: { grossBookingValue: 123800000, collectedRevenue: 106100000, managementFees: 26525000, netOwnerPayout: 79575000 },
    delta: { value: 12.6, direction: 'up', tone: 'success' },
  },
  'next': {
    generatedAt: '2026-09-16T06:06:00Z', currency: 'MYR',
    points: [p('2026-09', 12200000, 86.2, true), p('2026-10', 9100000, 61.0), p('2026-11', 5200000, 34.5), p('2026-12', 2100000, 14.0), p('2027-01', 600000, 4.2), p('2027-02', 100000, 0.8)],
    totals: { grossBookingValue: 29300000, collectedRevenue: 0, managementFees: 0, netOwnerPayout: 0 },
    delta: { value: 0, direction: 'flat', tone: 'neutral' },
  },
};

const ARROW: Record<'up' | 'down' | 'flat', string> = { up: '↑', down: '↓', flat: '→' };

/** "Sep" from "2026-09". Fixed month names, never Intl (en-MY prints "Sept"). */
const shortMonth = (period: string) => MONTHS[Number(period.slice(5, 7)) - 1] ?? period;
/** How many units the dashboard lists; the Portfolio page has every one. */
const TOP_UNITS = 8;

/* ----------------------------------------------------------------- Today -- */

interface TodayRow { key: string; count: number; tone: Tone }
interface TodayPayload { date: string; rows: TodayRow[]; generatedAt: string }

const TODAY_LABEL: Record<string, string> = {
  check_ins: 'Check-ins', check_outs: 'Checkouts', cleaning_pending: 'Cleaning pending',
  maintenance_open: 'Maintenance open', escalations: 'Guest escalations',
};

/** Each Today figure opens the screen that holds it (the prototype's Today strip). */
const TODAY_LINK: Record<string, string> = {
  check_ins: '/operations/today', check_outs: '/operations/today', cleaning_pending: '/operations/cleaning',
  maintenance_open: '/operations/maintenance', escalations: '/communication/inbox',
};

const TODAY_FALLBACK: TodayPayload = {
  date: '2026-09-16', generatedAt: '2026-09-16T06:06:00Z',
  rows: [
    { key: 'check_ins', count: 3, tone: 'info' },
    { key: 'check_outs', count: 2, tone: 'info' },
    { key: 'cleaning_pending', count: 5, tone: 'warning' },
    { key: 'maintenance_open', count: 3, tone: 'warning' },
    { key: 'escalations', count: 1, tone: 'critical' },
  ],
};

/* ------------------------------------------------------------ Exceptions -- */
/* One action per row (api.md): the backend decides which of the four it is. */

type ExActionLabel = 'Assign cleaner' | 'Notify owner' | 'Review and send' | 'Open pricing';

interface Exception {
  id: string;
  tone: Tone;
  title: string;
  detail: string;
  action: { label: ExActionLabel; taskId?: string };
  unitId?: string;
  unitLabel?: string;
  nextGuestAt?: string;
  slaLabel?: string;
  owner?: { id: string; name: string };
  reason?: string;
  datesBlocked?: string;
  revenueAtRisk?: number;
  expectedReturn?: string;
}
interface ExceptionPayload { exceptions: Exception[]; generatedAt: string }

const EXCEPTION_FALLBACK: ExceptionPayload = {
  generatedAt: '2026-09-16T06:06:00Z',
  exceptions: [
    {
      id: 'x1', tone: 'critical',
      title: 'Check-in at risk in 48 minutes',
      detail: 'The Establishment #A-21-02 is Dirty with no cleaner assigned. Guest arrives 15:00.',
      action: { label: 'Assign cleaner', taskId: 't1' },
      unitLabel: 'The Establishment #A-21-02', nextGuestAt: '15:00', slaLabel: 'Overdue 12 min',
    },
    {
      id: 'x2', tone: 'warning',
      title: 'Unit blocked for maintenance',
      detail: 'Sentral Suites #C-31-14 is blocked while plumbing is repaired. The owner has not been informed.',
      action: { label: 'Notify owner' },
      unitLabel: 'Sentral Suites #C-31-14',
      owner: { id: 'o2', name: 'Tan Boon Huat' },
      reason: 'Plumbing repair', datesBlocked: '16/09/2026 – 18/09/2026',
      revenueAtRisk: 498000, expectedReturn: '19/09/2026',
    },
    {
      id: 'x3', tone: 'info',
      title: '2 statements ready to send',
      detail: 'August owner statements are final and waiting to go out.',
      action: { label: 'Review and send' },
    },
    {
      id: 'x4', tone: 'warning',
      title: 'Occupancy below target for two weeks',
      detail: 'Scarletz KLCC #15-06 has run at 79% since 02/09/2026. Its pricing needs a review.',
      action: { label: 'Open pricing' },
      unitId: 'u4', unitLabel: 'Scarletz KLCC #15-06',
    },
  ],
};

/* ------------------------------------------------------------- Portfolio -- */

interface PortfolioRow {
  unitId: string; unitNumber: string; propertyName: string; ownerName: string;
  occupancy: number; adr: number; revpar: number; revenue: number; rating: number | null;
  exception: { label: string; tone: Tone } | null;
}
interface PortfolioPayload { rows: PortfolioRow[]; units: number; buildings: number; generatedAt: string }

const PORTFOLIO_FALLBACK: PortfolioPayload = {
  units: 38, buildings: 9, generatedAt: '2026-09-16T06:06:00Z',
  rows: [
    { unitId: 'u3', unitNumber: '#2207', propertyName: 'Tribeca', ownerName: 'Lim Chee Keong', occupancy: 91.0, adr: 31800, revpar: 28900, revenue: 901000, rating: 4.95, exception: null },
    { unitId: 'u1', unitNumber: '#A-12-03', propertyName: 'Vista Jaya One', ownerName: 'Aina Zulkifli', occupancy: 94.1, adr: 28400, revpar: 26700, revenue: 812000, rating: 4.92, exception: null },
    { unitId: 'u2', unitNumber: '#B-08-11', propertyName: 'Arcoris Mont Kiara', ownerName: 'Priya Sundaram', occupancy: 88.3, adr: 23100, revpar: 20400, revenue: 634000, rating: 4.88, exception: null },
    { unitId: 'u4', unitNumber: '#15-06', propertyName: 'Scarletz KLCC', ownerName: 'Faridah Ismail', occupancy: 79.4, adr: 26500, revpar: 21000, revenue: 588000, rating: 4.79, exception: { label: 'Pricing review', tone: 'warning' } },
    { unitId: 'u6', unitNumber: '#C-31-14', propertyName: 'Sentral Suites', ownerName: 'Tan Boon Huat', occupancy: 72.0, adr: 22800, revpar: 16400, revenue: 441000, rating: 4.71, exception: { label: 'Blocked', tone: 'critical' } },
    { unitId: 'u5', unitNumber: '#B-32-05', propertyName: 'Trion KL', ownerName: 'Nurul Huda', occupancy: 85.6, adr: 25200, revpar: 21600, revenue: 702000, rating: 4.86, exception: null },
  ],
};


/* ------------------------------------------------------- Channel share -- */
/* Real platform colours so the source reads before the name. Direct is gold:
 * it is our own channel and carries no commission. */

interface ChannelShare { key: string; label: string; share: number; revenue: number }
interface ChannelPayload { channels: ChannelShare[]; generatedAt: string; restricted?: boolean }

const CHANNEL_FALLBACK: ChannelPayload = {
  generatedAt: '2026-09-16T06:06:00Z',
  channels: [
    { key: 'airbnb', label: 'Airbnb', share: 46, revenue: 5607400 },
    { key: 'booking_com', label: 'Booking.com', share: 28, revenue: 3413200 },
    { key: 'agoda', label: 'Agoda', share: 11, revenue: 1340900 },
    { key: 'direct', label: 'Direct', share: 15, revenue: 1828500 },
  ],
};

const CHANNEL_FILL: Record<string, string> = {
  airbnb: 'var(--color-airbnb)', booking_com: 'var(--color-booking)', agoda: 'var(--color-agoda)', direct: 'var(--color-gold)',
};

/** Occupancy band for the building bars. Gold above 90%, amber below 80%. */
const occTone = (o: number) => o >= 90 ? 'var(--color-gold)' : o < 80 ? 'var(--color-warning-line)' : 'var(--color-ink)';

/* KPI row sizing: a wrapping row, so every line fills edge to edge. The hero
 * never drops below 320px and the rest never below 150px — wide enough for
 * "RM 79,416" — so no figure can overflow its tile at any width. */
// Five figures. Wide screens: one row, revenue a little wider. Narrower: revenue
// takes its own row and the other four go two per row. Phones keep two per row.
// A grid, not flex-wrap: flex-wrap left "Net payout to owner" alone on a row.
const KPI_ROW = 'grid grid-cols-2 xl:grid-cols-[minmax(0,1.5fr)_repeat(5,minmax(0,1fr))] gap-3 sm:gap-4';
const KPI_HERO_FLEX = 'col-span-2 xl:col-span-1 min-w-0';
const KPI_FLEX = 'min-w-0';


const NUM = 'tabular-nums whitespace-nowrap';
const TOP_COLUMNS: Column<PortfolioRow>[] = [
  { key: 'unit', label: 'Unit', value: u => u.unitNumber, text: u => `${u.unitNumber} ${u.propertyName}`, exportValue: u => u.unitNumber,
    hideable: false, width: 190, sub: u => buildingName(u.propertyName),
    render: u => <span className="font-medium whitespace-nowrap overflow-hidden text-ellipsis block">{u.unitNumber}</span> },
  { key: 'occupancy', label: 'Occupancy', type: 'number', value: u => u.occupancy, width: 90, render: u => <span className={NUM}>{u.occupancy.toFixed(1)}%</span> },
  { key: 'adr', label: 'Avg nightly price', type: 'money', value: u => u.adr, width: 90, render: u => <span className={NUM}>{rm(u.adr)}</span> },
  { key: 'revpar', label: 'Earnings per night (all nights)', type: 'money', value: u => u.revpar, width: 90, render: u => <span className={NUM}>{rm(u.revpar)}</span> },
  { key: 'revenue', label: 'Earnings', type: 'money', value: u => u.revenue, width: 100, render: u => <span className={`${NUM} font-medium`}>{rm(u.revenue)}</span> },
  { key: 'exception', label: 'Exception', type: 'status', value: u => u.exception?.label ?? null, status: u => u.exception, width: 130, align: 'right',
    render: u => (u.exception ? <StatusBadge tone={u.exception.tone} label={u.exception.label} size="sm" /> : <span className="text-meta text-faint">None</span>) },
];

/* The exception tone drives the 3px left accent. It uses the design's -line
 * (non-text) shade, which lives only as a CSS var, applied per tone as a single
 * -property arbitrary border so no phantom UA-width borders appear on other sides. */
const LINE: Record<Tone, string> = {
  success:  '[border-left:3px_solid_var(--color-success-line)]',
  warning:  '[border-left:3px_solid_var(--color-warning-line)]',
  critical: '[border-left:3px_solid_var(--color-critical-line)]',
  info:     '[border-left:3px_solid_var(--color-info-line)]',
  neutral:  '[border-left:3px_solid_var(--color-neutral-line)]',
};

export default function DashboardPage() {
  const CREW = useCrew('housekeeping');
  const kpi = useApi<KpiPayload>('/dashboard/kpis', KPI_FALLBACK);

  const [range, setRange] = useState<Range>('12m');
  const trend = useApi<TrendPayload>(`/dashboard/trend?range=${range}`, TREND[range]);
  // In dev there is no backend, so a range change fails to refetch and useApi
  // keeps the previous payload. Fall back to the local dataset for the active
  // range whenever the live read is not available, so the toggle visibly moves.
  const trendRead = (trend.error ? null : trend.data) ?? (import.meta.env.DEV ? TREND[range] : EMPTY_TREND);

  const today = useApi<TodayPayload>('/dashboard/today', TODAY_FALLBACK);
  const exc = useApi<ExceptionPayload>('/dashboard/exceptions', EXCEPTION_FALLBACK);
  // Each part follows the person's levels (Users and roles > Permissions): someone with no access to Portfolio does
  // not load or see unit revenue, and an exception offers only the action the server will accept from it.
  const { user } = useSession();
  const level = (area: string) => user?.role === 'management' ? 'full' : user?.access?.[area] ?? 'none';
  const works = (area: string) => level(area) === 'edit' || level(area) === 'full';
  const seesPortfolio = level('portfolio') !== 'none';
  const seesOps = level('operations') !== 'none';
  const portfolio = useApi<PortfolioPayload>(seesPortfolio ? '/portfolio/performance' : null, PORTFOLIO_FALLBACK);
  const channels = useApi<ChannelPayload>(seesPortfolio ? '/dashboard/channels' : null, CHANNEL_FALLBACK);
  const readAll = () => { kpi.reload(); trend.reload(); today.reload(); exc.reload(); portfolio.reload(); channels.reload(); };
  useOnNewDay(readAll);
  // One paint (walk W7-8): the groups below wait until every first read has answered, instead of popping in one by one.
  // The six reads start together when the menu is clicked (lib/routePrefetch.ts); later reads (a range switch, Retry)
  // update their own group in place.
  const answered = firstPaintReady(seesPortfolio ? [kpi, trend, today, exc, portfolio, channels] : [kpi, trend, today, exc]);
  const [painted, setPainted] = useState(answered);
  useEffect(() => { if (answered) setPainted(true); }, [answered]);
  useEffect(() => { const t = setTimeout(() => setPainted(true), FIRST_PAINT_WAIT_MS); return () => clearTimeout(t); }, []);
  const ready = painted || answered;
  const tp = ready ? trendRead : EMPTY_TREND;
  const money = (sen: number) => tp === EMPTY_TREND ? '—' : rm(sen);
  const mayAct = (e: Exception) => {
    switch (e.action.label) {
      case 'Assign cleaner': return works('operations');
      // POST /api/owners/:id/notify is checked against the Dashboard area (ROUTE_AREAS in functions/_lib/access.ts).
      case 'Notify owner': return works('dashboard');
      case 'Review and send': return level('finance') !== 'none';
      case 'Open pricing': return level('pricing') === 'full';
      default: return true;
    }
  };

  const toast = useToast();

  // Optimistic overlay: resolved exceptions vanish so each action visibly lands.
  const [handled, setHandled] = useState<Set<string>>(new Set());
  const [assign, setAssign] = useState<{ ex: Exception; cleanerId: string; clash?: string } | null>(null);
  const [notify, setNotify] = useState<Exception | null>(null);
  const [isSaving, setSaving] = useState(false);

  // The API lists occupancy first (every role gets it; money only with manage), so revenue is moved to the front here.
  const kpis = [...(kpi.data?.kpis ?? [])].sort((a, b) => Number(b.key === HERO_KPI) - Number(a.key === HERO_KPI));
  const allExceptions = (exc.data?.exceptions ?? []).filter(e => !handled.has(e.id));
  const exceptions = allExceptions.slice(0, 5);
  const allRows = portfolio.data?.rows ?? [];
  const rows = [...allRows].sort((a, b) => b.revenue - a.revenue || b.occupancy - a.occupancy).slice(0, TOP_UNITS);

  // Average occupancy per building, highest first.
  const buildings = Object.values(allRows.reduce<Record<string, { name: string; sum: number; n: number }>>((acc, r) => {
    const b = acc[r.propertyName] ?? (acc[r.propertyName] = { name: buildingName(r.propertyName), sum: 0, n: 0 });
    b.sum += r.occupancy; b.n += 1; return acc;
  }, {})).map(b => ({ name: b.name, occupancy: b.sum / b.n, units: b.n })).sort((a, b) => b.occupancy - a.occupancy);
  const channelRows = ready ? channels.data?.channels ?? [] : [];
  const channelShown = channelCard({ ready, read: channels, restricted: !!channels.data?.restricted, rows: channelRows.length });

  // One banner, with one Retry, for every read that failed; a card whose read failed says so in a line, never "none".
  const failure = failureBanner(seesPortfolio ? [kpi, trend, today, exc, portfolio, channels] : [kpi, trend, today, exc]);
  const portfolioFailed = !!portfolio.error && !portfolio.data;
  const lastUpdated = kpi.data?.generatedAt ? time(kpi.data.generatedAt) : null;
  // The month is known before any figure arrives (the server reads the same Malaysian date), so the subtitle's
  // "Nov 2026 to date" shows at once and only "Last updated" waits.
  const period = kpi.data?.period ?? todayMyt().slice(0, 7);
  const todayDate = today.data?.date ?? todayMyt();

  // --- Actions ---------------------------------------------------------------

  function resolve(id: string) { setHandled(h => new Set(h).add(id)); }

  function runException(e: Exception) {
    switch (e.action.label) {
      case 'Assign cleaner': setAssign({ ex: e, cleanerId: CREW[0]?.id ?? '' }); break;
      case 'Notify owner': setNotify(e); break;
      case 'Review and send': go('/finance/statements'); break;
      case 'Open pricing': go(`/performance/pricing?unitId=${encodeURIComponent(e.unitId ?? '')}`); break;
    }
  }

  async function doAssign() {
    if (!assign || isSaving) return;
    const cleaner = CREW.find(c => c.id === assign.cleanerId);
    if (!cleaner) return;
    const { ex } = assign;
    setSaving(true);
    try {
      await api.post(`/housekeeping/tasks/${ex.action.taskId}/assign`, { assigneeId: cleaner.id, force: !!assignClash });
      resolve(ex.id);
      setAssign(null);
      toast({ tone: 'success', title: 'Cleaner assigned.', body: `${cleaner.name} sees it when they open the app.` });
    } catch (e) {
      if (e instanceof ApiFailure && e.code === 'ASSIGNEE_BUSY') setAssign({ ...assign, clash: e.message });
      else notifyFailure(e);
    } finally { setSaving(false); }
  }

  async function doNotify() {
    if (!notify || !notify.owner || isSaving) return;
    const ex = notify;
    const owner = ex.owner!;
    setSaving(true);
    try {
      const res = await api.post<Delivery>(`/owners/${owner.id}/notify`, {
        unitLabel: ex.unitLabel, reason: ex.reason, datesBlocked: ex.datesBlocked,
        revenueAtRisk: ex.revenueAtRisk, expectedReturn: ex.expectedReturn,
      });
      resolve(ex.id);
      setNotify(null);
      toast(deliveryToast(res, { title: 'Owner notified.', body: `${personName(owner.name)} was sent the blocked-unit notice.` },
        'blocked-unit', `Call ${personName(owner.name)} if it cannot wait.`));
    } catch (e) { notifyFailure(e); }
    finally { setSaving(false); }
  }

  const assignPick = assign && CREW.find(c => c.id === assign.cleanerId);
  // The day's count is a first warning; the server knows which jobs really overlap and says so in its own words.
  const assignClash = assign?.clash
    ?? (assignPick?.busy ? `${assignPick.name} already has ${plural(assignPick.busy, 'overlapping task')} today. Assign anyway?` : null);

  // --- Render ----------------------------------------------------------------

  return (
    <>
      <PageHeader
        title="Dashboard"
        sub={lastUpdated ? `${monthLabel(period)} to date · Last updated ${lastUpdated}` : (
          // The month at once; only "Last updated" holds its place while the figures load.
          <>{monthLabel(period)} to date{kpi.loading && <> · <span aria-hidden className="skeleton inline-block align-middle h-[11px] w-[120px]" /></>}</>
        )}
        actions={<Button variant="secondary" size="sm" live onClick={() => go('/properties/units')}>Manage units</Button>}
        primary={mayWork(user, 'reservations') ? <Button variant="primary" size="sm" icon={<Icon name="Plus" size="sm" />} onClick={() => go('/reservations/bookings?create=1')}>Create reservation</Button> : undefined}
      />

      {ready && failure && <StaleBanner message={failure} onRetry={readAll} />}

      <div className="flex flex-col gap-5">
      {/* KPI row — revenue leads as the one dark statement tile; the rest follow at equal weight. */}
      <div className={cx(KPI_ROW, 'max-md:order-1')}>
        {!ready || (kpi.loading && kpis.length === 0)
          // The five tiles that arrive, revenue first as the dark one, so the row does not reflow when they land.
          ? Array.from({ length: 6 }, (_, i) => <TileSkeleton key={i} hero={i === 0} hint={i === 0} className={i === 0 ? KPI_HERO_FLEX : KPI_FLEX} />)
          : kpis.map(k => {
              // Money is never shown from a saved snapshot (owner, 12 Nov 2026, rule 3): just that tile waits for the
              // fresh figure; occupancy shows at once.
              if (kpi.fromSnapshot && k.currency) return <TileSkeleton key={k.key} hero={k.key === HERO_KPI} hint={k.key === HERO_KPI} className={k.key === HERO_KPI ? KPI_HERO_FLEX : KPI_FLEX} />;
              if (k.key === HERO_KPI) return (
                <RevenueHero key={k.key} label={KPI_LABEL[k.key] ?? humanize(k.key)} value={kpiValue(k)} className={KPI_HERO_FLEX}
                  period={period} points={tp.points} delta={tp.delta} />
              );
              const to = KPI_LINK[k.key];
              const occ = k.key === 'occupancy' ? Number(k.value) : null;
              return (
                <StatTile key={k.key} label={`${KPI_LABEL[k.key] ?? humanize(k.key)}${k.estimate ? (period ? ` · ${shortMonth(period)} estimate` : ' (estimate)') : ''}`} value={kpiValue(k)} className={KPI_FLEX}
                  onClick={to ? () => go(to) : undefined}
                  hint={occ != null && Number.isFinite(occ) ? <OccupancyRing pct={occ} /> : k.key === 'income_per_unit' && k.units != null ? `${k.units} live units so far this month` : undefined} />
              );
            })}
      </div>

      {/* Trend chart + exceptions. Phones: the hero already draws the 12-month line, so the chart is dropped there. */}
      <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)] gap-5 items-start max-md:order-4">
        <Card style={{ padding: 0 }} className="max-md:hidden">
          <div className="flex flex-col gap-5 p-4 sm:p-6">
            <div className="flex items-start justify-between gap-[14px] flex-wrap">
              <div className="flex flex-col gap-1.5 min-w-0">
                <Eyebrow>Earnings and occupancy</Eyebrow>
                <div className="flex items-baseline gap-3 flex-wrap">
                  <Figure value={money(tp.totals.grossBookingValue)} className="text-headline font-semibold tracking-[-0.02em] leading-none" />
                  {tp.delta.period && tp.delta.against && (
                    <span className={cx('text-meta font-semibold whitespace-nowrap', TONE[tp.delta.tone].text)}
                      title={`Earnings in ${monthLabel(tp.delta.period)} against ${monthLabel(tp.delta.against)}, the last two complete months`}>
                      {ARROW[tp.delta.direction]} {tp.delta.value.toFixed(1)}%
                      <span className="font-normal text-muted-ink"> {shortMonth(tp.delta.period)} vs {shortMonth(tp.delta.against)}, the last two full months</span>
                    </span>
                  )}
                </div>
                <span className="text-meta text-muted-ink">
                  {range === 'next' ? 'Reservation Income already booked for the coming months, split by night' : 'Reservation Income for the range, split by night'}.
                  {' '}Occupancy and the average are over the units live each month, each counted for the days it was live; rent to rent is left out.
                </span>
              </div>

              {/* 3M / 12M / YTD — re-reads the chart from /dashboard/trend?range= */}
              <Segmented label="Trend range" options={RANGES} value={range} onChange={setRange} />
            </div>

            <BarTrend height={190} lineLabel="Occupancy under each month" line2Label={tp.points.some(x => x.perUnit) ? 'Avg per live unit' : undefined}
              bars={tp.points.map((s, i) => ({
                key: s.period,
                label: shortMonth(s.period),
                // The year only where it changes, so twelve labels do not repeat it twelve times.
                sub: i === 0 || s.period.endsWith('-01') ? s.period.slice(0, 4) : undefined,
                value: s.revenue,
                display: s.revenue > 0 ? rmCompact(s.revenue).replace('RM ', '') : '',
                // vocab-ok: s.revenue is a field name, the visible text has no such word
                title: `${monthLabel(s.period)} · ${rm(s.revenue)} · ${percent(s.occupancy)} occupancy${s.activeUnits != null ? ` · ${s.activeUnits} live units${s.perUnit ? `, ${rm(s.perUnit)} each on average` : ''}` : ''}`,
                current: s.isCurrent,
                lineDisplay: `${s.occupancy.toFixed(0)}%`,
                line2Display: s.perUnit ? rmCompact(s.perUnit).replace('RM ', '') : undefined,
              }))} />

            {/* The four totals are distinct definitions and are never merged. */}
            {range !== 'next' && <TotalsRow items={[
              { label: 'Reservation Income', value: money(tp.totals.grossBookingValue) },
              { label: 'Recorded as paid', value: money(tp.totals.collectedRevenue) },
              { label: tp.totals.estimate ? 'Operator share (estimate)' : 'Operator share', value: money(tp.totals.managementFees) },
              { label: tp.totals.estimate ? 'Net Payout to Owner (estimate)' : 'Net Payout to Owner', value: money(tp.totals.netOwnerPayout) },
            ]} />}
            {range !== 'next' && tp.totals.statementIncome != null && tp.totals.statementIncome > 0 && (
              <p className="m-0 mt-3 text-meta text-muted-ink text-pretty">
                Worked out like the owner statements and the Owners page: gross income {money(tp.totals.statementIncome)} less owner costs {money(tp.totals.ownerCosts ?? 0)} is
                the operator share plus the owners' share; the net payout also adds minimum top-ups, fixed rents and Owner Adjustments. Reservation Income is each
                reservation's host payout (from October 2026; earlier months, the payout recorded); Recorded as paid is what has been recorded as received so far. Estimates until each month's statement is final.
              </p>
            )}
          </div>
        </Card>

        <Card>
          <CardHeader title="Needs attention" right={seesOps ? <LinkAction onClick={() => go('/operations/today')}>Open operations →</LinkAction> : undefined} />
          {!ready || (exc.loading && exceptions.length === 0) ? (
            <div className="pb-2"><TableSkeleton rows={3} cols={1} /></div>
          ) : exc.error && !exc.data ? (
            <p className="m-0 px-5 pb-5 text-meta text-muted-ink">— Could not load.</p>
          ) : exceptions.length === 0 ? (
            <EmptyState bare icon="Check" title="Nothing needs your attention right now." />
          ) : exceptions.map(e => (
            <div key={e.id} className={cx('flex flex-col gap-[9px] py-[13px] px-5 [border-top:1px_solid_var(--color-line-soft)]', LINE[e.tone])}>
              <div className="flex flex-col gap-[3px]">
                <span className="text-copy font-semibold text-pretty">{e.title}</span>
                <span className="text-meta text-muted-ink leading-[1.5] text-pretty">{e.detail}</span>
              </div>
              {mayAct(e) && <div>
                <Button
                  variant={e.action.label === 'Assign cleaner' ? 'primary' : 'secondary'}
                  size="sm"
                  onClick={() => runException(e)}
                >
                  {e.action.label}
                </Button>
              </div>}
            </div>
          ))}
          {allExceptions.length > exceptions.length && (
            <div className="py-3 px-5 [border-top:1px_solid_var(--color-line-soft)] text-meta text-muted-ink">
              {count(allExceptions.length - exceptions.length)} more in <Link to="/operations/today" className="text-gold-ink! no-underline font-semibold">Operations</Link>
            </div>
          )}
        </Card>
      </div>

      {/* Today */}
      <Card className="max-md:order-3">
        <CardHeader title={`Today, ${weekdayDate(todayDate)}`} right={seesOps ? <LinkAction onClick={() => go('/operations/today')}>Open operations →</LinkAction> : undefined} />
        <div className="[border-top:1px_solid_var(--color-line)]">
         <div className="-ml-px -mt-px grid grid-cols-2 sm:grid-cols-[repeat(auto-fit,minmax(150px,1fr))]">
          {/* The labels are fixed; only the counts wait for the first answer. */}
          {(!ready || (!today.data && today.loading)) && Object.entries(TODAY_LABEL).map(([key, label]) => (
            <div key={key} aria-hidden className="flex flex-col items-start gap-3 py-4 sm:py-5 px-4 sm:px-5 [border-left:1px_solid_var(--color-line-soft)] [border-top:1px_solid_var(--color-line-soft)]">
              <Eyebrow>{label}</Eyebrow>
              <span className="skeleton block h-[28px] w-[40px]" />
            </div>
          ))}
          {ready && !today.data && today.error && Object.entries(TODAY_LABEL).map(([key, label]) => (
            <div key={key} className="flex flex-col items-start gap-3 py-4 sm:py-5 px-4 sm:px-5 [border-left:1px_solid_var(--color-line-soft)] [border-top:1px_solid_var(--color-line-soft)]">
              <Eyebrow>{label}</Eyebrow>
              <span className="text-headline leading-none font-semibold text-muted-ink" title="Could not load">—</span>
            </div>
          ))}
          {(ready ? today.data?.rows ?? [] : []).map(r => (
            <button key={r.key} type="button" disabled={!seesOps || !TODAY_LINK[r.key]} onClick={() => go(TODAY_LINK[r.key])}
              className="flex flex-col items-start gap-3 py-4 sm:py-5 px-4 sm:px-5 bg-transparent border-0 [border-left:1px_solid_var(--color-line-soft)] [border-top:1px_solid_var(--color-line-soft)] font-sans text-left text-ink cursor-pointer enabled:hover:bg-page disabled:cursor-default">
              <div className="flex items-center gap-2">
                <span className={cx('w-[7px] h-[7px] rounded-full flex-none', TONE[r.tone].dot)} aria-hidden />
                <Eyebrow>{TODAY_LABEL[r.key] ?? humanize(r.key)}</Eyebrow>
              </div>
              <span className="text-headline leading-none font-semibold tracking-[-0.02em] tabular-nums">{count(r.count)}</span>
            </button>
          ))}
         </div>
        </div>
      </Card>

      {/* Channel share + occupancy by building */}
      {seesPortfolio && <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 items-start max-md:order-2">
        <Card>
          <CardHeader title="Where reservations come from" />
          {channelShown === 'waiting' ? (
            <div aria-hidden className="px-5 pb-5 flex flex-col gap-4">
              <div className="skeleton h-[10px] rounded-full" />
              {[0, 1, 2].map(i => <div key={i} className="skeleton h-[22px] w-full" />)}
            </div>
          ) : channelShown === 'failed' ? (
            <p className="m-0 px-5 pb-5 text-meta text-muted-ink">— Could not load.</p>
          ) : channelShown === 'restricted' ? (
            <EmptyState bare icon="Lock" title="Shown to management and finance." body="The money each channel brings in is shown to those who see the finance figures." />
          ) : channelShown === 'empty' ? (
            <EmptyState bare icon="CalendarDays" title="No reservations this month yet." />
          ) : (
          <div className="px-5 pb-5 flex flex-col gap-4">
            <div className="flex h-[10px] rounded-full overflow-hidden" role="img"
              aria-label={channelRows.map(c => `${c.label} ${c.share}%`).join(', ')}>
              {channelRows.map(c => <span key={c.key} style={{ width: `${c.share}%`, background: CHANNEL_FILL[c.key] ?? 'var(--color-line)' }} />)}
            </div>
            <div className="flex flex-col">
              {channelRows.map(c => (
                <div key={c.key} className="flex items-center gap-3 py-[9px] [border-top:1px_solid_var(--color-line-soft)] first:[border-top:0]">
                  {c.key in CHANNEL_FILL
                    ? <ChannelMark ch={c.key as BookingChannel} size={22} />
                    : <span className="w-[9px] h-[9px] rounded-[3px] flex-none" style={{ background: 'var(--color-line)' }} aria-hidden />}
                  <span className="text-copy flex-1 min-w-0">
                    {c.label}
                    {c.key === 'direct' && <span className="text-meta text-muted-ink"> · no service fee</span>}
                  </span>
                  <span className="text-meta text-muted-ink tabular-nums">{rm(c.revenue)}</span>
                  <span className="text-copy font-semibold tabular-nums w-[42px] text-right">{c.share}%</span>
                </div>
              ))}
            </div>
          </div>
          )}
        </Card>

        <Card>
          <CardHeader title="Occupancy by building" right={<LinkAction onClick={() => go('/portfolio')}>Portfolio →</LinkAction>} />
          <div className="px-5 pb-5 flex flex-col gap-[11px]">
            {!ready || (buildings.length === 0 && portfolio.loading)
              ? Array.from({ length: 4 }, (_, i) => <div key={i} aria-hidden className="flex flex-col gap-[6px]"><div className="skeleton h-[12px] w-[55%]" /><div className="skeleton h-[6px] w-full" /></div>)
              : portfolioFailed
              ? <p className="m-0 text-meta text-muted-ink">— Could not load.</p>
              : buildings.length === 0
              ? <EmptyState bare icon="Building2" title="No building figures for this month yet." />
              : buildings.map(b => (
                <div key={b.name} className="flex flex-col gap-[6px]">
                  <div className="flex items-baseline justify-between gap-3">
                    <span className="text-copy min-w-0 whitespace-nowrap overflow-hidden text-ellipsis">{b.name}
                      <span className="text-meta text-muted-ink"> · {plural(b.units, 'unit')}</span></span>
                    <span className="text-copy font-semibold tabular-nums">{b.occupancy.toFixed(1)}%</span>
                  </div>
                  <div className="h-[6px] rounded-full bg-[var(--color-line-soft)] overflow-hidden">
                    <div className="h-full rounded-full" style={{ width: `${Math.min(100, b.occupancy)}%`, background: occTone(b.occupancy) }} />
                  </div>
                </div>
              ))}
          </div>
        </Card>
      </div>}

      {/* Portfolio performance */}
      {seesPortfolio && <Card className="max-md:order-5">
        <CardHeader
          title="Top units this month"
          right={<LinkAction onClick={() => go('/portfolio')}>{ready && portfolio.data ? `All ${count(portfolio.data.units)} units →` : 'All units →'}</LinkAction>}
        />
        <div className="pt-0 px-5 pb-3 -mt-2 text-meta text-muted-ink min-h-[18px]">
          {ready && portfolio.data ? `The ${Math.min(TOP_UNITS, allRows.length)} highest by earnings of ${plural(portfolio.data.units, 'listed unit')} in ${plural(portfolio.data.buildings, 'building')}${period ? ` · ${monthLabel(period)} to date` : ''}` : ''}
        </div>
        <DataTable<PortfolioRow> id="dashboard.topunits" urlPrefix="top." bare noViews noToolbar pageSize={0} maxHeight="none"
          columns={TOP_COLUMNS} rows={ready && portfolio.data ? rows : null} rowKey={u => u.unitId} noun={['unit', 'units']}
          error={ready && portfolioFailed ? 'Retry from the note at the top of the page.' : null}
          onRowClick={u => go(`/properties/units/${encodeURIComponent(u.unitId)}`)}
          empty={{ title: 'No listed units for this month yet.', icon: 'BarChart3' }}
          renderCard={u => (
            <span className="flex items-center justify-between gap-3">
              <span className="flex flex-col gap-px min-w-0">
                <span className="text-copy font-semibold whitespace-nowrap overflow-hidden text-ellipsis">{u.unitNumber} <span className="font-normal text-meta text-muted-ink">· {buildingName(u.propertyName)}</span></span>
                <span className="text-meta text-muted-ink [font-variant-numeric:tabular-nums]">{u.occupancy.toFixed(1)}% occupied · Avg nightly price {rm(u.adr)}</span>
              </span>
              <span className="flex-none text-copy font-semibold [font-variant-numeric:tabular-nums]">{rm(u.revenue)}</span>
            </span>
          )} />
      </Card>}

      </div>

      {/* Assign cleaner — a chooser, so a local form modal (shared Dialog is confirm-only). */}
      {assign && (
        <Modal
          title={`Assign a cleaner to ${assign.ex.unitLabel ?? 'this unit'}?`}
          sub="They see it when they open the app. The unit stays in its current state until they mark it ready with a photo."
          onClose={() => { if (!isSaving) setAssign(null); }}
          footer={<>
            <Button variant="secondary" size="sm" disabled={isSaving} onClick={() => setAssign(null)}>Cancel</Button>
            <Button variant={assignClash ? 'danger' : 'primary'} size="sm" loading={isSaving} onClick={doAssign}>
              {assignClash ? 'Assign anyway' : 'Assign cleaner'}
            </Button>
          </>}
        >
          <Select label="Cleaner" showLabel size="md" value={assign.cleanerId}
            onChange={v => setAssign(a => a && { ex: a.ex, cleanerId: v })}
            options={CREW.map(c => ({ value: c.id, label: c.name }))} />
          {assign.ex.nextGuestAt && (
            <div className="py-[9px] px-[11px] rounded-control bg-page border border-solid border-line text-meta">
              Next guest arrives {assign.ex.nextGuestAt}{assign.ex.slaLabel ? ` · ${assign.ex.slaLabel}` : ''}
            </div>
          )}
          {assignClash && (
            <div role="status" className={cx('py-[9px] px-[11px] rounded-control text-meta', TONE.warning.bg, TONE.warning.text)}>{assignClash}</div>
          )}
        </Modal>
      )}

      {/* Notify owner — confirmation-only, so the shared Dialog fits. */}
      <ConfirmDialog
        busy={isSaving}
        onClose={() => { if (!isSaving) setNotify(null); }}
        spec={!notify || !notify.owner ? null : {
          title: `Send a blocked-unit notice to ${personName(notify.owner.name)}?`,
          body: 'The owner receives the dates blocked, the reason, the earnings at risk and the expected return date. Nothing is charged and no work is approved by this notice.',
          meta: `${notify.unitLabel ?? ''}${notify.datesBlocked ? ` · ${notify.datesBlocked}` : ''}${notify.revenueAtRisk != null ? ` · ${rm(notify.revenueAtRisk)} at risk` : ''}${notify.expectedReturn ? ` · back ${notify.expectedReturn}` : ''}`,
          confirmLabel: 'Send notice',
          onConfirm: doNotify,
        }}
      />
    </>
  );
}

/** Local modal shell for the one dialog that carries a form field. Mirrors the
 *  shared Dialog chrome and its focus/escape behaviour. */
function Modal(p: { title: string; sub?: string; onClose: () => void; children: ReactNode; footer: ReactNode }) {
  return <SharedModal {...p} />;
}
