import { useEffect, useMemo, useRef, useState } from 'react';
import { color } from '../theme';
import { cx } from '../lib/design-tokens';
import { useApi } from '../lib/useApi';
import { api, downloadFile, errorMessage } from '../lib/api';
import { date, percent, rating, monthLabel, count, plural, buildingName } from '../lib/format';
import { TASK } from '../lib/vocabulary';
import type { TaskState, PayoutState } from '../lib/types';
import { StatusBadge } from '../components/StatusBadge';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { Button } from '../components/Button';
import { EmptyState } from '../components/States';
import { Eyebrow, StatRow, StatTile } from '../components/Metric';
import { MoneyText, moneyString } from '../components/MoneyText';
import Icon from '../components/Icon';
import { useToast } from '../components/Toast';
import { Link } from 'react-router-dom';
import { hueOf, monoOf, buildingOf, useDisplayFont } from './showcase/parts';

/**
 * Owner portal `/owner`. The owner sees ONLY their own data — every endpoint
 * derives `owner_id` from the session (api.md §8, BUTTONS §13). Lower density,
 * plain language, no internal shorthand (copy.md §9, guide 15).
 *
 * There is no backend in dev, so reads come from a FALLBACK and the two writes
 * (approve a maintenance quote, download a document) run optimistically with the
 * real call attempted in a swallowed try/catch.
 */

type ChargeTo = 'owner' | 'warranty' | 'the_conts';

interface GrossToNetLine {
  label: string;
  amount: number; // integer sen; negative for fees/expenses
  type: 'gross' | 'fee' | 'expense' | 'net';
  reference?: string;
}
interface Summary {
  period: string; // YYYY-MM
  isFinal: boolean;
  statementId: string;
  unitsLabel: string;
  units: { id: string; label: string }[];
  payout: {
    amount: number; state: PayoutState;
    paidAt: string | null; scheduledFor: string | null;
    bankName: string | null; bankLast4: string | null;
    /** Each account the month was paid to, when some units pay to a different account; empty otherwise. */
    accounts?: { bankName: string | null; last4: string }[];
  };
  grossToNet: GrossToNetLine[];
  stats: { occupancy: number; adr: number; bookings: number; rating: number | null; reviews: number };
  /** Set on every answer of the sample owner portal: the screen then carries the Sample data mark. */
  sample?: boolean;
}
interface TrendPoint { period: string; netPayout: number }
interface Trend { months: number; unitLabel: string; points: TrendPoint[] }
interface HealthIssue {
  id: string; unitLabel: string; title: string; detail: string | null;
  state: TaskState; quotedAmount: number | null; finalAmount: number | null;
  vendorName: string | null; chargeTo: ChargeTo | null;
  reportedAt: string; resolvedAt: string | null;
}
interface OwnerDoc {
  id: string; type: 'statement' | 'contract' | 'invoice' | 'report';
  refId?: string; title: string; meta: string; issuedAt: string;
}
interface DetailLine { label: string; amount: number; type: 'gross' | 'fee' | 'expense' | 'adjustment'; reference?: string; receipt?: { id: string; name: string } }
interface DetailUnit { id: string; label: string; gross: number; fee: number; expenses: number; adjustments: number; net: number; lines: DetailLine[] }
interface StatementDetail {
  id: string; period: string; isFinal: boolean; unitsLabel: string;
  grossBookingValue: number; managementFee: number; expensesTotal: number; adjustmentsTotal: number; netPayout: number;
  units: DetailUnit[];
}

/** No placeholder money is ever presented as the owner's — these figures tie out:
 *  9,260.00 − 2,315.00 − 385.00 − 78.00 = 6,482.00. */
const SUMMARY: Summary = {
  period: '2026-08', isFinal: true, statementId: 's1',
  unitsLabel: 'Vista Jaya One #A-12-03',
  units: [{ id: 'u1', label: 'Vista Jaya One #A-12-03' }],
  payout: { amount: 648200, state: 'paid', paidAt: '2026-09-03', scheduledFor: null, bankName: 'Maybank', bankLast4: '4417' },
  grossToNet: [
    { label: 'Gross Income', amount: 926000, type: 'gross' },
    { label: '25% To Operator', amount: -231500, type: 'fee' },
    { label: 'Cleaning · 11 cleaning jobs', amount: -38500, type: 'expense' },
    { label: 'Maintenance · aircon service', amount: -7800, type: 'expense', reference: 'INV-2026-0912' },
    { label: 'Net Payout to Owner', amount: 648200, type: 'net' },
  ],
  stats: { occupancy: 94.1, adr: 28400, bookings: 11, rating: 4.92, reviews: 38 },
};

