import { useMemo, useState } from 'react';
import PageHeader from '../components/PageHeader';
import { Button } from '../components/Button';
import Icon from '../components/Icon';
import { useApi } from '../lib/useApi';
import { count, dateTime, relative } from '../lib/format';
import { DataTable, type Column } from '../components/DataTable';
import { cx } from '../lib/design-tokens';
import { Segmented } from '../components/Metric';
import { ACTION } from '../components/RecordHistory';
import { feedPhrase } from '../lib/auditFeedWords';
import { ROLE_LABEL } from '../lib/vocabulary';

// Who changed what, across the whole system: a range, a "sensitive only" switch, and a row that opens to its before and
// after. It was the lower half of System health until that moved to IT Support (1 Jan 2027).

type Detail = Record<string, unknown> | null;
interface AuditRow { id: number; created_at: string; actor_label: string; action: string; entity_type: string; entity_id: string; before: Detail; after: Detail }
interface AuditFeed { total: number; data: AuditRow[]; names?: Record<string, string>; summary: { byAction: { action: string; n: number }[]; byResource: { resource: string; n: number }[] } }

type Range = '24h' | '7d' | '30d' | '90d';
const RANGES: Range[] = ['24h', '7d', '30d', '90d'];
const words = (s: string) => s.replace(/[._]/g, ' ');
const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const known = (action: string): string | undefined => ACTION[action];

/** A feed row's record by the name people know it by, never by its id (W8-29). */
const nameOf = (r: AuditRow, names: Record<string, string>): string | null =>
  names[`${r.entity_type}:${r.entity_id}`] ?? (r.entity_type === 'role_access' ? ROLE_LABEL[r.entity_id] ?? null : null);
/** The rest of the row's sentence after the person: "invited W8 Walk Test". */
const said = (r: AuditRow, names: Record<string, string>) => feedPhrase(r.action, nameOf(r, names), known);

function Breakdown({ title, items }: { title: string; items: { label: string; count: number }[] }) {
  const max = Math.max(1, ...items.map(i => i.count));
  return (
    <div className="rounded-card border border-solid border-line-soft p-3">
      <div className="mb-2 text-caption font-semibold uppercase tracking-[0.06em] text-muted-ink">{title}</div>
      <div className="flex flex-col gap-1.5">
        {items.map(i => (
          <div key={i.label} className="flex items-center gap-2 text-meta">
            <span className="w-[42%] truncate" title={i.label}>{i.label}</span>
            <span className="h-1.5 flex-1 rounded-full bg-muted overflow-hidden"><span className="block h-full rounded-full bg-gold" style={{ width: `${(i.count / max) * 100}%` }} /></span>
            <span className="w-8 text-right [font-variant-numeric:tabular-nums] text-muted-ink">{i.count}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

/** What an audit entry changed: each field's value before and after. */
function AuditDiff({ before, after }: { before: Detail; after: Detail }) {
  if (!before && !after) return <div className="py-2 text-meta text-muted-ink">No before/after detail was recorded for this entry.</div>;
  const keys = Array.from(new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})])).sort();
  // Codes such as operations_staff or builtIn read as words; a timestamp reads as a date. Free text is shown as typed.
  const show = (v: unknown) => (v === undefined ? '—' : v === null ? 'empty' : typeof v === 'boolean' ? (v ? 'Yes' : 'No')
    : typeof v === 'object' ? JSON.stringify(v)
    : typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(v) ? dateTime(v)
    : typeof v === 'string' && /^[a-z]+(_[a-z]+)+$/.test(v) ? v.replace(/_/g, ' ')
    : String(v));
  const label = (k: string) => { const w = k.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[._]/g, ' ').toLowerCase(); return w.charAt(0).toUpperCase() + w.slice(1); };
  return (
    <div className="my-1 border border-solid border-line rounded-card overflow-hidden bg-card">
      {keys.map((k, i) => {
        const b = before?.[k], a = after?.[k];
        const changed = before && after && show(b) !== show(a);
        return (
          <div key={k} className={cx('grid grid-cols-[minmax(110px,160px)_1fr] gap-3 py-2 px-3', i < keys.length - 1 && '[border-bottom:1px_solid_var(--color-line-soft)]')}>
            <span className="text-meta font-medium text-muted-ink">{label(k)}</span>
            <span className="text-meta font-mono break-all">
              {before && after ? (changed ? <>{show(b)} <span className="text-muted-ink">→</span> {show(a)}</> : show(a)) : show(a ?? b)}
            </span>
          </div>
        );
      })}
    </div>
  );
}

