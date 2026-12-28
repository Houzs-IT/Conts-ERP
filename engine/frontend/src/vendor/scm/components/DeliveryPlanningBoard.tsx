import { useMemo, useState, useEffect, type CSSProperties, type MouseEvent as ReactMouseEvent, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useUpdateTrip } from '../lib/trips-queries';
import { buildVariantSummary, fmtSen, fmtDate, fmtDateOrDash, fmtDateTime } from '@2990s/shared';
import { formatPhone } from '@2990s/shared/phone';
import { DataGridCompat, type GridColumn, type GridContextMenuItem } from '../../../components/DataGridCompat';
import { useConfirm } from './ConfirmDialog';
import { useNotify } from './NotifyDialog';
import { Button } from '../../../components/Button';
import { StockRemarkPill, stockRemarkSortFn } from '../../../components/StockRemarkPill';
import { badgeFor } from '../lib/category-badges';
import {
  useDeliveryPlanningLines,
  useScheduleDelivery,
  useUpdateDeliveryFields,
  useAssignDoCrew,
  DELIVERY_STATES,
  DELIVERY_STATE_LABEL,
  MESSAGE_STATUSES,
  AMEND_REASONS,
  dpJobTypeLabel,
  assrJobKindLabel,
  dateArrangementOf,
  DATE_ARRANGEMENT_LABEL,
  ARRANGEMENT_STAGE_LABEL,
  type DeliveryState,
  type PlanningOrder,
} from '../lib/delivery-planning-queries';
import type { LayoutSeed } from '../../../lib/tableLayouts';
import { type DriverRow } from '../lib/drivers-queries';
import { type LorryRow } from '../lib/lorries-queries';
import { useHelpers, type HelperRow } from '../lib/helpers-queries';
import { useStaffLookup } from '../../../hooks/useStaffLookup';
import styles from './DeliveryPlanningBoard.module.css';
import { DateField } from "./DateField";
import { deliveryDateChange } from "../lib/delivery-date-edit";
import { SearchCombo } from "./SearchCombo";
import { crewComboOptions, crewComboValue, latestDoId, KEEP_CURRENT } from "../lib/dispatch-cell";
import { useDeliveryRowMarks, rowMarkTint, useBulkSetRowMark, useBulkClearRowMark, ROW_MARK_PALETTE } from "../lib/delivery-row-mark";

const SUBSTATUS_TONE: Record<string, string> = {
  'Pending Pickup': 'var(--badge-substatus-pending-pickup-fg, #6a6f63)',
  'Done Shipout': 'var(--badge-substatus-done-shipout-fg, #2f5d4f)',
  'Arrives EM Warehouse': 'var(--badge-substatus-arrives-em-warehouse-fg, #2f5d4f)',
  'Done Delivered': 'var(--badge-substatus-done-delivered-fg, #2e7d32)',
  'Confirm': 'var(--badge-substatus-confirm-fg, #2f5d4f)',
  'House Not Ready': 'var(--badge-substatus-house-not-ready-fg, #0c3f39)',
  'Request Hold': 'var(--badge-substatus-request-hold-fg, #0c3f39)',
};
const SUBSTATUS_TONE_UNKNOWN = 'var(--badge-substatus-unknown-fg, #6a6f63)';
function SubstatusPill({ value }: { value: string | null }) {
  if (!value) return <span style={{ color: SUBSTATUS_TONE_UNKNOWN }}>—</span>;
  const tone = SUBSTATUS_TONE[value] ?? SUBSTATUS_TONE_UNKNOWN;
  return (
    <span style={{
      display: 'inline-block', padding: '1px 8px', borderRadius: 999,
      border: `1px solid ${tone}`, color: tone, fontSize: 'var(--fs-10)',
      fontWeight: 600, whiteSpace: 'nowrap',
    }}>{value}</span>
  );
}
const dtOrDash = (iso: string | null): string => (iso ? fmtDateTime(iso) : '—');

function PodCell({ o }: { o: PlanningOrder }) {
  if (o.row_type !== 'so') return <NotApplicable />;
  if (o.has_pod) {
    const doId = o.delivery_orders[o.delivery_orders.length - 1]?.id;
    const chip = (
      <span style={{
        display: 'inline-block', padding: '1px 8px', borderRadius: 999,
        border: '1px solid var(--badge-pod-done-line, #2e7d32)', color: 'var(--badge-pod-done-fg, #2e7d32)', fontSize: 'var(--fs-10)',
        fontWeight: 600, whiteSpace: 'nowrap',
      }}>✓ POD</span>
    );
    return doId ? <Link to={`/scm/delivery-orders/${doId}`} title="View proof of delivery">{chip}</Link> : chip;
  }
  if (o.delivery_state === 'DELIVERED') {
    return (
      <span style={{
        display: 'inline-block', padding: '1px 8px', borderRadius: 999,
        border: '1px solid var(--badge-pod-missing-line, #a35c06)', color: 'var(--badge-pod-missing-fg, #a35c06)', fontSize: 'var(--fs-10)',
        fontWeight: 600, whiteSpace: 'nowrap',
      }}>No POD</span>
    );
  }
  return <NotApplicable />;
}

function CompanyBadge({ code }: { code: string | null }) {
  if (!code) return <span style={{ color: '#767b6e' }}>—</span>;
  return (
    <span style={{
      display: 'inline-block', padding: '1px 8px', borderRadius: 999,
      border: '1px solid #2f5d4f', color: '#2f5d4f',
      fontSize: 'var(--fs-10)', fontWeight: 700, letterSpacing: '0.04em',
      whiteSpace: 'nowrap',
    }}>{code}</span>
  );
}

export const isAssr = (o: PlanningOrder): boolean => o.row_type === 'assr';
export const isDp = (o: PlanningOrder): boolean => o.row_type === 'dp';
export const isProject = (o: PlanningOrder): boolean => o.row_type === 'project';
export const dpLabel = (o: PlanningOrder): string =>
  o.dp_job_type ? dpJobTypeLabel(o.dp_job_type) : 'DP job';
export const rowIdOf = (o: PlanningOrder): string =>
  isDp(o)
    ? `dp:${o.so_doc_no}`
    : isAssr(o)
      ? `assr:${o.assr_id ?? o.ref ?? ''}:${o.job_kind ?? ''}`
      : `so:${o.so_doc_no}`;

function TypeChip({ order }: { order: PlanningOrder }) {
  let label = 'SO delivery';
  let tone = 'var(--badge-type-so-fg, #6a6f63)';
  let bg = 'var(--badge-type-so-bg, rgba(34, 31, 32, 0.06))';
  if (isDp(order)) {
    label = dpLabel(order);
    tone = 'var(--badge-type-dp-fg, #8a2f66)';
    bg = 'var(--badge-type-dp-bg, rgba(166, 50, 107, 0.12))';
  } else if (isProject(order)) {
    label = dpLabel(order);
    tone = 'var(--badge-type-project-fg, #1f5e73)';
    bg = 'var(--badge-type-project-bg, rgba(31, 94, 115, 0.12))';
  } else if (isAssr(order)) {
    label = assrJobKindLabel(order.job_kind);
    if (order.job_kind === 'customer_pickup') {
      tone = 'var(--badge-type-pickup-fg, #0c3f39)';
      bg = 'var(--badge-type-pickup-bg, rgba(232, 107, 58, 0.12))';
    } else if (order.job_kind === 'inspection') {
      tone = 'var(--badge-type-inspection-fg, #5a3fa0)';
      bg = 'var(--badge-type-inspection-bg, rgba(90, 63, 160, 0.12))';
    } else {
      tone = 'var(--badge-type-delivery-fg, #2f5d4f)';
      bg = 'var(--badge-type-delivery-bg, rgba(47, 93, 79, 0.12))';
    }
  }
  return (
    <span style={{
      display: 'inline-flex', alignItems: 'center',
      padding: '1px 8px', borderRadius: 999,
      background: bg, color: tone,
      fontFamily: 'var(--font-button)', fontSize: 'var(--fs-10)',
      fontWeight: 700, letterSpacing: '0.06em',
      textTransform: 'uppercase', lineHeight: 1.4, whiteSpace: 'nowrap',
    }}>
      {label}
    </span>
  );
}