const TREND: Trend = {
  months: 8, unitLabel: 'Vista Jaya One #A-12-03',
  points: [
    { period: '2026-01', netPayout: 512300 },
    { period: '2026-02', netPayout: 488700 },
    { period: '2026-03', netPayout: 546200 },
    { period: '2026-04', netPayout: 573400 },
    { period: '2026-05', netPayout: 601200 },
    { period: '2026-06', netPayout: 588900 },
    { period: '2026-07', netPayout: 634500 },
    { period: '2026-08', netPayout: 648200 },
  ],
};

const HEALTH: { issues: HealthIssue[] } = {
  issues: [
    { id: 'h1', unitLabel: 'Vista Jaya One #A-12-03', title: 'Water heater replacement', detail: 'Reported after a cold-water complaint', state: 'waiting', quotedAmount: 48000, finalAmount: null, vendorName: 'CoolTech Services', chargeTo: 'owner', reportedAt: '2026-09-14', resolvedAt: null },
    { id: 'h2', unitLabel: 'Vista Jaya One #A-12-03', title: 'Aircon service', detail: 'Vendor scheduled', state: 'in_progress', quotedAmount: null, finalAmount: null, vendorName: 'CoolTech Services', chargeTo: 'owner', reportedAt: '2026-09-12', resolvedAt: null },
    { id: 'h3', unitLabel: 'Vista Jaya One #A-12-03', title: 'Grout resealing, master bath', detail: null, state: 'resolved', quotedAmount: null, finalAmount: 7800, vendorName: 'Fix & Finish', chargeTo: 'owner', reportedAt: '2026-08-25', resolvedAt: '2026-08-28' },
    { id: 'h4', unitLabel: 'Vista Jaya One #A-12-03', title: 'Smart lock firmware fix', detail: null, state: 'resolved', quotedAmount: null, finalAmount: null, vendorName: null, chargeTo: 'warranty', reportedAt: '2026-08-09', resolvedAt: '2026-08-10' },
  ],
};

const DOCS: { data: OwnerDoc[] } = {
  data: [
    { id: 'd1', type: 'statement', refId: 's1', title: 'Statement — August 2026', meta: 'Final 01/09/2026 · PDF', issuedAt: '2026-09-01' },
    { id: 'd2', type: 'contract', title: 'Contract', meta: 'Signed 12/01/2026 · 25% To Operator', issuedAt: '2026-01-12' },
    { id: 'd3', type: 'invoice', title: 'CoolTech Services — INV-2026-0912', meta: 'Aircon service · RM 78.00', issuedAt: '2026-09-12' },
    { id: 'd4', type: 'report', title: 'Annual earnings report 2025', meta: 'PDF', issuedAt: '2026-01-05' },
  ],
};

/** Layered detail for the drill-down. Kept consistent with SUMMARY (one unit, same
 *  gross-to-net): 9,260.00 − 2,315.00 − 385.00 − 78.00 = 6,482.00. A multi-unit owner
 *  simply returns more entries in `units`, each with its own gross-to-net lines. */
const BREAKDOWN: StatementDetail = {
  id: 's1', period: '2026-08', isFinal: true, unitsLabel: 'Vista Jaya One #A-12-03',
  grossBookingValue: 926000, managementFee: 231500, expensesTotal: 46300, adjustmentsTotal: 0, netPayout: 648200,
  units: [
    {
      id: 'u1', label: 'Vista Jaya One #A-12-03',
      gross: 926000, fee: 231500, expenses: 46300, adjustments: 0, net: 648200,
      lines: [
        { label: 'Gross Income', amount: 926000, type: 'gross' },
        { label: '25% To Operator', amount: -231500, type: 'fee' },
        { label: 'Cleaning · 11 cleaning jobs', amount: -38500, type: 'expense' },
        { label: 'Maintenance · aircon service', amount: -7800, type: 'expense', reference: 'INV-2026-0912' },
      ],
    },
  ],
};

/** Units listed on a phone before "Show all". */
const UNITS_SHOWN = 3;

/** Finished jobs shown before "Show more" in Unit health. */
const DONE_SHOWN = 3;

/** The portal's cards: white on the canvas with the soft card shadow (v2). */
const CARD = 'bg-card border border-solid border-line-soft rounded-[18px] [box-shadow:var(--shadow-card,0_1px_0_rgba(17,24,16,.04),0_4px_18px_-8px_rgba(17,24,16,.13))]';

