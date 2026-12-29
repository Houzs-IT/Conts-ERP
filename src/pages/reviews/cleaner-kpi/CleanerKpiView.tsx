import { useState } from 'react';
import { useDemoOn } from '../../../components/demo/DemoRecords';
import { useConfirm } from '../../../components/ConfirmDialog';
import { StaleBanner, TableSkeleton } from '../../../components/DataState';
import { EmptyState } from '../../../components/States';
import { api } from '../../../lib/api';
import { useApi } from '../../../lib/useApi';
import { monthLabel, plural } from '../../../lib/format';
import type { KpiReview, OfficeKpiPayload } from '../../../lib/cleanerKpi';
import { useUrlState } from '../../finance/listKit';
import { AssignCleanerDialog } from './AssignCleanerDialog';
import { KpiHeader } from './KpiHeader';
import { KpiMonthBody, needsCleaner } from './KpiMonthBody';
import type { ReviewActions } from './KpiReviewList';
import { LeaveOutDialog } from './LeaveOutDialog';
import { useKpiWrite, type KpiWrite } from './useKpiWrite';

const MONTH_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;
type OpenDialog = { kind: 'assign' | 'leaveOut'; review: KpiReview } | null;

function approvalBody(payload: OfficeKpiPayload): string {
  const unmatchedCount = payload.reviews.filter(needsCleaner).length;
  const unmatchedLine = unmatchedCount
    ? `${plural(unmatchedCount, 'review still has', 'reviews still have')} no cleaner and will pay nobody.`
    : 'Every review has a cleaner.';
  return `${unmatchedLine} The month is frozen until you reopen it.`;
}

function KpiMonth({ payload, write, isRefreshing, reload }: {
  payload: OfficeKpiPayload; write: KpiWrite; isRefreshing: boolean; reload: () => void;
}) {
  const url = useUrlState();
  const demoOn = useDemoOn();
  const [confirmDialog, ask] = useConfirm();
  const [openDialog, setOpenDialog] = useState<OpenDialog>(null);

  const save = async (key: string, send: () => Promise<unknown>): Promise<void> => {
    if (await write.run(key, async () => { await send(); })) setOpenDialog(null);
    reload();
  };
  const saveReview = (review: KpiReview, change: { cleanerIds: string[] } | { leftOutReason: string | null }): Promise<void> =>
    save(review.id, () => api.patch(`/reviews/cleaner-kpi/${encodeURIComponent(review.id)}`, change));
  const setApproved = (isApproved: boolean): Promise<void> =>
    save('approval', () => api.post('/reviews/cleaner-kpi/approve', { month: payload.month, isApproved }));
  const confirmApproval = async (): Promise<void> => {
    const monthName = monthLabel(payload.month, { long: true });
    const answer = await ask({ title: `Approve ${monthName}?`, body: approvalBody(payload), confirmLabel: 'Approve month' });
    if (answer !== null) await setApproved(true);
  };
  const open = (kind: 'assign' | 'leaveOut', review: KpiReview): void => { write.clearFailure(); setOpenDialog({ kind, review }); };

  const actions: ReviewActions = {
    canEdit: payload.canEdit,
    canSeeMoney: payload.canApprove || payload.cleaners.some(cleaner => cleaner.money !== null),
    lockedReason: payload.approval ? 'This month is approved. Reopen it to change reviews.' : isRefreshing || write.busyKey ? 'Saving.' : null,
    busyKey: write.busyKey,
    failure: openDialog ? null : write.failure,
    onAssign: review => open('assign', review),
    onLeaveOut: review => open('leaveOut', review),
    onPutBack: review => void saveReview(review, { leftOutReason: null }),
  };
  const dialogFailure = write.failure?.message ?? null;
  return (
    <>
      <KpiHeader payload={payload} isBusy={write.busyKey === 'approval' || isRefreshing}
        failure={write.failure?.key === 'approval' ? write.failure.message : null} onMonth={month => { write.clearFailure(); url.set({ kpiMonth: month, kpiCleaner: null }); }}
        onApprove={() => void confirmApproval()} onReopen={() => void setApproved(false)} />
      {payload.reviews.length === 0
        ? <EmptyState title="No reviews for this month yet" icon="Sparkles" body={payload.canEdit && !demoOn ? 'Use Upload Airbnb reviews at the top of this page.' : undefined} />
        : <KpiMonthBody payload={payload} actions={actions} />}
      {openDialog?.kind === 'assign' && (
        <AssignCleanerDialog review={openDialog.review} cleanerOptions={payload.cleanerOptions} isSaving={write.busyKey !== null} failure={dialogFailure}
          onClose={() => setOpenDialog(null)} onSave={cleanerIds => void saveReview(openDialog.review, { cleanerIds })} />
      )}
      {openDialog?.kind === 'leaveOut' && (
        <LeaveOutDialog isSaving={write.busyKey !== null} failure={dialogFailure} onClose={() => setOpenDialog(null)}
          onSave={leftOutReason => void saveReview(openDialog.review, { leftOutReason })} />
      )}
      {confirmDialog}
    </>
  );
}

export function CleanerKpiView() {
  const url = useUrlState();
  const requestedMonth = MONTH_PATTERN.test(url.get('kpiMonth')) ? url.get('kpiMonth') : '';
  const { data: answered, loading, error, reload } = useApi<OfficeKpiPayload>(`/reviews/cleaner-kpi${requestedMonth ? `?month=${requestedMonth}` : ''}`);
  const payload = answered && (!requestedMonth || answered.month === requestedMonth) ? answered : null;
  const write = useKpiWrite();
  return (
    <>
      {error && payload && <StaleBanner message={`Showing the last figures we have. ${error}`} onRetry={reload} />}
      {!payload && error && <EmptyState title="Cleaner KPI could not load" body={error} icon="CloudOff" forceAction action={{ label: 'Try again', onClick: reload }} />}
      {!payload && !error && <TableSkeleton />}
      {payload && <KpiMonth key={payload.month} payload={payload} write={write} isRefreshing={loading} reload={reload} />}
    </>
  );
}