const NotApplicable = () => <span style={{ color: '#767b6e' }}>—</span>;

const DOCNO_STYLE: CSSProperties = {
  fontFamily: "'IBM Plex Mono', ui-monospace, 'SFMono-Regular', Consolas, monospace",
  fontSize: 12.5, fontWeight: 600, color: '#11140f',
};
const MONEY_STYLE: CSSProperties = { fontSize: 13, fontWeight: 600, color: '#11140f' };
const strong = (v: ReactNode) => <span style={{ fontSize: 13, fontWeight: 600, color: '#11140f' }}>{v}</span>;
const detail = (v: ReactNode) => (
  <span style={{ fontSize: 12.5, color: '#414539', fontVariantNumeric: 'tabular-nums' }}>{v}</span>
);

export type RegionTab = { key: string; label: string; sg?: boolean };

export function regionTabsFrom(
  regions?: Array<{ key: string; label: string }>,
): RegionTab[] {
  const masters = regions ?? [
    { key: 'KL', label: 'KL/SEL' }, { key: 'NORTHERN', label: 'Northern' },
    { key: 'SOUTHERN', label: 'Southern' }, { key: 'EAST_COAST', label: 'East Coast' },
    { key: 'EM', label: 'East Malaysia' },
  ];
  return [
    { key: 'ALL', label: 'All' },
    ...masters.map((r) => ({ key: r.key, label: r.label, sg: r.key === 'SG' })),
  ];
}

const STATE_TABS = DELIVERY_STATES;

type SchedMutation = ReturnType<typeof useScheduleDelivery>;

const stopRow = {
  onClick: (e: ReactMouseEvent) => e.stopPropagation(),
  onDoubleClick: (e: ReactMouseEvent) => e.stopPropagation(),
};

type UpdateFieldsMutation = ReturnType<typeof useUpdateDeliveryFields>;

function MessageStatusEditCell({ order, updateFields }: { order: PlanningOrder; updateFields: UpdateFieldsMutation }) {
  if (isAssr(order) || isDp(order) || isProject(order)) {
    return <NotApplicable />;
  }
  return (
    <select
      className={styles.inlineEdit}
      value={order.delivery_message_status ?? ''}
      disabled={updateFields.isPending}
      title="Customer-message workflow status"
      {...stopRow}
      onChange={(e) => {
        const next = e.target.value;
        if ((next || null) === (order.delivery_message_status ?? null)) return;
        updateFields.mutate({ type: 'so', id: order.so_doc_no, deliveryMessageStatus: next || null });
      }}
    >
      <option value="">—</option>
      {order.delivery_message_status
        && !(MESSAGE_STATUSES as readonly string[]).includes(order.delivery_message_status)
        ? <option value={order.delivery_message_status}>{order.delivery_message_status}</option>
        : null}
      {MESSAGE_STATUSES.map((s) => (
        <option key={s} value={s}>{s}</option>
      ))}
    </select>
  );
}

function DeliveryDateEditCell({ order, sched }: { order: PlanningOrder; sched: SchedMutation }) {
  const current = (order.amended_delivery_date ?? '').slice(0, 10);
  const [val, setVal] = useState(current);
  useEffect(() => { setVal(current); }, [current]);
  if (isAssr(order) || isDp(order) || isProject(order)) {
    return detail(fmtDateOrDash(order.amended_delivery_date));
  }
  return (
    <span {...stopRow} style={{ display: 'inline-flex', minWidth: 128 }}>
      <DateField
        fullWidth
        value={val}
        disabled={sched.isPending}
        aria-label="Delivery date"
        onChange={setVal}
        onBlur={() => {
          const next = deliveryDateChange(current, val);
          if (next.changed) sched.mutate({ type: 'so', id: order.so_doc_no, scheduleDate: next.value });
        }}
      />
    </span>
  );
}

function AmendReasonEditCell({ order, updateFields }: { order: PlanningOrder; updateFields: UpdateFieldsMutation }) {
  if (isAssr(order) || (isDp(order) && !order.trip_id) || isProject(order)) return <NotApplicable />;
  const current = order.amend_reason ?? '';
  return (
    <select
      className={styles.inlineEdit}
      value={current}
      disabled={updateFields.isPending}
      title="Amend / reschedule reason"
      {...stopRow}
      onChange={(e) => {
        const next = e.target.value;
        if ((next || null) === (order.amend_reason ?? null)) return;
        updateFields.mutate({ type: 'so', id: order.so_doc_no, amendReason: next || null });
      }}
    >
      <option value="">—</option>
      {current && !(AMEND_REASONS as readonly string[]).includes(current)
        ? <option value={current}>{current}</option>
        : null}
      {AMEND_REASONS.map((r) => (
        <option key={r} value={r}>{r}</option>
      ))}
    </select>
  );
}

function TextEditCell({ order, value, onCommit, placeholder }: {
  order: PlanningOrder; value: string | null; onCommit: (next: string | null) => void; placeholder?: string;
}) {
  if (isAssr(order) || isDp(order) || isProject(order)) return <NotApplicable />;
  return (
    <input
      className={styles.inlineEdit}
      defaultValue={value ?? ''}
      placeholder={placeholder}
      {...stopRow}
      onBlur={(e) => { const v = e.target.value.trim() || null; if (v !== (value ?? null)) onCommit(v); }}
      onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
    />
  );
}

type CrewSeatWrite = (order: PlanningOrder, seat: {
  driver1Id?: string | null; driver2Id?: string | null;
  helper1Id?: string | null; helper2Id?: string | null; lorryId?: string | null;
}) => boolean;

function DriverPickCell({ order, drivers, sched, writeSeat, pending }: {
  order: PlanningOrder; drivers: DriverRow[]; sched: SchedMutation; writeSeat: CrewSeatWrite; pending: boolean;
}) {
  const items = drivers.map((d) => ({ id: d.id, label: d.name }));
  const currentName = order.crew?.driver_1_name ?? null;
  const chosen = crewComboValue(items, currentName);
  const [val, setVal] = useState(chosen);
  useEffect(() => { setVal(chosen); }, [chosen]);
  if (isDp(order) && !order.trip_id) return <NotApplicable />;
  if (isProject(order)) return <span style={{ color: '#767b6e' }}>{order.crew?.driver_1_name || '—'}</span>;
  const assrLeg = isAssr(order);
  return (
    <span {...stopRow} style={{ display: 'inline-flex', minWidth: 150 }}>
      <SearchCombo
        fill aria-label="Driver" placeholder="— pick a driver —"
        options={crewComboOptions(items, currentName)}
        value={val}
        disabled={pending}
        onChange={(picked) => {
          if (picked === KEEP_CURRENT) return;
          const driverId = picked || null;
          if (assrLeg) {
            setVal(picked);
            const driverNameOptimistic = driverId ? (drivers.find((d) => d.id === driverId)?.name ?? null) : null;
            sched.mutate({ type: 'assr', id: String(order.assr_id ?? ''), jobKind: order.job_kind, driverId, driverNameOptimistic });
            return;
          }
          setVal(writeSeat(order, { driver1Id: driverId }) ? picked : chosen);
        }}
      />
    </span>
  );
}

function LorryPickCell({ order, lorries, sched, writeSeat, pending }: {
  order: PlanningOrder; lorries: LorryRow[]; sched: SchedMutation; writeSeat: CrewSeatWrite; pending: boolean;
}) {
  const items = lorries.map((l) => ({ id: l.id, label: l.plate }));
  const currentPlate = order.crew?.lorry_plate ?? null;
  const chosen = crewComboValue(items, currentPlate);
  const [val, setVal] = useState(chosen);
  useEffect(() => { setVal(chosen); }, [chosen]);
  if (isDp(order) && !order.trip_id) return <NotApplicable />;
  if (isProject(order) || isDp(order)) return <span style={{ color: '#767b6e' }}>{order.crew?.lorry_plate || '—'}</span>;
  const assrLeg = isAssr(order);
  return (
    <span {...stopRow} style={{ display: 'inline-flex', minWidth: 150 }}>
      <SearchCombo
        fill aria-label="Lorry plate" placeholder="— pick a lorry —"
        options={crewComboOptions(items, currentPlate)}
        value={val}
        disabled={pending}
        onChange={(picked) => {
          if (picked === KEEP_CURRENT) return;
          const lorryId = picked || null;
          if (assrLeg) {
            setVal(picked);
            const lorryPlateOptimistic = lorryId ? (lorries.find((l) => l.id === lorryId)?.plate ?? null) : null;
            sched.mutate({ type: 'assr', id: String(order.assr_id ?? ''), jobKind: order.job_kind, lorryId, lorryPlateOptimistic });
            return;
          }
          setVal(writeSeat(order, { lorryId }) ? picked : chosen);
        }}
      />
    </span>
  );
}