/** A unit's photo stand-in: its building's own soft colour and monogram, so each building looks different. */
function UnitPhoto({ label }: { label: string }) {
  const b = buildingOf(label);
  const h = hueOf(b);
  return (
    <div aria-hidden className="relative h-[96px] rounded-xl overflow-hidden flex items-end px-3 py-2.5"
      style={{ background: `linear-gradient(135deg, hsl(${h} 40% 56%), hsl(${h + 35} 34% 40%))` }}>
      <b className="absolute right-3 top-1/2 -translate-y-1/2 font-[Manrope,var(--font-sans)] font-extrabold text-[40px] leading-none tracking-[-0.05em] text-white/30">{monoOf(b)}</b>
      <small className="relative text-caption font-bold tracking-[0.14em] uppercase text-white/90 [text-shadow:0_1px_2px_rgba(0,0,0,.25)]">{buildingName(b)}</small>
    </div>
  );
}

const DOC_ICON: Record<OwnerDoc['type'], string> = {
  statement: 'FileText', contract: 'FileSignature', invoice: 'ReceiptText', report: 'FileBarChart',
};

/** Who the portal is opened for besides the owner themself. 'viewAs': staff opening one owner's real portal from Owner
 *  B; every read names the owner (?ownerId=, finance and management only, functions/_lib/ownerScope.ts) and the summary
 *  read records the view on the owner's History. 'sample': Owner B's sample portal, the same screens fed from Demo mode
 *  for a sample owner (/api/demo/portal, functions/_lib/demoPortal.ts); its answers carry sample: true. Both read-only. */
export interface PortalSource { kind: 'viewAs' | 'sample'; ownerId: string; ownerName: string }

