import { useMemo, useState } from 'react';
import { JobDetailPanel, panelTargetOf, rowDocumentPath, type JobPanelTarget } from '../../components/scm-v2/JobDetailPanel';
import { useNavigate } from 'react-router-dom';
import { useStickyFilters } from '../../hooks/useStickyFilters';
import { MapPinned, Truck, Plus, MessageSquare, CalendarClock, ChevronDown } from 'lucide-react';
import { Button } from '../../components/Button';
import { PageHeader } from '../../components/Layout';
import { DeliveryFieldsDrawer } from '../../vendor/scm/components/DeliveryFieldsDrawer';
import { NewDpOrderDrawer } from '../../vendor/scm/components/NewDpOrderDrawer';
import { SetJobDateDrawer } from '../../vendor/scm/components/SetJobDateDrawer';
import { ScheduleDpOrderDrawer } from '../../vendor/scm/components/ScheduleDpOrderDrawer';
import { ScheduleTripDrawer } from '../../vendor/scm/components/ScheduleTripDrawer';
import { SendDeliveryMessageModal, type SendMessageKind } from '../../vendor/scm/components/SendDeliveryMessageModal';
import {
  DeliveryPlanningBoard,
  regionTabsFrom,
  isDp,
  isAssr,
  isProject,
  dpLabel,
  rowIdOf,
  soDocNosFromSelection,
} from '../../vendor/scm/components/DeliveryPlanningBoard';
import { DELIVERY_PLANNING_LAYOUT_PRESETS } from '../../vendor/scm/lib/deliveryPlanningLayouts';
import { RowColorModal } from './RowColorModal';
import { useDeliveryRowMarks, type RowMarkColour } from '../../vendor/scm/lib/delivery-row-mark';
import { useDeliveryRowOrder, useSetRowOrder, orderComparator } from '../../vendor/scm/lib/delivery-row-order';
import { useConfirm } from '../../vendor/scm/components/ConfirmDialog';
import { useNotify } from '../../vendor/scm/components/NotifyDialog';
import { transferToLabel } from '../../lib/convertScope';
import {
  useDeliveryPlanning,
  useConvertSosToDo,
  useCancelDpOrder,
  useScheduleDelivery,
  useDeliveryMessageStatuses,
  type PlanningOrder,
} from '../../vendor/scm/lib/delivery-planning-queries';
import { useDrivers } from '../../vendor/scm/lib/drivers-queries';
import { useLorries } from '../../vendor/scm/lib/lorries-queries';
import { useAuth } from '../../auth/AuthContext';
import { canOperateDeliveryOrders } from '../../auth/salesAccess';

