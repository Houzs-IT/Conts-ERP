import type { ReactNode } from 'react';
import { Button } from '../../../components/Button';
import { Select } from '../../../components/Select';
import { StatusBadge } from '../../../components/StatusBadge';
import { dateTime, monthLabel } from '../../../lib/format';
import type { OfficeKpiPayload } from '../../../lib/cleanerKpi';

function approveBlockedReason(payload: OfficeKpiPayload): string | null {
  if (!payload.hasMonthEnded) return 'Opens after month end.';
  return payload.reviews.length ? null : 'No reviews yet.';
}

function ApprovalControls({ payload, isBusy, onApprove, onReopen }: {
  payload: OfficeKpiPayload; isBusy: boolean; onApprove: () => void; onReopen: () => void;
}) {
  const blockedReason = approveBlockedReason(payload);
  if (payload.approval) {
    return (
      <>
        <span className="flex flex-wrap items-center gap-2 text-meta text-muted-ink">
          <StatusBadge tone="success" label="Approved" />by {payload.approval.approvedBy} on {dateTime(payload.approval.approvedAt)}
        </span>
        {payload.canApprove && <Button className="max-md:!h-11" loading={isBusy} onClick={onReopen}>Reopen</Button>}
      </>
    );
  }
  if (!payload.canApprove) return null;
  return (
    <>
      <Button className="max-md:!h-11" loading={isBusy} disabled={blockedReason !== null} disabledReason={blockedReason ?? undefined} onClick={onApprove}>Approve month</Button>
      {blockedReason && <span className="text-meta text-muted-ink">{blockedReason}</span>}
    </>
  );
}

export function KpiHeader({ payload, viewSwitch, isBusy, failure, onMonth, onApprove, onReopen }: {
  payload: OfficeKpiPayload;
  viewSwitch: ReactNode;
  isBusy: boolean;
  failure: string | null;
  onMonth: (month: string) => void;
  onApprove: () => void;
  onReopen: () => void;
}) {
  const months = [...new Set([payload.month, ...payload.months])].sort().reverse();
  return (
    <div data-live className="flex flex-wrap items-center gap-2 min-w-0">
      {viewSwitch}
      <Select label="Month" size="lg" value={payload.month} onChange={onMonth}
        options={months.map(month => ({ value: month, label: monthLabel(month, { long: true }) }))} />
      <span className="flex-1" />
      <ApprovalControls payload={payload} isBusy={isBusy} onApprove={onApprove} onReopen={onReopen} />
      {failure && <span role="alert" className="text-meta text-danger">{failure}</span>}
    </div>
  );
}