/** The same API path for the owner themself, for staff viewing as one, or for a sample owner. */
const pathFor = (path: string, source?: PortalSource, first = false) => {
  if (!source) return path;
  const base = source.kind === 'sample' ? path.replace(/^\/owner\//, '/demo/portal/') : path;
  const q = `ownerId=${encodeURIComponent(source.ownerId)}${first && source.kind === 'viewAs' ? '&viewAs=1' : ''}`;
  return `${base}${base.includes('?') ? '&' : '?'}${q}`;
};

export default function OwnerPortalPage({ source }: { source?: PortalSource } = {}) {
  const readOnly = !!source;
  const summary = useApi<Summary>(pathFor('/owner/summary', source, true), source ? undefined : SUMMARY);
  const trend = useApi<Trend>(pathFor('/owner/trend?months=8', source), source ? undefined : TREND);
  const health = useApi<{ issues: HealthIssue[] }>(pathFor('/owner/property-health', source), source ? undefined : HEALTH);
  const docs = useApi<{ data: OwnerDoc[] }>(pathFor('/owner/documents', source), source ? undefined : DOCS);
  const toast = useToast();
  useDisplayFont();

  const [approved, setApproved] = useState<Record<string, true>>({});
  const [approve, setApprove] = useState<HealthIssue | null>(null);
  const [showAllDone, setShowAllDone] = useState(false);
  const [showAllUnits, setShowAllUnits] = useState(false);

  const st = summary.data ?? (import.meta.env.DEV && !source ? SUMMARY : null);
  const points = trend.data?.points ?? [];
  const issues = health.data?.issues ?? [];
  const documents = docs.data?.data ?? [];

  // Optimistic overlay: an approved quote moves waiting → assigned locally.
  const rows = useMemo(
    () => issues.map(i => (approved[i.id] ? { ...i, state: 'assigned' as TaskState } : i)),
    [issues, approved],
  );

  // Unit health on a busy unit runs to dozens of jobs: open ones (and quotes to approve) always, finished ones folded.
  const openJobs = rows.filter(i => i.state !== 'resolved');
  const doneJobs = rows.filter(i => i.state === 'resolved').sort((a, b) => (b.resolvedAt ?? b.reportedAt).localeCompare(a.resolvedAt ?? a.reportedAt));
  // Documents by year, newest first; the latest year open.
  const docYears = useMemo(() => {
    const m = new Map<string, OwnerDoc[]>();
    for (const d of [...documents].sort((a, b) => b.issuedAt.localeCompare(a.issuedAt))) {
      const y = d.issuedAt.slice(0, 4) || 'Undated';
      m.set(y, [...(m.get(y) ?? []), d]);
    }
    return [...m.entries()];
  }, [documents]);

  if (!st) {
    return <div className="p-6 text-copy text-muted-ink">{summary.error ?? 'Loading your account…'}</div>;
  }
  const multiUnit = st.units.length > 1;
  const waitingQuotes = openJobs.filter(i => i.state === 'waiting' && i.quotedAmount != null);

  async function doApprove() {
    const issue = approve;
    if (!issue) return;
    setApprove(null);
    try {
      await api.post(`/maintenance/issues/${issue.id}/approve`, { approved: true, quotedAmount: issue.quotedAmount });
      setApproved(a => ({ ...a, [issue.id]: true }));
      health.reload();
      toast({ tone: 'success', title: 'Quote approved.', body: 'The Conts will schedule the work and confirm the date.' });
    } catch (e) {
      toast({ tone: 'critical', title: 'Quote was not approved.', body: errorMessage(e, 'Try again in a moment.') });
    }
  }

  function downloadStatement(id: string) {
    window.open(`/api${pathFor(`/owner/statements/${encodeURIComponent(id)}/pdf`, source)}`, '_blank', 'noopener');
  }
  async function downloadDoc(d: OwnerDoc) {
    if (d.type === 'statement') { downloadStatement(d.refId ?? d.id); return; }
    try {
      await downloadFile(`/documents/${d.id}/download`);
    } catch (e) {
      toast({ tone: 'critical', title: 'Could not download.', body: errorMessage(e, 'Try again in a moment.') });
    }
  }

  const tails = st.payout.accounts?.length
    ? st.payout.accounts.map(a => `${a.bankName ? `${a.bankName} ` : ''}····${a.last4}`).join(', ')
    : `${st.payout.bankName ?? ''}${st.payout.bankLast4 ? ` ····${st.payout.bankLast4}` : ''}`.trim();
  const payoutLine = st.payout.state === 'paid' && st.payout.paidAt
    ? `Transferred ${date(st.payout.paidAt)}${tails ? ` · ${tails}` : ''}`
    : st.payout.scheduledFor ? `Scheduled for ${date(st.payout.scheduledFor)}` : null;

  const statsCards = [
    { label: 'Occupancy', value: percent(st.stats.occupancy), note: monthLabel(st.period) },
    { label: 'Avg nightly price', value: st.stats.adr ? moneyString(st.stats.adr, 'exact') : '—', note: monthLabel(st.period) },
    { label: 'Reservations', value: count(st.stats.bookings), note: monthLabel(st.period) },
    { label: 'Guest rating', value: st.stats.rating != null ? rating(st.stats.rating) : '—', note: `${plural(st.stats.reviews, 'review')}, last 12 months` },
  ];

  return (
    <div className="flex flex-col gap-5">
      {st.sample && (
        <div role="note" data-sample-mark className="flex items-center gap-2 flex-wrap rounded-card border border-solid border-info-line bg-info-bg px-4 py-2.5 text-meta text-ink">
          <Icon name="FlaskConical" size="sm" />
          <b>Sample data</b>
          <span className="text-muted-ink">A sample owner and sample reservations from Demo mode. Not a real owner, statement or payout.</span>
        </div>
      )}
      {/* A calm website for owners (v2 prototype, screens/portals.js): display title, then their units as cards. */}
      {/* On a phone the money comes first (order-*): payout, a quote waiting for them, then their units. */}
      <header className="flex flex-col gap-1 max-md:order-3">
        <span className="ds-eyebrow">Owner portal</span>
        <h1 className="m-0 font-[Manrope,var(--font-sans)] font-extrabold text-[40px] max-[760px]:text-[26px] leading-[1.08] tracking-[-0.035em] text-ink">Your units</h1>
        <span className="text-heading text-ink-2">{st.units.length ? `${plural(st.units.length, 'unit')} managed by The Conts` : 'No units are on your account yet.'}</span>
      </header>
      {st.units.length > 0 && (
        <div className="grid gap-3 max-md:gap-2 max-md:order-4 [grid-template-columns:repeat(auto-fill,minmax(min(240px,100%),1fr))]">
          {st.units.map((u, i) => {
            const card = (
              <>
                <span className="max-md:hidden"><UnitPhoto label={u.label} /></span>
                <span className="px-1.5 pb-1 max-md:py-2 text-copy font-semibold text-ink [overflow-wrap:anywhere]">{buildingName(u.label)}</span>
              </>
            );
            const folded = i >= UNITS_SHOWN && !showAllUnits && 'max-md:hidden';
            // The owner has no unit page of their own, so for them a unit is a name, not a link.
            return !source || st.sample
              ? <div key={u.id} className={cx(CARD, 'p-2 flex flex-col gap-2.5 min-w-0', folded)}>{card}</div>
              : <Link key={u.id} to={`/properties/units/${encodeURIComponent(u.id)}`} className={cx(CARD, 'p-2 flex flex-col gap-2.5 min-w-0 no-underline hover:border-line', folded)}>{card}</Link>;
          })}
          {st.units.length > UNITS_SHOWN && (
            <Button variant="secondary" size="touch" className="md:!hidden" onClick={() => setShowAllUnits(v => !v)}>
              {showAllUnits ? 'Show fewer units' : `Show all ${st.units.length} units`}
            </Button>
          )}
        </div>
      )}

      {waitingQuotes.length > 0 && !readOnly && (
        <section className={cx(CARD, 'md:hidden max-md:order-2 p-4 flex flex-col gap-2')}>
          <b className="text-heading">Waiting for your approval</b>
          {waitingQuotes.map(i => (
            <div key={i.id} className="flex flex-col gap-1">
              <span className="text-copy font-medium">{i.title} · {moneyString(i.quotedAmount ?? 0, 'exact')}</span>
              <span className="text-meta text-muted-ink">{buildingName(i.unitLabel)}</span>
              <Button variant="brand" size="touch" onClick={() => setApprove(i)}>Approve quote</Button>
            </div>
          ))}
        </section>
      )}

      {/* Statement summary — the gross → fees → expenses → net chain. Owners see only Final owner statements
          (the API sends no other); should a draft ever arrive, its figures are not shown. */}
      {!st.isFinal ? (
        <section className={cx(CARD, 'p-6 flex items-center gap-3 max-md:order-1')}>
          <Icon name="Hourglass" size="base" color="var(--color-gold-ink)" />
          <span className="flex flex-col gap-0.5"><b className="text-heading">Your {monthLabel(st.period)} owner statement is being prepared.</b><span className="text-copy text-muted-ink">It appears here as soon as it is Final.</span></span>
        </section>
      ) : (
      <section className="max-md:order-1 relative text-white rounded-[18px] p-5 sm:p-7 flex justify-between gap-6 flex-wrap overflow-hidden border border-solid border-transparent [:root[data-theme=theconts-dark]_&]:border-line [:root[data-theme=dark]_&]:border-line [background:radial-gradient(circle_at_100%_0,rgba(200,164,106,.22),transparent_320px),var(--color-black)]">
        <div className="flex flex-col gap-2.5 min-w-[220px]">
          <Eyebrow className="text-gold!">Net Payout to Owner · {monthLabel(st.period)}</Eyebrow>
          <MoneyText sen={st.payout.amount} mode="exact" className="font-[Manrope,var(--font-sans)] font-extrabold text-[56px] max-[760px]:text-[40px] leading-none tracking-[-0.045em] text-white [overflow-wrap:anywhere]" />
          <div className="flex items-center gap-2 flex-wrap">
            <StatusBadge entity="payout" value={st.payout.state} size="sm" />
            {payoutLine && <span className="text-meta text-[var(--color-text-on-dark)]">{payoutLine}</span>}
          </div>
          <Button variant="brand" size="touch" className="md:!hidden" style={{ color: 'var(--color-gold)' }}
            icon={<Icon name="Download" size="sm" />} onClick={() => downloadStatement(st.statementId)}>
            Download statement (PDF)
          </Button>
          <span className="mt-1 text-meta text-[var(--color-text-on-dark-muted)]">Final owner statement.</span>
        </div>

        <div className="flex flex-col gap-3 min-w-[min(260px,100%)] flex-1">
          <Eyebrow className="text-[var(--color-text-on-dark-muted)]!">Gross to net</Eyebrow>
          {st.grossToNet.map(l => {
            const strong = l.type === 'net';
            return (
              <div key={l.label} className="flex justify-between gap-3.5 pb-2 [border-bottom:1px_solid_var(--color-charcoal)]">
                <span className={cx('text-copy', strong ? 'text-white font-semibold' : 'text-[var(--color-text-on-dark)] font-normal')}>
                  {l.label}
                  {l.reference && <span className="text-[var(--color-text-on-dark-muted)]"> · {l.reference}</span>}
                </span>
                <MoneyText sen={l.amount} mode="exact" className={cx('text-copy', strong ? 'font-semibold text-gold' : 'font-medium text-white')} />
              </div>
            );
          })}
          <span className="text-meta text-[var(--color-text-on-dark-muted)] text-pretty">Gross Income is the total before the operator's share and deductions.</span>
          <Button variant="brand" size="md" className="self-start mt-1 max-md:!hidden" style={{ color: 'var(--color-gold)' }}
            icon={<Icon name="Download" size="sm" />} onClick={() => downloadStatement(st.statementId)}>
            Download statement
          </Button>
        </div>
      </section>
      )}

      {/* Report drill-down — combined statement → per-unit → per-line */}
      {st.statementId && st.isFinal && <div className="contents max-md:[&>*]:order-5"><StatementBreakdown statementId={st.statementId} source={source} /></div>}

      {/* Performance stats */}
      <div className="max-md:order-6 min-w-0">
        <StatRow cols={4}>
          {statsCards.map(s => <StatTile key={s.label} label={s.label} value={s.value} hint={s.note} />)}
        </StatRow>
      </div>

      <div className="max-md:order-7 grid gap-5 [grid-template-columns:repeat(auto-fit,minmax(min(300px,100%),1fr))]">
        {/* Earnings trend — inline SVG */}
        <section className={cx(CARD, 'p-5 flex flex-col gap-1')}>
          <span className="text-heading font-semibold tracking-[-0.01em]">Earnings over time</span>
          <span className="text-meta text-muted-ink">
            Net Payout to Owner, RM · {trend.data ? `last ${trend.data.months} months · ` : ''}{trend.data?.unitLabel ? buildingName(trend.data.unitLabel) : st.unitsLabel}
          </span>
          {points.length ? <TrendChart points={points} /> : !trend.data ? null : (
            <EmptyState bare icon="ChartLine" title="No earnings yet" body="Earnings appear after your first statement." />
          )}
        </section>

        {/* Property health */}
        <section className={cx(CARD, 'overflow-hidden flex flex-col')}>
          <div className="px-5 py-4 text-heading font-semibold tracking-[-0.01em] [border-bottom:1px_solid_var(--color-line-soft)]">Unit health</div>
          {health.data && rows.length === 0 && <EmptyState bare icon="Wrench" title="No maintenance on your units" body="Repairs and quotes that need your approval appear here." />}
          {[...openJobs, ...(showAllDone ? doneJobs : doneJobs.slice(0, DONE_SHOWN))].map(i => {
            const v = TASK[i.state];
            const waiting = i.state === 'waiting' && i.quotedAmount != null;
            return (
              <div key={i.id} className="px-5 py-3 [border-bottom:1px_solid_var(--color-line-soft)] flex flex-col gap-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <StatusBadge label={v.label} tone={v.tone} size="sm" />
                  <span className="text-copy font-medium">{i.title}</span>
                </div>
                <span className="text-meta text-muted-ink text-pretty">{issueLine(i, multiUnit)}</span>
                {waiting && !readOnly && (
                  <Button variant="brand" size="md" className="self-start mt-1" onClick={() => setApprove(i)}>
                    Approve quote
                  </Button>
                )}
              </div>
            );
          })}
          {doneJobs.length > DONE_SHOWN && (
            <button type="button" onClick={() => setShowAllDone(v => !v)}
              className="px-5 py-3 min-h-11 text-left bg-transparent border-none cursor-pointer font-sans text-meta font-semibold text-gold-ink">
              {showAllDone ? 'Show fewer finished jobs' : `Show ${doneJobs.length - DONE_SHOWN} more finished ${doneJobs.length - DONE_SHOWN === 1 ? 'job' : 'jobs'}`}
            </button>
          )}
        </section>
      </div>

      {/* Documents */}
      <section className={cx(CARD, 'overflow-hidden max-md:order-8')}>
        <div className="px-5 py-4 text-heading font-semibold tracking-[-0.01em] [border-bottom:1px_solid_var(--color-line-soft)]">Documents</div>
        {docs.data && documents.length === 0 && <EmptyState bare icon="FileText" title="No documents yet" body="Your statements and contract will appear here." />}
        {docYears.map(([year, list], yi) => (
          <details key={year} open={yi === 0} className="[&[open]>summary_.chev]:rotate-90 [border-bottom:1px_solid_var(--color-line-soft)] last:border-b-0">
            <summary className="list-none cursor-pointer px-5 py-3 min-h-11 flex items-center gap-2 bg-page text-meta font-semibold text-ink [&::-webkit-details-marker]:hidden">
              <span className="chev inline-flex transition-transform"><Icon name="ChevronRight" size="sm" /></span>
              <span className="flex-1">{year}</span>
              <span className="font-normal text-muted-ink">{plural(list.length, 'document')}</span>
            </summary>
            {list.map(d => (
              <div key={d.id} className="px-5 py-3 [border-top:1px_solid_var(--color-line-soft)] flex items-center gap-3.5">
                <span className="w-[34px] h-[34px] flex-none grid place-items-center rounded-control bg-muted text-[var(--color-ink-2)]">
                  <Icon name={DOC_ICON[d.type]} size="sm" />
                </span>
                <div className="flex flex-col gap-px min-w-0 flex-1">
                  <span className="text-copy font-medium [overflow-wrap:anywhere] text-pretty">{d.title}</span>
                  <span className="text-meta text-muted-ink">{d.meta}</span>
                </div>
                {/* On a phone the button is the icon alone, so the title keeps the row's width. */}
                <Button size="md" variant="secondary" icon={<Icon name="Download" size="sm" />} onClick={() => downloadDoc(d)} aria-label={`Download ${d.title}`}>
                  <span className="max-sm:hidden">Download</span>
                </Button>
              </div>
            ))}
          </details>
        ))}
      </section>

      <ConfirmDialog
        busy={false}
        onClose={() => setApprove(null)}
        spec={!approve ? null : {
          title: `Approve ${moneyString(approve.quotedAmount ?? 0, 'exact')} for ${approve.title.toLowerCase()}?`,
          body: 'The Conts will schedule the work and deduct the amount from your next statement.',
          meta: [`Quoted ${date(approve.reportedAt)}`, approve.vendorName && `by ${approve.vendorName}`, buildingName(approve.unitLabel)].filter(Boolean).join(' · '),
          confirmLabel: 'Approve quote', busyLabel: 'Approving…', onConfirm: doApprove,
        }}
      />
    </div>
  );
}

/**
 * Report drill-down. The owner sees the combined net at the top (the hero), then can
 * drill into each unit and, within a unit, into every gross / fee / expense / adjustment
 * line. Single-unit owners see their one unit expanded; multi-unit owners tap a unit to
 * open it. A vertical stack, so it reads the same on a phone as on the desktop.
 */
function StatementBreakdown({ statementId, source }: { statementId: string; source?: PortalSource }) {
  const { data } = useApi<StatementDetail>(pathFor(`/owner/statements/${encodeURIComponent(statementId)}`, source), source ? undefined : BREAKDOWN);
  const [openUnit, setOpenUnit] = useState<string | null>(null);
  if (!data || data.units.length === 0) return null;
  const multi = data.units.length > 1;

  return (
    <section className={cx(CARD, 'overflow-hidden')}>
      <div className="px-5 py-4 flex items-center justify-between gap-3 flex-wrap [border-bottom:1px_solid_var(--color-line-soft)]">
        <span className="text-heading font-semibold tracking-[-0.01em]">Statement breakdown</span>
        <span className="text-meta text-muted-ink">
          {monthLabel(data.period)} · {multi ? plural(data.units.length, 'unit') : data.unitsLabel}
        </span>
      </div>

      {data.units.map(u => {
        const open = multi ? openUnit === u.id : true;
        const shortLabel = u.label.split(' ').pop() ?? u.label;
        return (
          <div key={u.id} className="[border-bottom:1px_solid_var(--color-line-soft)] last:border-b-0">
            {multi && (
              <button
                onClick={() => setOpenUnit(o => (o === u.id ? null : u.id))}
                aria-expanded={open}
                className="w-full min-h-[48px] flex items-center justify-between gap-3 px-5 py-3.5 bg-transparent border-none cursor-pointer text-left font-sans text-ink"
              >
                <span className="flex items-center gap-2 min-w-0">
                  <Icon name={open ? 'ChevronDown' : 'ChevronRight'} size="sm" color="var(--color-muted-ink)" />
                  <span className="text-copy font-medium whitespace-nowrap overflow-hidden text-ellipsis">{buildingName(u.label)}</span>
                </span>
                <MoneyText sen={u.net} mode="exact" strong className="text-copy" />
              </button>
            )}

            {open && (
              <div className={multi ? 'px-5 pb-4 pt-0' : 'px-5 py-4'}>
                {!multi && <div className="text-copy font-medium mb-2.5">{buildingName(u.label)}</div>}
                <div className="flex flex-col">
                  {u.lines.map((l, i) => (
                    <div key={i} className="flex items-center justify-between gap-3 py-2 [border-bottom:1px_solid_var(--color-line-soft)]">
                      <span className="text-copy text-muted-ink text-pretty">
                        {l.label}
                        {l.reference && <span className="text-faint"> · {l.reference}</span>}
                        {l.receipt && <> · <a href={`/api/documents/${encodeURIComponent(l.receipt.id)}/download`} download={window.Capacitor ? '' : undefined} target="_blank" rel="noopener" title={l.receipt.name} className="text-ink underline underline-offset-2">View receipt</a></>}
                      </span>
                      <MoneyText sen={l.amount} mode="exact" className={cx('text-copy', l.type === 'gross' ? 'text-ink font-medium' : 'text-muted-ink')} />
                    </div>
                  ))}
                  <div className="flex items-center justify-between gap-3 pt-3">
                    <span className="text-copy font-semibold">Net Payout to Owner · {shortLabel}</span>
                    <MoneyText sen={u.net} mode="exact" strong className="text-copy text-gold-ink" />
                  </div>
                </div>
              </div>
            )}
          </div>
        );
      })}
    </section>
  );
}

/** Owner-safe, factual language only — no internal shorthand (guide 15.2). */
function issueLine(i: HealthIssue, showUnit: boolean): string {
  const where = showUnit ? `${buildingName(i.unitLabel)}. ` : '';
  if (i.state === 'waiting') {
    return `${where}Quoted ${i.quotedAmount != null ? moneyString(i.quotedAmount, 'exact') : ''}${i.vendorName ? ` by ${i.vendorName}` : ''} on ${date(i.reportedAt)}. Your approval is needed.`;
  }
  if (i.state === 'resolved') {
    const cost = i.chargeTo === 'owner' && i.finalAmount
      ? ` ${moneyString(i.finalAmount, 'exact')} on your statement.`
      : i.chargeTo === 'warranty' ? ' Covered under warranty.' : '';
    return `${where}Completed ${date(i.resolvedAt ?? i.reportedAt)}.${cost}`;
  }
  return `${where}${i.detail ?? 'Reported'} ${date(i.reportedAt)}.`;
}

/** Net-payout trend. Uniform-scaled SVG so the gold stroke never distorts. */
function TrendChart({ points }: { points: TrendPoint[] }) {
  // Drawn at the box's real width, so 11px text stays 11px on a phone instead of shrinking with the drawing.
  const box = useRef<HTMLDivElement>(null);
  const [W, setW] = useState(640);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const fit = () => setW(Math.max(240, Math.round(el.clientWidth)));
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const H = 172, padX = 12, padTop = 20, padBottom = 34;
  // A month label needs about 56px; on a narrow screen every other one is shown, always keeping the latest.
  const every = W / Math.max(1, points.length) < 56 ? 2 : 1;
  const vals = points.map(p => p.netPayout);
  const max = Math.max(...vals), min = Math.min(...vals);
  const span = Math.max(1, max - min);
  const innerW = W - padX * 2;
  const x = (i: number) => padX + (points.length === 1 ? innerW / 2 : (i / (points.length - 1)) * innerW);
  const y = (v: number) => padTop + (1 - (v - min) / span) * (H - padTop - padBottom);
  const baseY = H - padBottom;

  const line = points.map((p, i) => `${i === 0 ? 'M' : 'L'}${x(i).toFixed(1)},${y(p.netPayout).toFixed(1)}`).join(' ');
  const area = `${line} L${x(points.length - 1).toFixed(1)},${baseY} L${x(0).toFixed(1)},${baseY} Z`;
  const last = points[points.length - 1];
  const lastX = x(points.length - 1), lastY = y(last.netPayout);
  const desc = points.map(p => `${monthLabel(p.period)} ${moneyString(p.netPayout, 'exact')}`).join(', ');

  return (
    <div ref={box} className="mt-1.5 min-w-0">
    <svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} className="block max-w-full" role="img" aria-label={`Net Payout to Owner by month: ${desc}`}>
      <defs>
        <linearGradient id="owner-trend-fill" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={color.gold} stopOpacity="0.24" />
          <stop offset="100%" stopColor={color.gold} stopOpacity="0" />
        </linearGradient>
      </defs>
      <line x1={padX} y1={baseY} x2={W - padX} y2={baseY} stroke={color.borderMuted} strokeWidth="1" />
      <path d={area} fill="url(#owner-trend-fill)" />
      <path d={line} fill="none" stroke={color.gold} strokeWidth="2.5" strokeLinejoin="round" strokeLinecap="round" />
      <circle cx={lastX} cy={lastY} r="4.5" fill={color.gold} stroke={color.card} strokeWidth="2" />
      <text x={lastX} y={Math.max(14, lastY - 12)} textAnchor="end" fontSize="12" fontWeight="600" fill={color.goldInk}>{moneyString(last.netPayout, 'exact')}</text>
      {points.map((p, i) => (points.length - 1 - i) % every === 0 && (
        <text key={p.period} x={x(i)} y={H - 12} textAnchor={i === 0 ? 'start' : i === points.length - 1 ? 'end' : 'middle'} fontSize="11" fill={color.textMuted}>{monthLabel(p.period)}</text>
      ))}
    </svg>
    </div>
  );
}
