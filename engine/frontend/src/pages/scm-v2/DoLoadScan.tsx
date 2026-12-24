import { useMemo, useState } from 'react';
import { useSearchParams, Link } from 'react-router-dom';
import { CheckCircle2, PackageCheck, XCircle, PauseCircle, Loader2 } from 'lucide-react';
import { Button } from '@2990s/design-system';
import {
  useMfgDeliveryOrderDetail,
  useUpdateMfgDeliveryOrderStatus,
} from '../../vendor/scm/lib/delivery-order-queries';
import { PageHeader } from '../../components/Layout';
import {
  doScanStep,
  doScanBlockReason,
  doScanConfirmation,
  type DoScanStep,
} from '../../vendor/scm/lib/do-next-step';

export const DoLoadScan = () => {
  const [params] = useSearchParams();
  const id = params.get('id');
  const detailQ = useMfgDeliveryOrderDetail(id);
  const updateStatus = useUpdateMfgDeliveryOrderStatus();
  const [written, setWritten] = useState<DoScanStep['status'] | null>(null);

  const doRow = detailQ.data?.deliveryOrder as
    | {
        id: string; do_number: string; debtor_name: string | null; status: string | null;
        city: string | null; state: string | null; on_hold?: boolean | null;
      }
    | undefined;
  const lineCount = detailQ.data?.items.length ?? 0;

  const onHold = doRow?.on_hold ?? null;
  const step = doRow ? doScanStep(doRow.status, onHold) : null;
  const blockReason = doRow ? doScanBlockReason(doRow.status, onHold) : null;

  const verdict = useMemo(() => {
    if (!id) return { tone: 'warn' as const, title: 'No delivery order in this link', body: 'The QR did not carry a delivery order. Re-print the DO and scan the code on the new copy.' };
    if (detailQ.isLoading) return null;
    if (detailQ.isError || !doRow) return { tone: 'warn' as const, title: 'Delivery order not found', body: 'This link does not match a delivery order in the company you are signed into. Check the company switcher, or re-print the DO.' };
    if (written) return { tone: 'ok' as const, title: `${doRow.do_number} updated`, body: doScanConfirmation(written) };
    if (blockReason) {
      const tone = onHold === true ? ('hold' as const) : ('warn' as const);
      return { tone, title: `${doRow.do_number}`, body: blockReason };
    }
    return null;
  }, [id, detailQ.isLoading, detailQ.isError, doRow, written, blockReason, onHold]);

  return (
    <div className="mx-auto w-full max-w-md space-y-4 p-4">
      <PageHeader eyebrow="Delivery" title="Scan delivery order" />
      {detailQ.isLoading && (
        <div className="flex items-center gap-2 rounded-md border border-line bg-surface px-4 py-6 text-sm">
          <Loader2 size={16} className="animate-spin" /> Loading the delivery order…
        </div>
      )}
      {doRow && (
        <div className="rounded-md border border-line bg-surface px-4 py-3 text-sm">
          <div className="font-mono text-base font-semibold">{doRow.do_number}</div>
          <div>{doRow.debtor_name ?? '—'}</div>
          <div className="text-ink-secondary">
            {[doRow.city, doRow.state].filter(Boolean).join(', ') || '—'} · {lineCount} line{lineCount === 1 ? '' : 's'}
          </div>
        </div>
      )}
      {verdict && (
        <div className={`flex items-start gap-3 rounded-md border px-4 py-4 text-sm ${
          verdict.tone === 'ok'
            ? 'border-emerald-300 bg-emerald-50 text-emerald-900'
            : 'border-amber-300 bg-amber-50 text-amber-900'
        }`}>
          {verdict.tone === 'ok' ? <CheckCircle2 size={20} className="mt-0.5 shrink-0" />
            : verdict.tone === 'hold' ? <PauseCircle size={20} className="mt-0.5 shrink-0" />
            : <XCircle size={20} className="mt-0.5 shrink-0" />}
          <div>
            <div className="font-semibold">{verdict.title}</div>
            <div>{verdict.body}</div>
          </div>
        </div>
      )}
      {doRow && step && !verdict && (
        <>
          <Button
            variant="primary"
            size="lg"
            className="w-full"
            disabled={updateStatus.isPending}
            onClick={() =>
              updateStatus.mutate(
                { id: doRow.id, status: step.status },
                { onSuccess: () => setWritten(step.status) },
              )
            }
          >
            <PackageCheck size={18} /> {updateStatus.isPending ? 'Saving…' : step.label}
          </Button>
          <p className="text-xs text-ink-secondary">{step.note}</p>
          {updateStatus.isError && (
            <div className="rounded-md border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-900">
              {updateStatus.error instanceof Error ? updateStatus.error.message : 'Could not save — try again or tell the dispatcher.'}
            </div>
          )}
        </>
      )}
      {doRow && (
        <p className="text-xs">
          <Link className="text-accent underline" to={`/scm/delivery-orders/${doRow.id}`}>Open the full delivery order</Link>
        </p>
      )}
    </div>
  );
};

export default DoLoadScan;