export const DeliveryPlanning = () => {
  const navigate = useNavigate();
  const [jobPanel, setJobPanel] = useState<JobPanelTarget | null>(null);
  const askConfirm = useConfirm();
  const notify = useNotify();
  const { user, can, pageAccess } = useAuth();
  /* Creating a DO is the Office department's job (owner 2026-07-17), and the
     backend now 403s the Sales cohort on every /delivery-orders-mfg write. This
     board is reachable on scm.transportation.*, so the convert actions carried no
     DO gate of their own — same ONE helper as every other DO control. */
  const canConvertToDo = canOperateDeliveryOrders(user, can, pageAccess);
  const [params, setParams] = useStickyFilters('delivery-planning', ['state', 'region']);
  const activeState = (params.get('state') ?? 'ALL').toUpperCase();
  const activeRegion = (params.get('region') ?? 'ALL').toUpperCase();

  const [editing, setEditing] = useState<PlanningOrder | null>(null);
  const [coloringRow, setColoringRow] = useState<PlanningOrder | null>(null);
  const rowMarks = useDeliveryRowMarks().data;
  const rowOrder = useDeliveryRowOrder().data;
  const setRowOrder = useSetRowOrder();
  const orderSort = useMemo(() => {
    const cmp = orderComparator(rowOrder ?? []);
    return (a: PlanningOrder, b: PlanningOrder) => cmp(rowIdOf(a), rowIdOf(b));
  }, [rowOrder]);
  const [showNewDp, setShowNewDp] = useState(false);
  const [schedulingDp, setSchedulingDp] = useState<PlanningOrder | null>(null);
  const [schedulingOne, setSchedulingOne] = useState<PlanningOrder | null>(null);
  const [datingAssr, setDatingAssr] = useState<PlanningOrder | null>(null);
  const cancelDp = useCancelDpOrder();

  const cancelDpRow = async (o: PlanningOrder) => {
    const id = String(o.so_doc_no ?? '').replace(/^DP:/, '');
    if (!id) return;
    const ok = await askConfirm({
      title: `Cancel this ${dpLabel(o).toLowerCase()} job?`,
      body: o.dp_no
        ? `${o.dp_no} will be cancelled and removed from its trip.`
        : 'The job will be cancelled. It has not been scheduled yet.',
      confirmLabel: 'Cancel job',
    });
    if (!ok) return;
    try {
      const res = await cancelDp.mutateAsync(id);
      if (res?.stopRemoved?.failed) {
        notify({ title: 'Cancelled, but the trip stop stayed', body: res.stopRemoved.reason ?? 'Remove it from the trip manually.', tone: 'error' });
      } else if (res?.lorryUnblocked?.failed) {
        notify({ title: 'Cancelled, but the lorry is still blocked', body: `Clear its unavailable window in Fleet Maintenance: ${res.lorryUnblocked.reason ?? 'unknown error'}.`, tone: 'error' });
      } else {
        notify({ title: 'Job cancelled', body: 'It is off the board and off its trip.' });
      }
    } catch (e) {
      notify({ title: 'Cancel failed', body: e instanceof Error ? e.message : 'Something went wrong.', tone: 'error' });
    }
  };

  const [sel, setSel] = useState<Set<string>>(new Set());
  const convertSos = useConvertSosToDo();

  const [scheduling, setScheduling] = useState(false);

  const sched = useScheduleDelivery();
  const { data: drivers = [] } = useDrivers();
  const { data: lorries = [] } = useLorries();

  const runConvert = async (docNos: string[]) => {
    const wanted = [...new Set(docNos.filter(Boolean))];
    if (wanted.length === 0 || convertSos.isPending) return;
    try {
      const res = await convertSos.mutateAsync({ docNos: wanted });
      setSel(new Set());
      const parts: string[] = [];
      if (res.converted.length > 0) {
        parts.push(`Transferred ${res.converted.length} sales order${res.converted.length === 1 ? '' : 's'} to Delivery Order (${res.converted.map((r) => r.doNumber).join(', ')}).`);
      }
      if (res.skipped.length > 0) {
        parts.push(`Skipped ${res.skipped.length} already fully delivered: ${res.skipped.map((r) => r.docNo).join(', ')}.`);
      }
      if (res.failed.length > 0) {
        parts.push(`Failed ${res.failed.length}: ${res.failed.map((r) => `${r.docNo} (${r.message})`).join('; ')}.`);
      }
      notify({
        title: res.converted.length > 0 ? 'Transfer complete' : 'Nothing transferred',
        body: parts.join(' ') || 'No deliverable lines were found.',
        tone: res.failed.length > 0 ? 'error' : 'info',
      });
    } catch (e) {
      notify({ title: 'Transfer failed', body: e instanceof Error ? e.message : 'Something went wrong.', tone: 'error' });
    }
  };

  const convertOne = (o: PlanningOrder) => { void runConvert([o.so_doc_no]); };

  const openRow = (o: PlanningOrder) => {
    if (isProject(o)) { const to = rowDocumentPath(o); if (to) navigate(to); return; }
    if (isDp(o)) { setJobPanel(panelTargetOf(o)); return; }
    if (isAssr(o)) {
      if (o.assr_id != null) navigate(`/assr/${o.assr_id}`);
    } else {
      navigate('/scm/sales-orders/' + o.so_doc_no);
    }
  };

  const selectedSoDocNos = (): string[] => soDocNosFromSelection(sel);

  const convertSelected = async () => {
    const docNos = selectedSoDocNos();
    if (docNos.length === 0) return;
    if (!(await askConfirm({
      title: `Transfer ${docNos.length} sales order${docNos.length === 1 ? '' : 's'} to Delivery Order?`,
      body: 'Each selected Sales Order’s still-undelivered lines become a new Delivery Order (one DO per SO). Fully delivered orders are skipped.',
      confirmLabel: `Transfer ${docNos.length}`,
    }))) return;
    await runConvert(docNos);
  };

  const { data, isLoading, error } = useDeliveryPlanning({ region: activeRegion, state: 'ALL' });

  const regionTabs = useMemo(() => regionTabsFrom(data?.regions), [data?.regions]);
  const activeRegionLabel = regionTabs.find((r) => r.key === activeRegion)?.label ?? 'All';

  const setState = (s: string) => {
    const next = new URLSearchParams(params);
    if (s === 'ALL') next.delete('state'); else next.set('state', s);
    setParams(next, { replace: true });
  };
  const setRegion = (r: string) => {
    const next = new URLSearchParams(params);
    if (r === 'ALL') next.delete('region'); else next.set('region', r);
    setParams(next, { replace: true });
  };

  const allOrders = useMemo<PlanningOrder[]>(() => data?.orders ?? [], [data]);
  const counts = data?.counts ?? { ALL: 0, PENDING_DELIVERY: 0, PENDING_SCHEDULE: 0, OVERDUE: 0, DELIVERED: 0 };

  const selectedOrders = useMemo<PlanningOrder[]>(() => {
    const docs = new Set(selectedSoDocNos());
    return allOrders.filter((o) => o.row_type === 'so' && docs.has(o.so_doc_no));
  }, [allOrders, sel]); // eslint-disable-line react-hooks/exhaustive-deps

  const soDocNos = useMemo(
    () => allOrders.filter((o) => o.row_type === 'so').map((o) => o.so_doc_no).sort(),
    [allOrders],
  );
  const { data: msgStatuses } = useDeliveryMessageStatuses(soDocNos);

  const [sendingRows, setSendingRows] = useState<PlanningOrder[] | null>(null);
  const [sendKind, setSendKind] = useState<SendMessageKind>('delivery');
  const [sendMenuOpen, setSendMenuOpen] = useState(false);
  const openSendModal = (kind: SendMessageKind) => {
    const docs = new Set(selectedSoDocNos());
    if (docs.size === 0) return;
    setSendKind(kind);
    setSendingRows(allOrders.filter((o) => o.row_type === 'so' && docs.has(o.so_doc_no)));
  };

  return (
    <div className="space-y-4">
      <PageHeader
        eyebrow="Delivery"
        title="Delivery planning"
        description={`Orders that need delivering · grouped by region (customer state) · ${counts.ALL} in ${activeRegionLabel}`}
        primaryAction={
          <span style={{ display: 'inline-flex', flexWrap: 'wrap', minWidth: 0, gap: 'var(--space-2)' }}>
            <div style={{ position: 'relative' }}>
              <Button
                variant="primary"
                style={{ background: '#1D9E75', borderColor: '#1D9E75' }}
                disabled={selectedSoDocNos().length === 0}
                title={selectedSoDocNos().length === 0 ? 'Tick the orders to message first' : 'Send a WhatsApp message to the selected customers'}
                onClick={() => setSendMenuOpen((v) => !v)}
              >
                <MessageSquare size={16} strokeWidth={1.75} />
                Send Message ({selectedSoDocNos().length})
                <ChevronDown size={14} strokeWidth={1.75} />
              </Button>
              {sendMenuOpen && (
                <>
                  <div onClick={() => setSendMenuOpen(false)} style={{ position: 'fixed', inset: 0, zIndex: 40 }} />
                  <div
                    role="menu"
                    style={{
                      position: 'absolute', top: 'calc(100% + 4px)', right: 0, zIndex: 41, minWidth: 220,
                      background: '#fff', border: '1px solid var(--line)', borderRadius: 'var(--radius-md, 10px)',
                      boxShadow: '0 8px 28px rgba(34, 31, 32, 0.14)', padding: 4,
                    }}
                  >
                    {([
                      ['delivery', 'Send Now', 'Delivery-date message'],
                      ['amend', 'Amend Now', 'Amend / reschedule message'],
                      ['onetime', 'One Time Send Now', 'Delivery time · driver info · balance …'],
                    ] as const).map(([k, label, hint]) => (
                      <button
                        key={k}
                        type="button"
                        role="menuitem"
                        onClick={() => { setSendMenuOpen(false); openSendModal(k); }}
                        style={{ display: 'block', width: '100%', padding: '8px 10px', background: 'transparent', border: 'none', borderRadius: 8, cursor: 'pointer', textAlign: 'left' }}
                        onMouseEnter={(e) => { e.currentTarget.style.background = 'var(--bg, #f4f2ec)'; }}
                        onMouseLeave={(e) => { e.currentTarget.style.background = 'transparent'; }}
                      >
                        <span style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 'var(--fs-13, 13px)', fontWeight: 600, color: 'var(--ink, #221f20)' }}>
                          <MessageSquare size={14} strokeWidth={1.75} /> {label}
                        </span>
                        <span style={{ display: 'block', marginLeft: 22, fontSize: 'var(--fs-12, 11px)', color: 'var(--c-muted, #767b6e)' }}>{hint}</span>
                      </button>
                    ))}
                  </div>
                </>
              )}
            </div>
            <Button variant="primary" onClick={() => setShowNewDp(true)}>
              <Plus size={16} strokeWidth={1.75} />
              New DP Order
            </Button>
            <Button variant="secondary" onClick={() => navigate('/scm/delivery-planning-regions')}>
              <MapPinned size={16} strokeWidth={1.75} />
              Manage regions
            </Button>
          </span>
        }
      />

      <JobDetailPanel target={jobPanel} onClose={() => setJobPanel(null)} />
      <DeliveryPlanningBoard
        orders={allOrders}
        layoutPresets={DELIVERY_PLANNING_LAYOUT_PRESETS}
        initialRowLimit={200}
        defaultSort={orderSort}
        onRowReorder={(keys) => setRowOrder.mutate(keys)}
        counts={counts}
        regionTabs={regionTabs}
        activeRegion={activeRegion}
        onRegionChange={setRegion}
        isLoading={isLoading}
        error={error}
        stateTabs={{ activeState, onStateChange: setState }}
        selectedKeys={sel}
        onToggle={(k) => setSel((p) => {
          const n = new Set(p);
          if (n.has(k)) n.delete(k); else n.add(k);
          return n;
        })}
        onToggleAll={(keys, allSel) => setSel((p) => {
          const n = new Set(p);
          if (allSel) { for (const k of keys) n.delete(k); }
          else { for (const k of keys) n.add(k); }
          return n;
        })}
        onClearSelection={() => setSel(new Set())}
        sched={sched}
        drivers={drivers}
        lorries={lorries}
        msgStatuses={msgStatuses}
        onRowClick={(o) => setJobPanel(panelTargetOf(o))}
        onRowDoubleClick={openRow}
        bulkExtras={
          <>
            <Button
              variant="secondary"
              disabled={selectedSoDocNos().length === 0}
              onClick={() => setScheduling(true)}
              title={selectedSoDocNos().length === 0 ? 'Select one or more sales orders first' : 'Schedule the selected orders onto a trip'}
            >
              <CalendarClock size={14} strokeWidth={1.75} />
              <span>Schedule ({selectedSoDocNos().length})</span>
            </Button>

            {canConvertToDo && (
              <Button variant="secondary" disabled={convertSos.isPending} onClick={() => void convertSelected()}>
                <Truck size={14} strokeWidth={1.75} />
                <span>{convertSos.isPending ? 'Transferring…' : `Transfer ${sel.size} to Delivery Order`}</span>
              </Button>
            )}
          </>
        }
        contextMenu={(row) => {
          if (isProject(row)) return [];
          const mark = { label: 'Mark colour…', onClick: () => setColoringRow(row) };
          const rest = isDp(row)
            ? [
                ...(!row.dp_no ? [{ label: 'Schedule…', onClick: () => setSchedulingDp(row) }] : []),
                { label: 'Cancel job', onClick: () => void cancelDpRow(row) },
              ]
            : isAssr(row)
            ? [
                { label: 'Set job date…', onClick: () => setDatingAssr(row) },
                { divider: true },
                { label: 'Open Service Case', onClick: () => openRow(row) },
              ]
            : [
                { label: 'Schedule…', onClick: () => setSchedulingOne(row) },
                { label: 'Edit HC fields…', onClick: () => setEditing(row) },
                { label: 'Send WhatsApp…', onClick: () => { setSendKind('delivery'); setSendingRows([row]); } },
                ...(canConvertToDo
                  ? [{ label: transferToLabel('do'), onClick: () => convertOne(row) }]
                  : []),
                { divider: true },
                { label: 'Open Sales Order', onClick: () => openRow(row) },
              ];
          return [mark, { divider: true }, ...rest];
        }}
      />

      {showNewDp && <NewDpOrderDrawer onClose={() => setShowNewDp(false)} />}

      {schedulingDp && (
        <ScheduleDpOrderDrawer dpRow={schedulingDp} onClose={() => setSchedulingDp(null)} />
      )}

      {scheduling && (
        <ScheduleTripDrawer
          orders={selectedOrders}
          onClose={() => setScheduling(false)}
          onOpenTrips={() => navigate('/scm/trips')}
        />
      )}

      {schedulingOne && (
        <ScheduleTripDrawer
          orders={[schedulingOne]}
          onClose={() => setSchedulingOne(null)}
          onOpenTrips={() => navigate('/scm/trips')}
        />
      )}

      {datingAssr && (
        <SetJobDateDrawer order={datingAssr} onClose={() => setDatingAssr(null)} />
      )}

      {sendingRows && sendingRows.length > 0 && (
        <SendDeliveryMessageModal rows={sendingRows} kind={sendKind} onClose={() => setSendingRows(null)} />
      )}

      {editing && (
        <DeliveryFieldsDrawer order={editing} onClose={() => setEditing(null)} />
      )}

      {coloringRow && (
        <RowColorModal
          rowKey={rowIdOf(coloringRow)}
          title={rowIdOf(coloringRow)}
          currentColour={(rowMarks?.get(rowIdOf(coloringRow)) as RowMarkColour | undefined) ?? null}
          onClose={() => setColoringRow(null)}
        />
      )}
    </div>
  );
};