function HelperPickCell({ order, helpers, writeSeat, pending, slot }: {
  order: PlanningOrder; helpers: HelperRow[]; writeSeat: CrewSeatWrite; pending: boolean; slot: 1 | 2;
}) {
  const items = helpers.map((h) => ({ id: h.id, label: h.name }));
  const currentName = (slot === 1 ? order.crew?.helper_1_name : order.crew?.helper_2_name) ?? null;
  const chosen = crewComboValue(items, currentName);
  const [val, setVal] = useState(chosen);
  useEffect(() => { setVal(chosen); }, [chosen]);
  if (isAssr(order) || isDp(order) || isProject(order)) return <NotApplicable />;
  return (
    <span {...stopRow} style={{ display: 'inline-flex', minWidth: 150 }}>
      <SearchCombo
        fill aria-label={`Helper ${slot}`} placeholder="— pick a helper —"
        options={crewComboOptions(items, currentName)}
        value={val}
        disabled={pending}
        onChange={(picked) => {
          if (picked === KEEP_CURRENT) return;
          const helperId = picked || null;
          const seat = slot === 1 ? { helper1Id: helperId } : { helper2Id: helperId };
          setVal(writeSeat(order, seat) ? picked : chosen);
        }}
      />
    </span>
  );
}

/* Balance source-of-truth (mirrors the SO list's liveBalance, PR #83):
   the payment-totals view's balance_sen_live (local_total − Σpayments) when
   present, else the header's stored balance_sen. */
const liveBalance = (o: PlanningOrder): number =>
  typeof o.balance_sen_live === 'number' ? o.balance_sen_live : o.balance_sen;

type DrillItem = {
  id: string;
  item_code: string | null;
  item_group: string | null;
  description: string | null;
  variants: Record<string, unknown> | null;
  cancelled: boolean | null;
};

const CategoryPill = ({ group }: { group: string | null | undefined }) => {
  const spec = badgeFor(group);
  return (
    <span style={{
      display: 'inline-flex', alignItems: 'center',
      padding: '1px 8px', borderRadius: 999,
      background: spec.bg, color: spec.fg,
      fontFamily: 'var(--font-button)', fontSize: 'var(--fs-10)',
      fontWeight: 700, letterSpacing: '0.06em',
      textTransform: 'uppercase', lineHeight: 1.4, whiteSpace: 'nowrap',
    }}>
      {spec.label}
    </span>
  );
};

const DRILLDOWN_COLUMNS: GridColumn<DrillItem>[] = [
  {
    key: 'group', label: 'Group', width: 90, groupable: true,
    accessor: (it) => <CategoryPill group={it.item_group} />,
    searchValue: (it) => it.item_group ?? '',
    groupValue: (it) => it.item_group ?? '(none)',
    sortFn: (a, b) => (a.item_group ?? '').localeCompare(b.item_group ?? ''),
  },
  {
    key: 'item_code', label: 'Item Code', width: 130,
    accessor: (it) => <span style={{ fontWeight: 700, color: '#0c3f39' }}>{it.item_code ?? '—'}</span>,
    searchValue: (it) => it.item_code ?? '',
    sortFn: (a, b) => (a.item_code ?? '').localeCompare(b.item_code ?? ''),
  },
  {
    key: 'description', label: 'Description', width: 240, minWidth: 180,
    accessor: (it) => {
      const manual = (it.description ?? '').trim();
      if (manual) return <div>{manual}</div>;
      const summary = buildVariantSummary(it.item_group, it.variants);
      return summary ? <div>{summary}</div> : '—';
    },
    searchValue: (it) => `${it.description ?? ''} ${buildVariantSummary(it.item_group, it.variants)}`.trim(),
  },
  {
    key: 'description2', label: 'Description 2', width: 220, minWidth: 160,
    accessor: (it) => {
      const summary = buildVariantSummary(it.item_group, it.variants);
      return summary ? <div>{summary}</div> : <span style={{ color: '#767b6e' }}>—</span>;
    },
    searchValue: (it) => buildVariantSummary(it.item_group, it.variants),
  },
];

const PlanningExpandedLines = ({ docNo }: { docNo: string }) => {
  /* SHARED-QUEUE line fetch — /delivery-planning/:docNo/lines, scoped to the
     caller's ALLOWED companies (not the active one). Lazy on expand, cached by
     doc_no. Using the cross-company endpoint (not the per-company SO detail)
     means a 2990 row opened while browsing as Houzs loads instead of 404ing. */
  const q = useDeliveryPlanningLines(docNo);
  if (q.isLoading) {
    return (
      <div style={{ padding: '8px 12px', fontSize: 'var(--fs-11)', color: '#767b6e' }}>
        Loading lines for {docNo}…
      </div>
    );
  }
  if (q.error) {
    return (
      <div style={{ padding: '8px 12px', fontSize: 'var(--fs-11)', color: '#b8331f' }}>
        Failed to load lines: {q.error instanceof Error ? q.error.message : String(q.error)}
      </div>
    );
  }
  const allItems = (q.data ?? []) as DrillItem[];
  const items = allItems.filter((it) => !it.cancelled);

  if (items.length === 0) {
    return (
      <div style={{ padding: '8px 12px', fontSize: 'var(--fs-11)', color: '#767b6e' }}>
        No line items.
      </div>
    );
  }

  return (
    <div style={{
      padding: 'var(--space-2) var(--space-3) var(--space-2) 40px',
      background: 'rgb(var(--eng-surface))',
    }}>
      <DataGridCompat<DrillItem>
        rows={items}
        columns={DRILLDOWN_COLUMNS}
        storageKey="delivery-planning-drilldown-grid.v1"
        rowKey={(it) => it.id}
        embedded
        groupBanner={false}
      />
    </div>
  );
};

type ContextMenuItems = GridContextMenuItem[];

export type DeliveryBoardStateTabs = {
  activeState: string;
  onStateChange: (state: string) => void;
};

export type DeliveryPlanningBoardProps = {
  orders: PlanningOrder[];
  counts: Record<string, number>;
  regionTabs: RegionTab[];
  activeRegion: string;
  onRegionChange: (region: string) => void;
  isLoading?: boolean;
  error?: unknown;

  stateTabs?: DeliveryBoardStateTabs;

  selectedKeys: Set<string>;
  onToggle: (key: string) => void;
  onToggleAll: (keys: string[], allSelected: boolean) => void;
  onClearSelection: () => void;

  sched: SchedMutation;
  drivers: DriverRow[];
  lorries: LorryRow[];
  msgStatuses?: Record<string, { success: boolean; http_code: number | null; created_at: string }>;

  bulkExtras?: ReactNode;

  onRowDoubleClick?: (order: PlanningOrder) => void;
  contextMenu?: (order: PlanningOrder) => ContextMenuItems;

  onRowClick?: (order: PlanningOrder) => void;
  scrollToRow?: { key: string; nonce: number } | null;
  visibleColumnsOverride?: readonly string[] | null;
  onUserAdjustColumns?: () => void;

  storageKey?: string;
  exportName?: string;
  searchPlaceholder?: string;
  emptyMessage?: string;
  layoutPresets?: LayoutSeed[];
  initialRowLimit?: number;
  onRowReorder?: (orderedKeys: string[]) => void;

  defaultSort?: (a: PlanningOrder, b: PlanningOrder) => number;
};

export const soDocNosFromSelection = (selectedKeys: Set<string>): string[] =>
  [...selectedKeys].filter((k) => k.startsWith('so:')).map((k) => k.slice(3));