export default function HistoryPage() {
  const [range, setRange] = useState<Range>('7d');
  const [sensitiveOnly, setSensitiveOnly] = useState(false);
  const [limit, setLimit] = useState(100);
  const [openRow, setOpenRow] = useState<number | null>(null);
  const feed = useApi<AuditFeed>(`/system/health/audit-feed?range=${range}${sensitiveOnly ? '&sensitive=1' : ''}&limit=${limit}`);
  const rows = feed.data?.data ?? [];
  const names = useMemo(() => feed.data?.names ?? {}, [feed.data]);
  const columns = useMemo(() => auditColumns(names), [names]);
  const open = rows.find(r => r.id === openRow) ?? null;

  return (
    <>
      <PageHeader title="History" sub="Who changed what, and when, in The Conts ERP. Open a row to see it before and after."
        actions={<Button size="sm" variant="secondary" icon={<Icon name="RefreshCw" size="sm" />} loading={feed.loading && !!feed.data} onClick={feed.reload}>Refresh</Button>} />

      <DataTable<AuditRow> id="health.audit" urlPrefix="audit." columns={columns}
        rows={feed.data ? rows : null} rowKey={r => String(r.id)} loading={feed.loading} error={feed.error} onRetry={feed.reload}
        onRowClick={r => setOpenRow(openRow === r.id ? null : r.id)} rowTone={r => (r.id === openRow ? 'gold' : null)}
        noun={['event', 'events']} exportName={`audit-${range}${sensitiveOnly ? '-sensitive' : ''}`} selectionKey={`${range}|${sensitiveOnly}`}
        renderCard={r => <AuditCard r={r} names={names} />}
        filtered={sensitiveOnly} onClearFilters={() => { setSensitiveOnly(false); setLimit(100); }}
        empty={{ title: `No events in the last ${range}.`, icon: 'ClipboardCheck' }}
        header={
          <div className="pt-5 px-[22px] max-md:px-4 pb-3 flex flex-col gap-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="text-heading font-semibold tracking-[-0.01em] text-ink">Recent changes</div>
              <div className="flex items-center gap-2 flex-wrap">
                <button type="button" onClick={() => { setSensitiveOnly(v => !v); setLimit(100); }} title="Only accounts and passwords, settings, payouts, deletions and failures"
                  className={cx('inline-flex h-9 items-center gap-1.5 rounded-control border border-solid px-3 text-copy font-medium cursor-pointer [font-family:inherit]',
                    sensitiveOnly ? 'border-warning-line bg-warning-bg text-warning' : 'border-line bg-card text-muted-ink')}>
                  <Icon name="ShieldAlert" size="sm" /> Sensitive only
                </button>
                <Segmented<Range> label="Range" value={range} onChange={r => { setRange(r); setLimit(100); }}
                  options={RANGES.map(r => ({ key: r, label: r }))} />
              </div>
            </div>
            {(feed.data?.summary.byAction.length ?? 0) > 0 && (
              <div className="grid gap-3 [grid-template-columns:repeat(auto-fit,minmax(280px,1fr))]">
                <Breakdown title="By action" items={feed.data!.summary.byAction.map(a => ({ label: capital(feedPhrase(a.action, null, known)), count: a.n }))} />
                <Breakdown title="By resource" items={feed.data!.summary.byResource.map(a => ({ label: words(a.resource), count: a.n }))} />
              </div>
            )}
          </div>
        }
        above={open && (
          <div className="px-[22px] max-md:px-4 py-3 bg-page [border-bottom:1px_solid_var(--color-line-soft)]">
            <div className="flex items-center justify-between gap-3">
              <span className="text-meta text-muted-ink">
                <span className="font-semibold text-ink">{open.actor_label || 'System'} {said(open, names)}</span> · {dateTime(open.created_at)}
              </span>
              <Button size="sm" variant="tertiary" icon={<Icon name="X" size="sm" />} onClick={() => setOpenRow(null)}>Close</Button>
            </div>
            <AuditDiff before={open.before} after={open.after} />
          </div>
        )}
        footer={rows.length > 0 && (
          <div className="py-3 px-[22px] max-md:px-4 flex flex-wrap items-center justify-between gap-3 text-meta text-muted-ink [border-top:1px_solid_var(--color-line-soft)]">
            <span>{count(rows.length)} of {count(feed.data?.total ?? rows.length)} in the last {range} loaded.</span>
            {rows.length < (feed.data?.total ?? 0) && limit < 1000 && <Button size="sm" variant="secondary" loading={feed.loading} onClick={() => setLimit(l => Math.min(1000, l + 200))}>Show more</Button>}
          </div>
        )} />
    </>
  );
}

const auditColumns = (names: Record<string, string>): Column<AuditRow>[] => [
  { key: 'when', label: 'When', type: 'datetime', value: r => r.created_at, width: 150,
    render: r => <span className="whitespace-nowrap" title={dateTime(r.created_at)}>{relative(r.created_at)}</span> },
  { key: 'who', label: 'Who', type: 'person', value: r => r.actor_label, width: 170 },
  { key: 'action', label: 'Action', value: r => said(r, names), width: 200 },
  { key: 'resource', label: 'Resource', value: r => words(r.entity_type), width: 150,
    render: r => <span className="text-muted-ink">{words(r.entity_type)}</span> },
  { key: 'record', label: 'Record', value: r => nameOf(r, names) ?? '—', hidden: true, width: 150 },
];

/** Phone audit row: who did what to which record, and when. Danger actions (delete, fail, payout, password) in red. */
const RISKY = /delete|remove|fail|payout|password|role|disable/i;
function AuditCard({ r, names }: { r: AuditRow; names: Record<string, string> }) {
  const who = r.actor_label || 'System';
  const ini = who.split(/\s+/).map(p => p[0]).join('').slice(0, 2).toUpperCase();
  const risky = RISKY.test(r.action);
  return (
    <span className="flex items-start gap-3">
      <span className={cx('w-9 h-9 flex-none rounded-full grid place-items-center text-meta font-semibold', who === 'System' ? 'bg-muted text-muted-ink' : 'bg-black text-gold')}>{ini || 'S'}</span>
      <span className="flex-1 min-w-0 flex flex-col gap-0.5">
        <span className="text-copy"><b className="font-semibold">{who}</b> <span className={risky ? 'text-danger' : 'text-ink'}>{said(r, names)}</span></span>
        <span className="text-meta text-muted-ink truncate">{words(r.entity_type)}</span>
      </span>
      <span className="flex-none text-meta text-muted-ink whitespace-nowrap" title={dateTime(r.created_at)}>{relative(r.created_at)}</span>
    </span>
  );
}
