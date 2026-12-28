import { Link } from 'react-router-dom';
import { fmtDateTime } from '@2990s/shared';
import { Section } from '../../components/DetailLayout';
import { useStaffLookup } from '../../hooks/useStaffLookup';
import { TonedPill } from '../../vendor/scm/components/StatusPill';
import type { AmendmentHistoryRow } from '../../vendor/scm/lib/amendment-history-rows';

const MISSING_VALUE = '-';

export function AmendmentHistorySection({
  rows,
  isLoading,
  error,
  contextHeading = 'Desk',
}: {
  rows: readonly AmendmentHistoryRow[];
  isLoading: boolean;
  error: unknown;
  contextHeading?: string;
}) {
  const { actorNameOf } = useStaffLookup();
  const hasRows = rows.length > 0;
  const title = hasRows && !isLoading && !error ? `Variation orders · ${rows.length}` : 'Variation orders';

  if (isLoading) return <Section title={title}><p className="text-[13px] text-ink-muted">Loading amendments…</p></Section>;
  if (error) {
    return (
      <Section title={title}>
        <p role="alert" className="text-[13px] text-danger">Could not load amendments. Reload the page to try again.</p>
      </Section>
    );
  }
  if (!hasRows) return <Section title={title}><p className="text-[13px] text-ink-muted">No amendments on this order.</p></Section>;

  return (
    <Section title={title} dense>
      <ul className="flex min-w-0 flex-col gap-2 md:hidden">
        {rows.map((row) => (
          <li key={row.id}>
            <Link
              to={row.detailPath}
              className="flex min-h-11 flex-col gap-1 rounded-lg border border-border-subtle px-3 py-2.5 text-[13px] text-ink"
            >
              <span className="flex items-center justify-between gap-2">
                <span className="min-w-0 font-semibold tabular-nums [overflow-wrap:anywhere]">
                  {row.amendmentNo}
                  {row.context ? ` · ${row.context}` : ''}
                </span>
                <TonedPill label={row.statusLabel} tone={row.statusTone} />
              </span>
              <span className="line-clamp-2 [overflow-wrap:anywhere]">{row.reason ?? MISSING_VALUE}</span>
              <span className="text-[12px] text-ink-muted">
                {actorNameOf(row.requestedByStaffId, MISSING_VALUE)} · {row.raisedAt ? fmtDateTime(row.raisedAt) : MISSING_VALUE}
              </span>
            </Link>
          </li>
        ))}
      </ul>
      <div className="hidden overflow-x-auto md:block">
        <table className="w-full border-collapse text-[13px]">
          <thead>
            <tr className="border-b border-border-subtle text-left text-[12px] font-semibold text-ink-muted">
              <th className="whitespace-nowrap px-3 py-1.5">No.</th>
              <th className="whitespace-nowrap px-3 py-1.5">Raised</th>
              <th className="whitespace-nowrap px-3 py-1.5">Raised by</th>
              <th className="whitespace-nowrap px-3 py-1.5">{contextHeading}</th>
              <th className="whitespace-nowrap px-3 py-1.5">Reason</th>
              <th className="whitespace-nowrap px-3 py-1.5">Status</th>
              <th className="whitespace-nowrap px-3 py-1.5" />
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id} className="border-b border-border-subtle align-top last:border-b-0">
                <td className="whitespace-nowrap px-3 py-2 font-semibold tabular-nums text-ink">{row.amendmentNo}</td>
                <td className="whitespace-nowrap px-3 py-2 tabular-nums text-ink-muted">
                  {row.raisedAt ? fmtDateTime(row.raisedAt) : MISSING_VALUE}
                </td>
                <td className="px-3 py-2 text-ink">{actorNameOf(row.requestedByStaffId, MISSING_VALUE)}</td>
                <td className="px-3 py-2 text-ink">{row.context ?? MISSING_VALUE}</td>
                <td className="max-w-[340px] px-3 py-2 text-ink">{row.reason ?? MISSING_VALUE}</td>
                <td className="px-3 py-2">
                  <TonedPill label={row.statusLabel} tone={row.statusTone} />
                </td>
                <td className="px-3 py-0">
                  <Link
                    to={row.detailPath}
                    className="inline-flex min-h-11 min-w-11 items-center font-semibold text-primary hover:underline"
                  >
                    Open
                  </Link>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Section>
  );
}