export function DeliveryPlanningBoard({
  orders,
  counts,
  regionTabs,
  activeRegion,
  onRegionChange,
  isLoading,
  error,
  stateTabs,
  selectedKeys,
  onToggle,
  onToggleAll,
  onClearSelection,
  sched,
  drivers,
  lorries,
  msgStatuses,
  bulkExtras,
  onRowDoubleClick,
  contextMenu,
  onRowClick,
  scrollToRow,
  visibleColumnsOverride,
  onUserAdjustColumns,
  storageKey = 'dg-delivery-planning-v2',
  exportName = 'DeliveryPlanning',
  searchPlaceholder = 'Search SO / ref / customer / phone…',
  emptyMessage = 'No orders need delivering in this view.',
  defaultSort,
  layoutPresets,
  initialRowLimit,
  onRowReorder,
}: DeliveryPlanningBoardProps) {
  const askConfirm = useConfirm();
  const notify = useNotify();
  const { nameOf: salespersonNameOf } = useStaffLookup();
  const updateFields = useUpdateDeliveryFields();
  const assignCrew = useAssignDoCrew();
  const updateTrip = useUpdateTrip();
  const helpers = useHelpers().data ?? [];
  const writeCrewSeat: CrewSeatWrite = (order, seat) => {
    if (isDp(order) && order.trip_id) {
      updateTrip.mutate({ id: order.trip_id, ...(seat.driver1Id !== undefined ? { driverId: seat.driver1Id } : {}),
        ...(seat.helper1Id !== undefined ? { helper1Id: seat.helper1Id } : {}), ...(seat.helper2Id !== undefined ? { helper2Id: seat.helper2Id } : {}) });
      return true;
    }
    const doId = latestDoId(order.delivery_orders);
    if (!doId) {
      void notify({ title: 'Create a delivery order first', body: 'This order has no delivery order yet, so crew cannot be saved. Create a DO first.' });
      return false;
    }
    assignCrew.mutate({ doId, ...seat });
    return true;
  };
  const crewPending = assignCrew.isPending || sched.isPending || updateTrip.isPending;
  const rowMarks = useDeliveryRowMarks().data;
  const bulkSetMark = useBulkSetRowMark();
  const bulkClearMark = useBulkClearRowMark();
  const markBusy = bulkSetMark.isPending || bulkClearMark.isPending;

  const isEmSg = activeRegion === 'EM' || activeRegion === 'SG';

  const activeState = stateTabs?.activeState ?? 'ALL';
  const rows = useMemo<PlanningOrder[]>(
    () => (!stateTabs || activeState === 'ALL' ? orders : orders.filter((o) => o.delivery_state === activeState)),
    [orders, stateTabs, activeState],
  );

  const selectedSoDocNos = (): string[] => soDocNosFromSelection(selectedKeys);

  const pendingSplit = useMemo(() => {
    const split = { PENDING_DATE: 0, DATE_ARRANGED: 0, PENDING_TIME: 0, TIME_ARRANGED: 0 };
    for (const o of orders) {
      if (o.delivery_state !== 'PENDING_SCHEDULE') continue;
      const side = dateArrangementOf(o);
      if (side == null) continue;
      split[side] += 1;
      if (o.arrangement_stage === 'PENDING_TIME') split.PENDING_TIME += 1;
      else if (o.arrangement_stage === 'TIME_ARRANGED') split.TIME_ARRANGED += 1;
    }
    return split;
  }, [orders]);

  type BulkField = 'STATUS' | 'DATE' | 'DRIVER' | 'LORRY';
  const [bulkField, setBulkField] = useState<BulkField>('STATUS');
  const [bulkValue, setBulkValue] = useState<string>('');
  const [bulkBusy, setBulkBusy] = useState(false);

  const changeBulkField = (f: BulkField) => { setBulkField(f); setBulkValue(''); };

  const applyBulk = async () => {
    const docNos = selectedSoDocNos();
    if (docNos.length === 0 || bulkBusy) return;

    const patch: Partial<Parameters<typeof sched.mutateAsync>[0]> = {};
    let valueLabel = '';
    if (bulkField === 'STATUS') {
      if (!bulkValue) return;
      patch.deliveryState = bulkValue as DeliveryState;
      valueLabel = DELIVERY_STATE_LABEL[bulkValue as DeliveryState];
    } else if (bulkField === 'DATE') {
      patch.scheduleDate = bulkValue || null;
      valueLabel = bulkValue || '(cleared)';
    } else if (bulkField === 'DRIVER') {
      patch.driverId = bulkValue || null;
      patch.driverNameOptimistic = bulkValue ? (drivers.find((d) => d.id === bulkValue)?.name ?? null) : null;
      valueLabel = bulkValue ? (drivers.find((d) => d.id === bulkValue)?.name ?? bulkValue) : '(none)';
    } else {
      patch.lorryId = bulkValue || null;
      patch.lorryPlateOptimistic = bulkValue ? (lorries.find((l) => l.id === bulkValue)?.plate ?? null) : null;
      valueLabel = bulkValue ? (lorries.find((l) => l.id === bulkValue)?.plate ?? bulkValue) : '(none)';
    }

    const fieldLabel = bulkField === 'STATUS' ? 'Status' : bulkField === 'DATE' ? 'Delivery date' : bulkField === 'DRIVER' ? 'Driver' : 'Lorry';
    if (!(await askConfirm({
      title: `Set ${fieldLabel} on ${docNos.length} order${docNos.length === 1 ? '' : 's'}?`,
      body: `${fieldLabel} → ${valueLabel} will be applied to every selected order.`,
      confirmLabel: `Apply to ${docNos.length}`,
    }))) return;

    setBulkBusy(true);
    let ok = 0;
    const failed: string[] = [];
    const LIMIT = 4;
    try {
      for (let i = 0; i < docNos.length; i += LIMIT) {
        const batch = docNos.slice(i, i + LIMIT);
        await Promise.all(batch.map(async (docNo) => {
          try {
            await sched.mutateAsync({ type: 'so', id: docNo, ...patch });
            ok += 1;
          } catch (e) {
            failed.push(`${docNo} (${e instanceof Error ? e.message : 'Something went wrong.'})`);
          }
        }));
      }
    } finally {
      setBulkBusy(false);
    }
    onClearSelection();
    setBulkValue('');
    const parts = [`${fieldLabel} set to ${valueLabel} on ${ok} order${ok === 1 ? '' : 's'}.`];
    if (failed.length > 0) parts.push(`Failed ${failed.length}: ${failed.join('; ')}.`);
    notify({
      title: failed.length > 0 ? 'Bulk update finished with errors' : 'Bulk update complete',
      body: parts.join(' '),
      tone: failed.length > 0 ? 'error' : 'info',
    });
  };

  const columns = useMemo<GridColumn<PlanningOrder>[]>(() => {
    const DP_DEFAULT_ORDER = [
      'delivery_message_status',
      'row_type', 'company_code', 'so_doc_no', 'do', 'so_date', 'so_ref', 'branding',
      'debtor_name', 'phone', 'venue', 'salesperson',
      'total_amount', 'balance_sen', 'stock_remark',
      'processing_date', 'customer_delivery_date', 'amended_delivery_date',
      'amend_date_from_customer', 'amend_reason', 'time_confirmed',
      'house_type', 'replacement_disposal', 'disposal_request',
      'po_nos', 'address', 'postcode', 'region',
      'warehouse', 'time_range', 'departure_at', 'arrival_at',
      'shipout_date', 'eta_arriving_port', 'arrives_em_warehouse_date',
      'em_delivery_status', 'consignment_no', 'vessel_voyage', 'etd_port_klang',
      'bs_delivery_date', 'esb_remarks', 'bs_remarks', 'ctn',
      'trip_no', 'lorry', 'driver', 'driver_ic', 'driver_contact', 'driver_2', 'helper_1', 'helper_2',
      'dp_remark', 'do_date', 'delivered_at',
      'wa_message', 'pod', 'delivery_substatus',
    ];
    const pos = new Map(DP_DEFAULT_ORDER.map((k, i) => [k, i] as const));
    const cols: GridColumn<PlanningOrder>[] = [
    {
      key: 'row_type', label: 'Job Type', width: 130, groupable: true,
      accessor: (o) => <TypeChip order={o} />,
      searchValue: (o) => (isDp(o) || isProject(o) ? dpLabel(o)
        : isAssr(o) ? `${assrJobKindLabel(o.job_kind)} ${o.job_kind === 'customer_pickup' ? 'cust. pickup customer pickup' : o.job_kind === 'delivery' ? 'delivery' : ''}`.trim()
        : 'SO delivery'),
      groupValue: (o) => (isDp(o) || isProject(o) ? dpLabel(o) : isAssr(o) ? assrJobKindLabel(o.job_kind) : 'SO delivery'),
      exportValue: (o) => (isDp(o) || isProject(o) ? dpLabel(o) : isAssr(o) ? assrJobKindLabel(o.job_kind) : 'SO delivery'),
    },
    {
      key: 'so_doc_no', label: 'SO No.', width: 150, sortable: true,
      accessor: (o) => (
        <span style={{ display: 'inline-flex', alignItems: 'center', ...DOCNO_STYLE }}>
          {isDp(o) ? (o.dp_no ?? '— not scheduled') : isAssr(o) ? (o.ref ?? '—') : o.so_doc_no}
        </span>
      ),
      searchValue: (o) => (isAssr(o) ? (o.ref ?? '') : o.so_doc_no),
      exportValue: (o) => (isAssr(o) ? (o.ref ?? '') : o.so_doc_no),
      sortFn: (a, b) => (isAssr(a) ? (a.ref ?? '') : a.so_doc_no).localeCompare(isAssr(b) ? (b.ref ?? '') : b.so_doc_no),
    },
    {
      key: 'company_code', label: 'Company', width: 90, groupable: true, defaultHidden: true,
      accessor: (o) => <CompanyBadge code={o.company_code ?? null} />,
      searchValue: (o) => o.company_code ?? '',
      groupValue: (o) => o.company_code ?? '(none)',
      exportValue: (o) => o.company_code ?? '',
    },
    {
      key: 'debtor_name', label: 'Customer Name', width: 200, sortable: true, groupable: true,
      accessor: (o) => strong(o.debtor_name ?? o.debtor_code ?? '—'),
      searchValue: (o) => `${o.debtor_name ?? ''} ${o.debtor_code ?? ''}`.trim(),
      groupValue: (o) => o.debtor_name ?? o.debtor_code ?? '(none)',
      sortFn: (a, b) => (a.debtor_name ?? '').localeCompare(b.debtor_name ?? ''),
    },
    {
      key: 'salesperson', label: 'Salesperson', width: 150, sortable: true, groupable: true,
      accessor: (o) => (o.row_type !== 'so' ? <NotApplicable /> : detail(salespersonNameOf(o.agent, o.salesperson_id, '—'))),
      searchValue: (o) => (o.row_type !== 'so' ? '' : salespersonNameOf(o.agent, o.salesperson_id, '')),
      groupValue: (o) => (o.row_type !== 'so' ? '(n/a)' : salespersonNameOf(o.agent, o.salesperson_id, '(none)')),
      exportValue: (o) => (o.row_type !== 'so' ? '' : salespersonNameOf(o.agent, o.salesperson_id, '')),
      sortFn: (a, b) => salespersonNameOf(a.agent, a.salesperson_id, '').localeCompare(salespersonNameOf(b.agent, b.salesperson_id, '')),
    },
    {
      key: 'venue', label: 'Venue', width: 160, groupable: true, defaultHidden: true,
      accessor: (o) => detail(o.venue?.trim() || '—'),
      searchValue: (o) => o.venue ?? '',
      groupValue: (o) => o.venue?.trim() || '(none)',
      exportValue: (o) => o.venue ?? '',
    },
    {
      key: 'phone', label: 'Phone', width: 150,
      accessor: (o) => detail(formatPhone(o.phone) || '—'),
      searchValue: (o) => o.phone ?? '',
    },
    {
      key: 'wa_message', label: 'Send Status', width: 130,
      accessor: (o) => {
        if (o.row_type !== 'so') return '—';
        const s = msgStatuses?.[o.so_doc_no];
        const failed = s ? !s.success : false;
        return (
          <span style={{ fontWeight: 600, color: failed ? '#b3261e' : '#2e7d32' }}>
            {failed ? 'Failed' : 'Done All'}
          </span>
        );
      },
      searchValue: (o) => {
        if (o.row_type !== 'so') return '';
        const s = msgStatuses?.[o.so_doc_no];
        return s && !s.success ? 'Failed' : 'Done All';
      },
      exportValue: (o) => {
        if (o.row_type !== 'so') return '';
        const s = msgStatuses?.[o.so_doc_no];
        return s && !s.success ? 'Failed' : 'Done All';
      },
    },
    {
      key: 'pod', label: 'POD', width: 110, groupable: true,
      accessor: (o) => <PodCell o={o} />,
      groupValue: (o) => (o.row_type !== 'so' ? '(n/a)' : o.has_pod ? 'POD' : o.delivery_state === 'DELIVERED' ? 'No POD' : '—'),
      searchValue: (o) => (o.has_pod ? 'POD proof of delivery' : o.delivery_state === 'DELIVERED' ? 'No POD' : ''),
      exportValue: (o) => (o.has_pod ? 'POD' : o.delivery_state === 'DELIVERED' ? 'No POD' : ''),
    },
    {
      key: 'delivered_at', label: 'Delivered At', width: 150, sortable: true, defaultHidden: true,
      accessor: (o) => (o.row_type !== 'so' ? <NotApplicable /> : detail(dtOrDash(o.delivered_at ?? null))),
      searchValue: (o) => o.delivered_at ?? '',
      exportValue: (o) => (o.delivered_at ? fmtDateTime(o.delivered_at) : ''),
      sortFn: (a, b) => String(a.delivered_at ?? '').localeCompare(String(b.delivered_at ?? '')),
    },
    {
      key: 'branding', label: 'Branding', width: 130, groupable: true,
      accessor: (o) => detail(o.branding ?? '—'),
      searchValue: (o) => o.branding ?? '',
      groupValue: (o) => o.branding ?? '(none)',
    },
    {
      key: 'address', label: 'Address', width: 220,
      accessor: (o) => detail(o.address ?? '—'),
      searchValue: (o) => o.address ?? '',
    },
    {
      key: 'postcode', label: 'Postcode', width: 100,
      accessor: (o) => detail(o.postcode ?? '—'),
      searchValue: (o) => o.postcode ?? '',
    },
    {
      key: 'house_type', label: 'Building Type', width: 130, groupable: true,
      accessor: (o) => o.house_type ?? '—',
      searchValue: (o) => o.house_type ?? '',
      groupValue: (o) => o.house_type ?? '(none)',
    },
    {
      key: 'replacement_disposal', label: 'New House / Replacement', width: 180,
      accessor: (o) => o.replacement_disposal ?? '—',
      searchValue: (o) => o.replacement_disposal ?? '',
    },
    {
      key: 'so_ref', label: 'Ref No.', width: 140, groupable: true,
      accessor: (o) => o.so_ref ?? '—',
      searchValue: (o) => o.so_ref ?? '',
      groupValue: (o) => o.so_ref ?? '(none)',
    },
    {
      key: 'region', label: 'State', width: 140, sortable: true, groupable: true,
      accessor: (o) => detail(o.customer_state?.trim() || '—'),
      searchValue: (o) => o.customer_state ?? '',
      groupValue: (o) => o.customer_state?.trim() || '(none)',
      exportValue: (o) => o.customer_state ?? '',
      sortFn: (a, b) => (a.customer_state ?? '').localeCompare(b.customer_state ?? ''),
    },
    {
      key: 'warehouse', label: 'Warehouse', width: 150, sortable: true, groupable: true, defaultHidden: true,
      accessor: (o) => o.warehouse_code ?? '—',
      searchValue: (o) => `${o.warehouse_code ?? ''} ${o.warehouse_name ?? ''}`.trim(),
      groupValue: (o) => o.warehouse_code ?? '(none)',
    },
    {
      key: 'so_date', label: 'SO Date', width: 120, sortable: true,
      accessor: (o) => detail(fmtDateOrDash(o.so_date)),
      searchValue: (o) => o.so_date ?? '',
      sortFn: (a, b) => String(a.so_date ?? '').localeCompare(String(b.so_date ?? '')),
      filterType: 'date', dateValue: (o) => o.so_date,
    },
    {
      key: 'processing_date', label: 'Processing Date', width: 140, sortable: true,
      accessor: (o) => (o.row_type !== 'so' ? <NotApplicable /> : detail(fmtDateOrDash(o.processing_date))),
      searchValue: (o) => (o.row_type !== 'so' ? '' : (o.processing_date ?? '')),
      exportValue: (o) => (o.row_type !== 'so' ? '' : (o.processing_date ?? '')),
      sortFn: (a, b) => String(a.row_type === 'so' ? a.processing_date ?? '' : '').localeCompare(String(b.row_type === 'so' ? b.processing_date ?? '' : '')),
      filterType: 'date', dateValue: (o) => (o.row_type !== 'so' ? null : o.processing_date),
    },
    {
      key: 'customer_delivery_date', label: 'Expected Delivery Date', width: 150, sortable: true,
      accessor: (o) => detail(fmtDateOrDash(o.customer_delivery_date)),
      searchValue: (o) => o.customer_delivery_date ?? '',
      sortFn: (a, b) => String(a.customer_delivery_date ?? '').localeCompare(String(b.customer_delivery_date ?? '')),
      filterType: 'date', dateValue: (o) => o.customer_delivery_date,
    },
    {
      key: 'amended_delivery_date', label: 'Delivery Date', width: 150, sortable: true,
      accessor: (o) => <DeliveryDateEditCell order={o} sched={sched} />,
      searchValue: (o) => o.amended_delivery_date ?? '',
      sortFn: (a, b) => String(a.amended_delivery_date ?? '').localeCompare(String(b.amended_delivery_date ?? '')),
      filterType: 'date', dateValue: (o) => o.amended_delivery_date,
    },
    {
      key: 'amend_date_from_customer', label: 'Customer Request Date', width: 140, sortable: true,
      accessor: (o) => detail(fmtDateOrDash(o.amend_date_from_customer)),
      searchValue: (o) => o.amend_date_from_customer ?? '',
      sortFn: (a, b) => String(a.amend_date_from_customer ?? '').localeCompare(String(b.amend_date_from_customer ?? '')),
      filterType: 'date', dateValue: (o) => o.amend_date_from_customer,
    },
    {
      key: 'amend_reason', label: 'Amend Reason', width: 220,
      accessor: (o) => <AmendReasonEditCell order={o} updateFields={updateFields} />,
      searchValue: (o) => o.amend_reason ?? '',
      exportValue: (o) => o.amend_reason ?? '',
    },
    {
      key: 'disposal_request', label: 'Disposal Request', width: 180,
      accessor: (o) => <TextEditCell order={o} value={o.disposal_request} onCommit={(v) => updateFields.mutate({ type: 'so', id: o.so_doc_no, disposalRequest: v })} placeholder="Disposal…" />,
      searchValue: (o) => o.disposal_request ?? '',
      exportValue: (o) => o.disposal_request ?? '',
    },
    {
      key: 'dp_remark', label: 'Remarks', width: 200, defaultHidden: true,
      accessor: (o) => <TextEditCell order={o} value={o.dp_remark} onCommit={(v) => updateFields.mutate({ type: 'so', id: o.so_doc_no, dpRemark: v })} placeholder="Remarks…" />,
      searchValue: (o) => o.dp_remark ?? '',
      exportValue: (o) => o.dp_remark ?? '',
    },
    {
      key: 'stock_remark', label: 'Stock', width: 170, groupable: true,
      accessor: (o) => (isAssr(o) || isDp(o) ? <NotApplicable /> : (
        <StockRemarkPill remark={o.stock_remark || o.stock_status} />
      )),
      searchValue: (o) => (isAssr(o) || isDp(o) ? '' : `${o.stock_remark} ${o.stock_status}`.trim()),
      sortFn: (a, b) => stockRemarkSortFn(a.stock_remark || a.stock_status, b.stock_remark || b.stock_status),
      groupValue: (o) => (isAssr(o) || isDp(o) ? '(n/a)' : o.stock_status),
    },
    {
      key: 'delivery_message_status', label: 'Delivery Message Status', width: 220, sortable: true, groupable: true,
      accessor: (o) => <MessageStatusEditCell order={o} updateFields={updateFields} />,
      searchValue: (o) => o.delivery_message_status ?? '',
      groupValue: (o) => o.delivery_message_status ?? '(none)',
      exportValue: (o) => o.delivery_message_status ?? '',
      sortFn: (a, b) => (a.delivery_message_status ?? '').localeCompare(b.delivery_message_status ?? ''),
    },
    {
      key: 'trip_no', label: 'Trip No.', width: 130, groupable: true, defaultHidden: true,
      accessor: (o) => (o.trip_no
        ? <span style={{ fontVariantNumeric: 'tabular-nums', fontWeight: 600 }}>{o.trip_no}</span>
        : <NotApplicable />),
      searchValue: (o) => o.trip_no ?? '',
      groupValue: (o) => o.trip_no ?? '(no trip)',
      exportValue: (o) => o.trip_no ?? '',
    },
    {
      key: 'delivery_substatus', label: 'Remark 4', width: 150, groupable: true, defaultHidden: true,
      accessor: (o) => <SubstatusPill value={o.delivery_substatus} />,
      searchValue: (o) => o.delivery_substatus ?? '',
      groupValue: (o) => o.delivery_substatus ?? '(none)',
      exportValue: (o) => o.delivery_substatus ?? '',
    },
    {
      key: 'time_range', label: 'Time Slot', width: 130, defaultHidden: true,
      accessor: (o) => (
        <TextEditCell order={o} value={o.time_range} placeholder="e.g. 2-4pm"
          onCommit={(v) => updateFields.mutate(
            { type: 'so', id: o.so_doc_no, timeRange: v },
            { onSuccess: (res) => { if (res.no_do_hint) void notify({ title: 'Saved (partly)', body: res.no_do_hint }); } },
          )} />
      ),
      searchValue: (o) => o.time_range ?? '',
    },
    {
      key: 'time_confirmed', label: 'Time Confirmed', width: 130, align: 'right', defaultHidden: true,
      accessor: (o) => (o.time_confirmed == null ? '—' : o.time_confirmed ? 'Yes' : 'No'),
      searchValue: (o) => (o.time_confirmed == null ? '' : o.time_confirmed ? 'Yes' : 'No'),
    },
    {
      key: 'arrival_at', label: 'Arrived At', width: 150, sortable: true, defaultHidden: true,
      accessor: (o) => dtOrDash(o.arrival_at),
      searchValue: (o) => o.arrival_at ?? '',
      sortFn: (a, b) => String(a.arrival_at ?? '').localeCompare(String(b.arrival_at ?? '')),
    },
    {
      key: 'departure_at', label: 'Departed At', width: 150, sortable: true, defaultHidden: true,
      accessor: (o) => dtOrDash(o.departure_at),
      searchValue: (o) => o.departure_at ?? '',
      sortFn: (a, b) => String(a.departure_at ?? '').localeCompare(String(b.departure_at ?? '')),
    },
    {
      key: 'shipout_date', label: 'Ship-out Date', width: 120, sortable: true, defaultHidden: !isEmSg,
      accessor: (o) => detail(fmtDateOrDash(o.shipout_date)),
      searchValue: (o) => o.shipout_date ?? '',
      sortFn: (a, b) => String(a.shipout_date ?? '').localeCompare(String(b.shipout_date ?? '')),
      filterType: 'date', dateValue: (o) => o.shipout_date,
    },
    {
      key: 'eta_arriving_port', label: 'ETA Port', width: 150, defaultHidden: !isEmSg,
      accessor: (o) => o.eta_arriving_port ?? '—',
      searchValue: (o) => o.eta_arriving_port ?? '',
    },
    {
      key: 'arrives_em_warehouse_date', label: 'Arrives EM Warehouse', width: 150, sortable: true, defaultHidden: !isEmSg,
      accessor: (o) => detail(fmtDateOrDash(o.arrives_em_warehouse_date)),
      searchValue: (o) => o.arrives_em_warehouse_date ?? '',
      sortFn: (a, b) => String(a.arrives_em_warehouse_date ?? '').localeCompare(String(b.arrives_em_warehouse_date ?? '')),
      filterType: 'date', dateValue: (o) => o.arrives_em_warehouse_date,
    },
    {
      key: 'em_delivery_status', label: 'EM Delivery Status', width: 170, groupable: true, defaultHidden: !isEmSg,
      accessor: (o) => o.em_delivery_status ?? '—',
      searchValue: (o) => o.em_delivery_status ?? '',
    },
    {
      key: 'consignment_no', label: 'Consignment No', width: 150, defaultHidden: !isEmSg,
      accessor: (o) => o.consignment_no ?? '—',
      searchValue: (o) => o.consignment_no ?? '',
    },
    {
      key: 'vessel_voyage', label: 'Vessel & Voyage', width: 170, defaultHidden: !isEmSg,
      accessor: (o) => o.vessel_voyage ?? '—',
      searchValue: (o) => o.vessel_voyage ?? '',
    },
    {
      key: 'etd_port_klang', label: 'ETD Port Klang', width: 130, sortable: true, defaultHidden: !isEmSg,
      accessor: (o) => detail(fmtDateOrDash(o.etd_port_klang)),
      searchValue: (o) => o.etd_port_klang ?? '',
      sortFn: (a, b) => String(a.etd_port_klang ?? '').localeCompare(String(b.etd_port_klang ?? '')),
      filterType: 'date', dateValue: (o) => o.etd_port_klang,
    },
    {
      key: 'bs_delivery_date', label: 'BS Delivery Date', width: 140, sortable: true, defaultHidden: !isEmSg,
      accessor: (o) => detail(fmtDateOrDash(o.bs_delivery_date)),
      searchValue: (o) => o.bs_delivery_date ?? '',
      sortFn: (a, b) => String(a.bs_delivery_date ?? '').localeCompare(String(b.bs_delivery_date ?? '')),
      filterType: 'date', dateValue: (o) => o.bs_delivery_date,
    },
    {
      key: 'esb_remarks', label: 'ESB Remarks', width: 180, defaultHidden: !isEmSg,
      accessor: (o) => o.esb_remarks ?? '—',
      searchValue: (o) => o.esb_remarks ?? '',
    },
    {
      key: 'bs_remarks', label: 'BS Remarks', width: 180, defaultHidden: !isEmSg,
      accessor: (o) => o.bs_remarks ?? '—',
      searchValue: (o) => o.bs_remarks ?? '',
    },
    {
      key: 'ctn', label: 'CTN', width: 90, defaultHidden: !isEmSg,
      accessor: (o) => o.ctn ?? '—',
      searchValue: (o) => o.ctn ?? '',
    },
    {
      key: 'driver', label: 'Driver', width: 170, defaultHidden: true,
      accessor: (o) => <DriverPickCell order={o} drivers={drivers} sched={sched} writeSeat={writeCrewSeat} pending={crewPending} />,
      searchValue: (o) => o.crew?.driver_1_name ?? '',
      exportValue: (o) => o.crew?.driver_1_name ?? '',
    },
    {
      key: 'driver_ic', label: 'Driver IC', width: 140, defaultHidden: true,
      accessor: (o) => o.crew?.driver_1_ic || <span style={{ color: '#767b6e' }}>—</span>,
      searchValue: (o) => o.crew?.driver_1_ic ?? '',
    },
    {
      key: 'driver_contact', label: 'Driver Contact', width: 150, defaultHidden: true,
      accessor: (o) => (o.crew?.driver_1_contact ? formatPhone(o.crew.driver_1_contact) || o.crew.driver_1_contact : <span style={{ color: '#767b6e' }}>—</span>),
      searchValue: (o) => o.crew?.driver_1_contact ?? '',
    },
    {
      key: 'driver_2', label: 'Driver 2', width: 150, defaultHidden: true,
      accessor: (o) => o.crew?.driver_2_name || <span style={{ color: '#767b6e' }}>—</span>,
      searchValue: (o) => o.crew?.driver_2_name ?? '',
    },
    {
      key: 'helper_1', label: 'Helper 1', width: 160, defaultHidden: true,
      accessor: (o) => <HelperPickCell order={o} helpers={helpers} writeSeat={writeCrewSeat} pending={crewPending} slot={1} />,
      searchValue: (o) => o.crew?.helper_1_name ?? '',
      exportValue: (o) => o.crew?.helper_1_name ?? '',
    },
    {
      key: 'helper_2', label: 'Helper 2', width: 160, defaultHidden: true,
      accessor: (o) => <HelperPickCell order={o} helpers={helpers} writeSeat={writeCrewSeat} pending={crewPending} slot={2} />,
      searchValue: (o) => o.crew?.helper_2_name ?? '',
      exportValue: (o) => o.crew?.helper_2_name ?? '',
    },
    {
      key: 'lorry', label: 'Lorry Plate', width: 160, defaultHidden: true,
      accessor: (o) => <LorryPickCell order={o} lorries={lorries} sched={sched} writeSeat={writeCrewSeat} pending={crewPending} />,
      searchValue: (o) => o.crew?.lorry_plate ?? '',
      exportValue: (o) => o.crew?.lorry_plate ?? '',
    },
    {
      key: 'total_amount', label: 'Total Amount', width: 140, align: 'right', sortable: true,
      accessor: (o) => (o.row_type !== 'so' ? <NotApplicable /> : (
        <span style={MONEY_STYLE}>{fmtSen(o.local_total_sen)}</span>
      )),
      searchValue: (o) => (o.row_type !== 'so' ? '' : String(o.local_total_sen)),
      exportValue: (o) => (o.row_type !== 'so' ? '' : o.local_total_sen / 100),
      exportFormat: 'money',
      sortFn: (a, b) => a.local_total_sen - b.local_total_sen,
      numberValue: (o) => (o.row_type !== 'so' ? null : o.local_total_sen / 100),
    },
    {
      key: 'balance_sen', label: 'Balance', width: 130, align: 'right', sortable: true,
      accessor: (o) => (
        <span style={{
          ...MONEY_STYLE,
          color: liveBalance(o) < 0 ? 'var(--c-festive-b, #B8331F)' : liveBalance(o) > 0 ? '#11140f' : '#767b6e',
        }}>
          {fmtSen(liveBalance(o))}
        </span>
      ),
      searchValue: (o) => String(liveBalance(o)),
      exportValue: (o) => liveBalance(o) / 100,
      exportFormat: 'money',
      sortFn: (a, b) => liveBalance(a) - liveBalance(b),
      numberValue: (o) => liveBalance(o) / 100,
    },
    {
      key: 'do', label: 'DO No.', width: 130, groupable: true,
      accessor: (o) => (o.delivery_orders.length > 0
        ? <span style={DOCNO_STYLE}>{o.delivery_orders.map((d) => d.do_number).join(', ')}</span>
        : '—'),
      searchValue: (o) => o.delivery_orders.map((d) => d.do_number).join(' '),
    },
    {
      key: 'po_nos', label: 'PO No.', width: 150, groupable: true,
      accessor: (o) => (o.po_nos?.length ? <span style={DOCNO_STYLE}>{o.po_nos.join(', ')}</span> : '—'),
      searchValue: (o) => (o.po_nos ?? []).join(' '),
      groupValue: (o) => (o.po_nos?.length ? o.po_nos.join(', ') : '(none)'),
    },
    {
      key: 'do_date', label: 'DO Date', width: 120, sortable: true, defaultHidden: true,
      accessor: (o) => detail(fmtDateOrDash(o.do_date)),
      searchValue: (o) => o.do_date ?? '',
      sortFn: (a, b) => String(a.do_date ?? '').localeCompare(String(b.do_date ?? '')),
      filterType: 'date', dateValue: (o) => o.do_date,
    },
    ];
    return cols.sort((a, b) => (pos.get(a.key) ?? 999) - (pos.get(b.key) ?? 999));
  }, [isEmSg, sched, updateFields, drivers, lorries, msgStatuses, salespersonNameOf]); // eslint-disable-line react-hooks/exhaustive-deps

  const overlayHidden = useMemo<string[] | undefined>(() => {
    if (!visibleColumnsOverride || visibleColumnsOverride.length === 0) return undefined;
    const keep = new Set(visibleColumnsOverride);
    return columns.map((c) => c.key).filter((k) => !keep.has(k));
  }, [columns, visibleColumnsOverride]);

  return (
    <div className="space-y-4">
      {stateTabs && (
        <div className="flex flex-wrap items-center gap-2 w-fit max-w-full rounded-lg border border-border bg-surface px-1">
          {([{ key: 'ALL' as const, label: 'All' },
             ...STATE_TABS.map((s) => ({ key: s, label: DELIVERY_STATE_LABEL[s] }))]
          ).map((t) => {
            const active = activeState === t.key;
            const overdue = t.key === 'OVERDUE';
            return (
              <button
                key={t.key}
                type="button"
                className={[
                  'inline-flex h-[34px] items-center gap-2 whitespace-nowrap border-b-2 px-3 max-sm:h-11 text-[12px] font-semibold transition-colors duration-150',
                  overdue
                    ? 'text-err'
                    : active
                      ? 'text-primary-ink'
                      : 'text-ink-muted hover:text-ink',
                  active
                    ? (overdue ? 'border-err' : 'border-primary-ink')
                    : 'border-transparent',
                ].join(' ')}
                onClick={() => stateTabs.onStateChange(t.key)}
              >
                {t.label}
                <span
                  className={[
                    'inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-full px-[5px] font-mono text-[11px] font-bold tabular-nums',
                    active
                      ? (overdue ? 'bg-err/10 text-err' : 'bg-primary-soft text-primary-ink')
                      : 'bg-surface-dim text-ink-muted',
                  ].join(' ')}
                >
                  {counts[t.key] ?? 0}
                </span>
              </button>
            );
          })}
        </div>
      )}

      {stateTabs && activeState === 'PENDING_SCHEDULE' && (
        <div className="text-[12px] text-ink-muted">
          <span className="font-semibold text-ink-secondary">{DATE_ARRANGEMENT_LABEL.PENDING_DATE}</span>
          {' '}{pendingSplit.PENDING_DATE}
          <span className="px-1.5">&middot;</span>
          <span className="font-semibold text-ink-secondary">{DATE_ARRANGEMENT_LABEL.DATE_ARRANGED}</span>
          {' '}{pendingSplit.DATE_ARRANGED}
          {' '}
          <span>
            ({ARRANGEMENT_STAGE_LABEL.PENDING_TIME} {pendingSplit.PENDING_TIME}
            {' '}&middot; {ARRANGEMENT_STAGE_LABEL.TIME_ARRANGED} {pendingSplit.TIME_ARRANGED})
          </span>
        </div>
      )}

      <div className={styles.regionChips}>
        {regionTabs.map((r) => (
          <button
            key={r.key}
            type="button"
            className={[
              styles.regionChip,
              r.sg ? styles.regionChipSg : '',
              activeRegion === r.key ? styles.regionChipActive : '',
            ].filter(Boolean).join(' ')}
            onClick={() => onRegionChange(r.key)}
          >
            {r.label}
          </button>
        ))}
      </div>

      {!!error && !isLoading && (
        <div className="rounded-lg border border-err/40 bg-err/10 px-4 py-3 text-[13px] text-err">
          <strong>Failed to load delivery planning.</strong>{' '}
          {error instanceof Error ? error.message : 'Something went wrong.'}
        </div>
      )}

      {selectedKeys.size > 0 && (
        <div className={styles.bulkBar}>
          <span className={styles.bulkCount}>{selectedKeys.size} selected</span>
          <span className={styles.bulkSep}>·</span>
          <span className={styles.bulkLabel}>Set</span>
          <select
            className={styles.bulkControl}
            style={{ minWidth: 130 }}
            value={bulkField}
            disabled={bulkBusy}
            onChange={(e) => changeBulkField(e.target.value as typeof bulkField)}
            aria-label="Bulk-edit field"
          >
            <option value="STATUS">Status</option>
            <option value="DATE">Delivery date</option>
            <option value="DRIVER">Driver</option>
            <option value="LORRY">Lorry</option>
          </select>
          <span className={styles.bulkLabel}>&rarr;</span>
          {bulkField === 'STATUS' && (
            <select
              className={styles.bulkControl}
              value={bulkValue}
              disabled={bulkBusy}
              onChange={(e) => setBulkValue(e.target.value)}
              aria-label="New status"
            >
              <option value="">Choose status…</option>
              {DELIVERY_STATES.map((s) => (
                <option key={s} value={s}>{DELIVERY_STATE_LABEL[s]}</option>
              ))}
            </select>
          )}
          {bulkField === 'DATE' && (
            <DateField
              fullWidth
              className={styles.bulkControl}
              value={bulkValue}
              disabled={bulkBusy}
              onChange={(iso) => setBulkValue(iso)}
              aria-label="New delivery date"
            />
          )}
          {bulkField === 'DRIVER' && (
            <select
              className={styles.bulkControl}
              value={bulkValue}
              disabled={bulkBusy}
              onChange={(e) => setBulkValue(e.target.value)}
              aria-label="New driver"
            >
              <option value="">Unassign / choose driver…</option>
              {drivers.map((d) => (
                <option key={d.id} value={d.id}>{d.name}</option>
              ))}
            </select>
          )}
          {bulkField === 'LORRY' && (
            <select
              className={styles.bulkControl}
              value={bulkValue}
              disabled={bulkBusy}
              onChange={(e) => setBulkValue(e.target.value)}
              aria-label="New lorry"
            >
              <option value="">Unassign / choose lorry…</option>
              {lorries.map((l) => (
                <option key={l.id} value={l.id}>{l.plate}</option>
              ))}
            </select>
          )}
          <Button
            variant="primary"
            disabled={bulkBusy || (bulkField === 'STATUS' && !bulkValue)}
            onClick={() => void applyBulk()}
          >
            {bulkBusy ? 'Applying…' : 'Apply'}
          </Button>

          <span className={styles.bulkSep}>·</span>
          <span className={styles.bulkLabel}>Colour</span>
          {ROW_MARK_PALETTE.map((p) => (
            <button
              key={p.token}
              type="button"
              title={`Mark ${p.label}`}
              aria-label={`Mark ${p.label}`}
              disabled={markBusy}
              onClick={() => bulkSetMark.mutate({ rowKeys: [...selectedKeys], colour: p.token })}
              style={{ width: 22, height: 22, borderRadius: '50%', background: p.swatch, border: '2px solid rgba(0,0,0,0.15)', cursor: 'pointer', padding: 0 }}
            />
          ))}
          <button
            type="button"
            title="Clear colour from the selected rows"
            aria-label="Clear colour"
            disabled={markBusy}
            onClick={() => bulkClearMark.mutate([...selectedKeys])}
            style={{ background: 'transparent', border: 'none', color: 'var(--fg-soft, #9a9a9a)', cursor: 'pointer', fontSize: 'var(--fs-12)', textDecoration: 'underline' }}
          >
            Clear
          </button>

          <span className={styles.bulkSpacer} />

          {bulkExtras}

          <Button variant="ghost" onClick={onClearSelection} title="Clear selection">x</Button>
        </div>
      )}

      <DataGridCompat
        rows={rows}
        columns={columns}
        storageKey={storageKey}
        layoutPresets={layoutPresets}
        initialRowLimit={initialRowLimit}
        onRowReorder={onRowReorder}
        exportName={exportName}
        rowKey={rowIdOf}
        searchPlaceholder={searchPlaceholder}
        groupBanner={false}
        isLoading={isLoading}
        emptyMessage={emptyMessage}
        selectable={{
          selectedKeys,
          onToggle,
          onToggleAll,
        }}
        onRowDoubleClick={onRowDoubleClick}
        expandable={{
          renderExpansion: (row) => (isAssr(row) || isDp(row) || isProject(row) ? null : <PlanningExpandedLines docNo={row.so_doc_no} />),
          rowExpansionKey: (row) => (isAssr(row) || isDp(row) || isProject(row) ? '' : row.so_doc_no),
        }}
        rowStyle={(o) => {
          const base = o.region === 'SG' ? { boxShadow: 'inset 3px 0 0 #2f5d4f' } : undefined;
          const tint = rowMarkTint(rowMarks?.get(rowIdOf(o)));
          return tint ? { ...(base ?? {}), background: tint } : base;
        }}
        contextMenu={contextMenu}
        defaultSort={defaultSort}
        onRowClick={onRowClick}
        scrollToRow={scrollToRow}
        overlayHidden={overlayHidden}
        onUserAdjustColumns={onUserAdjustColumns}
      />
    </div>
  );
}
