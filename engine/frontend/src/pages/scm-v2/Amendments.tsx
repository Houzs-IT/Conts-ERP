import { useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { AmendmentQuickView, amendmentJobCardPath, type AmendmentQuickViewTarget } from './AmendmentQuickView';
import { fmtDateTime } from '../../vendor/shared/format';
import { useAmendments, type AmendmentRow, type VoListDetail } from '../../vendor/scm/lib/so-amendment-queries';
import { DataGridCompat, type GridColumn } from '../../components/DataGridCompat';
import { TonedPill } from '../../vendor/scm/components/StatusPill';
import { QueueApproverBadge } from '../../vendor/scm/components/AmendmentApproverBadge';
import {
  AMENDMENT_LIST_CHIPS,
  amendmentBucketLabel,
  amendmentBucketRank,
  compareAmendmentsForList,
  simplifiedAmendmentPill,
} from '../../vendor/scm/lib/status-pill';
import {
  buildAmendmentQueueRows,
  type AmendmentQueueRow,
} from '../../vendor/scm/lib/amendment-queue-rows';
import {
  useCancelRequests,
  viewerCanApprove,
  viewerCanReject,
  viewerCanWithdraw,
} from '../../vendor/scm/lib/document-cancel-queries';
import {
  approveButtonLabel,
  approveIsFinal,
  useCancelRequestActions,
} from '../../vendor/scm/lib/use-cancel-request-actions';
import { useRefreshApprovalBadges } from '../../hooks/useAmendmentApprovals';
import { useAuth as useHouzsAuth } from '../../auth/AuthContext';
import { PageHeader } from '../../components/Layout';
import { FilterPills } from '../../components/FilterPills';
import { useStaffLookup } from '../../hooks/useStaffLookup';
import { customerRefOf } from '../../lib/customer-ref';
import { VoRowLines, voContract, voPoImpact, voSignedSen, voWhatChanged } from './renovationVoRow';

const STATUS_CHIPS = AMENDMENT_LIST_CHIPS;

const AMENDMENT_LIST_STORAGE_KEY = 'so-amendment-list.layout.v1';

const OPEN_ORDER = compareAmendmentsForList<AmendmentQueueRow>((r) => r.bucket, (r) => r.createdAt);

const referenceOf = (a: AmendmentRow): string =>
  customerRefOf({ ref: a.so_ref, customer_so_no: a.so_customer_so_no });

const voOf = (r: AmendmentQueueRow, read: (v: VoListDetail) => string): string => {
  const v = r.amendment?.vo;
  return v ? read(v) : '—';
};

const actionBtn: React.CSSProperties = {
  fontFamily: 'var(--font-button)', fontSize: 'var(--fs-11, 11px)', fontWeight: 700,
  padding: '3px 8px', borderRadius: 'var(--radius-md)', cursor: 'pointer',
  border: '1px solid var(--line-strong)', background: 'var(--c-paper)', color: 'var(--c-ink)',
};
const dangerBtn: React.CSSProperties = { ...actionBtn, borderColor: 'var(--c-festive-b, #B8331F)', color: 'var(--c-festive-b, #B8331F)' };

const badge = (tone: { bg: string; fg: string }): React.CSSProperties => ({
  display: 'inline-block', padding: '2px 8px', borderRadius: 999,
  fontSize: 'var(--fs-11)', fontWeight: 700, background: tone.bg, color: tone.fg,
});

const buildAmendmentColumns = (
  actorNameOf: (id: string | null | undefined, empty?: string) => string,
  actions: (r: AmendmentQueueRow) => React.ReactNode,
): GridColumn<AmendmentQueueRow>[] => {
  const requesterOf = (r: AmendmentQueueRow, empty = '—'): string =>
    r.requestedByName ?? actorNameOf(r.requestedByStaffId, empty);
  return [
    {
      key: 'so_doc_no', label: 'SO No.', width: 140, sortable: true, groupable: true,
      accessor: (r) => <span style={{ fontWeight: 700, color: 'var(--c-burnt)', fontVariantNumeric: 'tabular-nums' }}>{r.soDocNo}</span>,
      searchValue: (r) => `${r.soDocNo} ${r.project}`,
      exportValue: (r) => r.soDocNo,
      groupValue: (r) => r.soDocNo,
      sortFn: (a, b) => a.soDocNo.localeCompare(b.soDocNo),
    },
    {
      key: 'reference', label: 'Ref No.', width: 140, sortable: true,
      accessor: (r) => r.reference || <span style={{ color: 'var(--fg-muted)' }}>—</span>,
      searchValue: (r) => r.reference,
      exportValue: (r) => r.reference || '—',
      sortFn: (a, b) => a.reference.localeCompare(b.reference),
    },
    {
      key: 'kind', label: 'Type', width: 120, sortable: true, groupable: true,
      accessor: (r) => (
        r.kind === 'CANCEL'
          ? <span style={badge(r.approverTone)}>{r.kindLabel}</span>
          : <span style={{ color: 'var(--fg-muted)' }}>{r.kindLabel}</span>
      ),
      searchValue: (r) => r.kindLabel,
      exportValue: (r) => r.kindLabel,
      groupValue: (r) => r.kindLabel,
      sortFn: (a, b) => a.kindLabel.localeCompare(b.kindLabel),
    },
    {
      key: 'amendment_no', label: 'VO No.', width: 140, sortable: true,
      accessor: (r) => <span style={{ fontWeight: 700, color: 'var(--c-burnt)', fontVariantNumeric: 'tabular-nums' }}>{r.numberLabel}</span>,
      searchValue: (r) => r.numberLabel,
      exportValue: (r) => r.numberLabel,
      sortFn: (a, b) => a.numberLabel.localeCompare(b.numberLabel),
    },
    {
      key: 'vo_changed', label: 'What changed', width: 240, sortable: true,
      accessor: (r) => voOf(r, voWhatChanged),
      searchValue: (r) => voOf(r, voWhatChanged),
      exportValue: (r) => voOf(r, voWhatChanged),
      sortFn: (a, b) => voOf(a, voWhatChanged).localeCompare(voOf(b, voWhatChanged)),
    },
    {
      key: 'vo_net', label: 'Net', width: 130, sortable: true,
      accessor: (r) => <span style={{ fontVariantNumeric: 'tabular-nums' }}>{voOf(r, (v) => voSignedSen(v.netSen))}</span>,
      exportValue: (r) => voOf(r, (v) => voSignedSen(v.netSen)),
      sortFn: (a, b) => (a.amendment?.vo?.netSen ?? 0) - (b.amendment?.vo?.netSen ?? 0),
    },
    {
      key: 'vo_contract', label: 'Contract', width: 230,
      accessor: (r) => <span style={{ fontVariantNumeric: 'tabular-nums' }}>{voOf(r, voContract)}</span>,
      exportValue: (r) => voOf(r, voContract),
    },
    {
      key: 'vo_po', label: 'PO impact', width: 120, sortable: true, groupable: true,
      accessor: (r) => voOf(r, voPoImpact),
      searchValue: (r) => voOf(r, voPoImpact),
      exportValue: (r) => voOf(r, voPoImpact),
      groupValue: (r) => voOf(r, voPoImpact),
      sortFn: (a, b) => voOf(a, voPoImpact).localeCompare(voOf(b, voPoImpact)),
    },
    {
      key: 'lane', label: 'Approver', width: 140, sortable: true, groupable: true,
      accessor: (r) => <QueueApproverBadge approverKey={r.approverKey} label={r.approverLabel} tone={r.approverTone} />,
      searchValue: (r) => r.approverLabel,
      exportValue: (r) => r.approverLabel,
      groupValue: (r) => r.approverLabel,
      sortFn: (a, b) => a.approverLabel.localeCompare(b.approverLabel),
    },
    {
      key: 'requested_by', label: 'Requested by', width: 200, sortable: true, groupable: true,
      accessor: (r) => requesterOf(r),
      searchValue: (r) => requesterOf(r, ''),
      exportValue: (r) => requesterOf(r),
      groupValue: (r) => requesterOf(r, '(none)'),
      sortFn: (a, b) => requesterOf(a, '').localeCompare(requesterOf(b, '')),
    },
    {
      key: 'reason', label: 'Reason', width: 240, minWidth: 160, sortable: true,
      accessor: (r) => r.reason || <span style={{ color: 'var(--fg-muted)' }}>—</span>,
      searchValue: (r) => r.reason,
      exportValue: (r) => r.reason || '—',
      sortFn: (a, b) => a.reason.localeCompare(b.reason),
    },
    {
      key: 'status', label: 'Status', width: 210, sortable: true, groupable: true,
      accessor: (r) => <TonedPill label={r.statusLabel} tone={simplifiedAmendmentPill(r.bucket).tone} />,
      searchValue: (r) => r.statusLabel,
      groupValue: (r) => amendmentBucketLabel(r.bucket),
      exportValue: (r) => r.statusLabel,
      sortFn: (a, b) => amendmentBucketRank(a.bucket) - amendmentBucketRank(b.bucket),
    },
    {
      key: 'created_at', label: 'Created', width: 160, sortable: true,
      accessor: (r) => (r.createdAt ? fmtDateTime(r.createdAt) : '—'),
      searchValue: (r) => r.createdAt ?? '',
      sortFn: (a, b) => String(a.createdAt ?? '').localeCompare(String(b.createdAt ?? '')),
      filterType: 'date', dateValue: (r) => r.createdAt,
    },
    {
      /* Only a cancellation row acts here. An amendment is approved on its job
         card, where the approver can first read the diff — a one-click approve
         in a list would be a signature given without seeing what was signed. */
      key: 'actions', label: 'Actions', width: 260,
      accessor: (r) => actions(r),
      exportValue: () => '',
    },
  ];
};

export const Amendments = () => {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const statusChip = searchParams.get('status') ?? 'all';
  const setStatusChip = (s: string) => {
    const next = new URLSearchParams(searchParams);
    if (s === 'all') next.delete('status'); else next.set('status', s);
    setSearchParams(next, { replace: true });
  };

  const { data, isLoading, error } = useAmendments();
  const cancels = useCancelRequests('all');
  const { actorNameOf } = useStaffLookup();
  const { user, can } = useHouzsAuth();
  const viewer = useMemo(() => ({ userId: user?.id ?? null, can }), [user?.id, can]);
  const refreshBadges = useRefreshApprovalBadges();
  const cancelActions = useCancelRequestActions(refreshBadges);

  const allRows = useMemo<AmendmentQueueRow[]>(
    () => buildAmendmentQueueRows(data?.amendments ?? [], cancels.data?.requests ?? [], referenceOf),
    [data, cancels.data],
  );
  const rows = useMemo<AmendmentQueueRow[]>(
    () => (statusChip === 'all' ? allRows : allRows.filter((r) => r.bucket === statusChip)),
    [allRows, statusChip],
  );

  const renderActions = (r: AmendmentQueueRow): React.ReactNode => {
    const row = r.cancel;
    if (!row) return null;
    return (
      <span style={{ display: 'inline-flex', gap: 6, flexWrap: 'wrap' }} onDoubleClick={(e) => e.stopPropagation()}>
        {viewerCanApprove(row, viewer) && (
          <button
            type="button"
            style={approveIsFinal(row) ? dangerBtn : actionBtn}
            disabled={cancelActions.busy}
            onClick={(e) => { e.stopPropagation(); void cancelActions.approve(row); }}
          >{approveButtonLabel(row)}</button>
        )}
        {row.status === 'APPROVED' && (
          <button
            type="button"
            style={dangerBtn}
            disabled={cancelActions.busy}
            onClick={(e) => { e.stopPropagation(); void cancelActions.executeNow(row); }}
          >Cancel now</button>
        )}
        {viewerCanReject(row, viewer) && (
          <button type="button" style={actionBtn} disabled={cancelActions.busy}
            onClick={(e) => { e.stopPropagation(); void cancelActions.reject(row); }}>Reject</button>
        )}
        {viewerCanWithdraw(row, viewer) && (
          <button type="button" style={actionBtn} disabled={cancelActions.busy}
            onClick={(e) => { e.stopPropagation(); void cancelActions.withdraw(row); }}>Withdraw</button>
        )}
      </span>
    );
  };

  // actorNameOf identity changes when the staff roster lands — rebuild so the
  // column re-renders with real names instead of staying on the loading dash.
  // eslint-disable-next-line react-hooks/exhaustive-deps -- renderActions reads the latest hooks on click; the column set itself is static
  const columns = useMemo(() => buildAmendmentColumns(actorNameOf, renderActions), [actorNameOf, viewer, cancelActions.busy]);

  const openRow = (r: AmendmentQueueRow) => {
    if (r.amendment) navigate(amendmentJobCardPath({ kind: 'so', id: r.amendment.id }));
    else navigate(`/scm/sales-orders/${encodeURIComponent(r.cancel?.doc_key ?? r.soDocNo)}`);
  };
  const [quick, setQuick] = useState<AmendmentQuickViewTarget | null>(null);

  return (
    <div className={quick ? 'md:pr-[540px]' : undefined}>
      <PageHeader
        eyebrow="Sales"
        title="Variation orders"
        description={
          isLoading
            ? 'Loading VOs…'
            : `${rows.length} VO${rows.length === 1 ? '' : 's'} and cancellation request${rows.length === 1 ? '' : 's'} across all Sales Orders`
        }
      />

      <div className="space-y-4">
        {error && !isLoading && (
          <div className="rounded-lg border border-err/40 bg-err/10 px-4 py-2.5 text-[12.5px] text-err">
            <strong className="font-semibold">Failed to load VOs.</strong>{' '}
            {error instanceof Error ? error.message : 'Something went wrong.'}
          </div>
        )}

        <FilterPills
          options={STATUS_CHIPS.map((s) => ({
            value: s,
            label: amendmentBucketLabel(s),
            count: s === 'all' ? allRows.length : allRows.filter((r) => r.bucket === s).length,
          }))}
          value={statusChip}
          onChange={(v) => setStatusChip(v)}
        />

        <DataGridCompat<AmendmentQueueRow>
          rows={rows}
          columns={columns}
          storageKey={AMENDMENT_LIST_STORAGE_KEY}
          exportName="VO"
          rowKey={(r) => r.key}
          searchPlaceholder="Search SO no, project, reference, VO no, requested by, reason…"
          loadedSearchLimit={500}
          groupBanner={false}
          defaultSort={OPEN_ORDER}
          sortForSessionOnly
          onRowClick={(r) => { if (r.amendment) setQuick({ kind: 'so', id: r.amendment.id, label: String(r.amendment.amendment_no ?? r.soDocNo) }); }}
          onRowDoubleClick={(r) => openRow(r)}
          rowStyle={(r) => (r.bucket === 'REJECTED' ? { opacity: 0.6, filter: 'grayscale(0.4)' } : undefined)}
          expandable={{
            renderExpansion: (r) => <VoRowLines vo={r.amendment?.vo} reason={r.reason} />,
            rowExpansionKey: (r) => r.key,
          }}
          isLoading={isLoading}
          emptyMessage="No VOs yet — raise one from a processing-locked Sales Order."
        />
      </div>
      <AmendmentQuickView target={quick} onClose={() => setQuick(null)} />
    </div>
  );
};

export default Amendments;
