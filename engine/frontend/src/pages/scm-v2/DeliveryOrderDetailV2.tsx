import { takeBack } from '../../lib/backTrail';
import { PHONE_MORE_BUTTON, phoneMoreHeaderClass } from "../../components/scm-v2/phoneMoreActions";
import { useCallback, useMemo, useState, type ReactNode } from "react";
import { OnsiteTwinCard } from "./OnsiteTwinCard";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import { scmListReturnTo } from "../../lib/scmListReturn";
import {
  ArrowLeft,
  History,
  Printer,
  XCircle,
  Edit3,
  Warehouse,
  CircleDot,
  Phone as PhoneIcon,
  MoreHorizontal,
  CheckCircle2,
  Receipt,
  Share2,
  Undo2,
  X as XIcon,
} from "lucide-react";
import { Badge } from "../../components/Badge";
import { Button } from "../../components/Button";
import { NextStepNote } from "../../components/NextStepNote";
import {
  doAdvanceBlockReason,
  doAdvanceStep,
  siTransferBlockReason,
} from "../../vendor/scm/lib/do-next-step";
import { DataTable, type Column } from "../../components/DataTable";
import { DATA_TABLE_LAYOUT_FAMILIES } from "../../components/dataTableLayoutFamilies";
import { CommittedBatchCell } from "../../components/DocumentLinesExpansion";
import { DoLinePhotoStrip } from "../../components/scm-v2/DoLinePhotoStrip";
import { DocAttachments, LineFilesButton } from "../../components/doc-attachments/DocAttachments";
import {
  DetailGrid,
  DetailMain,
  DetailAside,
  Section,
} from "../../components/DetailLayout";
import {
  useMfgDeliveryOrderDetail,
  useUpdateMfgDeliveryOrderStatus,
  useRevertMfgDeliveryOrder,
  useUpdateMfgDeliveryOrderItem,
  useSalesOrderPayments,
  DELIVERY_ORDER_REF,
} from "../../vendor/scm/lib/delivery-order-queries";
import { useDocNumberInAddress } from "../../lib/docRef";
import { useRacks } from "../../vendor/scm/lib/warehouse-queries";
import { useWarehouses } from "../../vendor/scm/lib/inventory-queries";
import { warehouseLabel } from "../../vendor/scm/lib/warehouse-label";
import { useSetBreadcrumbs } from "../../hooks/useBreadcrumbs";
import { DoProofOfDeliveryCard } from "./DoProofOfDeliveryCard";
import { useStaffLookup } from "../../hooks/useStaffLookup";
import { useNotify } from "../../vendor/scm/components/NotifyDialog";
import { usePrompt } from "../../vendor/scm/components/PromptDialog";
import { useDoRelationshipMap } from "./sales-doc-relationship-map";
import { RenovationDocTrail } from "./RenovationDocTrail";
import { useDoCancelAction } from "./use-do-cancel-action";
import {
  DocumentRelationshipMapModal,
  DocumentChoiceDialog,
  ModalOverlay,
} from "../../components/scm-v2/DocumentRelationshipMapModal";
import {
  PrintPreviewModal,
  useOpenPrintPreviewFromUrl,
  type PrintPreviewRow,
} from "../../components/scm-v2/PrintPreviewModal";
import type { PdfAction } from "../../vendor/scm/lib/pdf-common";
import { cn } from "../../lib/utils";
import { convertToLink, transferFromColumnLabel, transferToLabel } from "../../lib/convertScope";
import { buildVariantSummary, fmtDate, orderLineIdentity, fmtQty } from "@2990s/shared";
import { formatPhone } from "@2990s/shared/phone";
import { useAuth } from "../../auth/AuthContext";
import { canOperateDeliveryOrders, canRevertDelivery } from "../../auth/salesAccess";
import { DO_SHIPPED_STATES } from '../../vendor/shared/do-shipped-states';
import { HoldChip, type HoldFields } from "../../vendor/scm/components/HoldChip";
import { customerRefOf } from '../../lib/customer-ref';

import { DocumentHistoryDrawer } from "./DocumentHistoryDrawer";
import { isFocLine } from '../../vendor/scm/lib/foc-line';
import { CollectedOnOrderCard } from "../../vendor/scm/components/CollectedOnOrderCard";
import { SkuPhotoThumb } from "../../vendor/scm/components/SkuPhotoThumb";
import { RenovationDocBlock, renoLineColumns, useRenoDocInfo } from "./RenovationDocInfo";
import { MarkDeliveredButton } from "./renovationDoDelivered";
import { doDeliveredDay, doStatusWords } from "./renovationDoStatus";

type DoLifecycle = "shipped" | "invoiced" | "returned";

type DoHeader = HoldFields & {
  id: string;
  do_number: string;
  so_doc_no: string | null;
  status: string;
  do_date: string;
  expected_delivery_at: string | null;
  customer_delivery_date: string | null;
  customer_delivered_date?: string | null;
  delivered_at?: string | null;
  debtor_code: string | null;
  debtor_name: string;
  salesperson_id: string | null;
  salesperson_name?: string | null;
  agent: string | null;
  branding: string | null;
  venue: string | null;
  ref: string | null;
  customer_so_no: string | null;
  po_doc_no: string | null;
  sales_location: string | null;
  warehouse_id: string | null;
  address1: string | null;
  address2: string | null;
  city: string | null;
  postcode: string | null;
  customer_state: string | null;
  customer_country: string | null;
  customer_type: string | null;
  building_type: string | null;
  phone: string | null;
  email: string | null;
  driver_id: string | null;
  driver_name: string | null;
  driver_ic: string | null;
  driver_phone: string | null;
  vehicle: string | null;
  note: string | null;
  notes: string | null;
  emergency_contact_name: string | null;
  emergency_contact_phone: string | null;
  emergency_contact_relationship: string | null;
  signature_data?: string | null;
  pod_r2_key?: string | null;
  departure_at?: string | null;
  arrival_at?: string | null;
  pod_lat?: number | null;
  pod_lng?: number | null;
  lifecycle_state?: DoLifecycle;
  currency: string;
  created_at?: string;
  created_by?: string | null;
  issued_by_name?: string | null;
  // Finance-gated cost / margin analytics (migration 0079). The DO header
  // rolls line prices/costs up in recomputeTotals; present on the DETAIL
  // payload for every caller (only the LIST endpoint strips these — #574).
  // The UI gates the Totals·Margin card behind project_finance_viewer.
  local_total_sen?: number | null;
  total_cost_sen?: number | null;
  total_margin_sen?: number | null;
  margin_pct_basis?: number | null;
  mattress_sofa_sen?: number | null;
  bedframe_sen?: number | null;
  accessories_sen?: number | null;
  others_sen?: number | null;
  service_sen?: number | null;
  mattress_sofa_cost_sen?: number | null;
  bedframe_cost_sen?: number | null;
  accessories_cost_sen?: number | null;
  others_cost_sen?: number | null;
  service_cost_sen?: number | null;
};

type DoItem = {
  id: string;
  item_code: string;
  description: string | null;
  description2: string | null;
  uom: string;
  qty: number;
  unit_price_sen?: number;
  cancelled?: boolean;
  item_group?: string;
  variants?: Record<string, unknown> | null;
  rack_id?: string | null;
  racks?: string[];
  warehouse_id?: string | null;
  committed_po_batch_no?: string | null;
  photo_urls?: string[];
  ac_substituted?: boolean;
  line_delivery_date?: string | null;
  line_delivery_date_overridden?: boolean | null;
};

// The DO document is quantity-only for customers. The centi money formatter
// (fmtMoneySen) that fed the finance-gated Totals·Margin card is gone with
// that card (owner 2026-07-17) — the DO detail renders no money figures.

const refOf = (h: DoHeader): string => customerRefOf(h) || "—";

const soOf = (h: DoHeader): string => h.so_doc_no || "—";

const brandOf = (h: DoHeader): string => h.branding || "—";

const statusOf = (h: DoHeader) => doStatusWords(h.status, h.lifecycle_state);

const deliveredKeyDate = (h: DoHeader): string => {
  const st = statusOf(h);
  if (!st.delivered) return st.tone === "error" ? st.label : "Pending";
  const day = doDeliveredDay(h);
  return day ? fmtDate(day) : st.label;
};

const initialsOf = (name: string | null | undefined): string => {
  if (!name) return "—";
  return (
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0]?.toUpperCase())
      .join("") || "—"
  );
};

const shipTo = (h: DoHeader): string[] =>
  [
    h.address1,
    h.address2,
    [h.city, h.postcode].filter(Boolean).join(" "),
    [h.customer_state, h.customer_country].filter(Boolean).join(", "),
  ].filter((s): s is string => !!s && s.trim().length > 0);

function Field({
  label,
  value,
  muted,
  mono,
  accent,
}: {
  label: string;
  value: ReactNode;
  muted?: boolean;
  mono?: boolean;
  accent?: boolean;
}) {
  return (
    <div>
      <div className="font-mono text-[9.5px] font-semibold uppercase tracking-brand text-ink-muted">
        {label}
      </div>
      <div
        className={cn(
          "mt-1 text-[14px] font-semibold leading-snug",
          muted ? "text-ink-muted" : accent ? "text-accent-ink" : "text-ink",
          mono && "font-mono"
        )}
      >
        {value}
      </div>
    </div>
  );
}

function AsideCard({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="rounded-lg border border-border bg-surface p-4 shadow-stone">
      <div className="mb-3 font-mono text-[10px] font-semibold uppercase tracking-brand text-ink-muted">
        {title}
      </div>
      {children}
    </div>
  );
}

function SourceRackCard({
  items,
  doId,
  locked,
  notify,
}: {
  items: DoItem[];
  doId: string;
  locked: boolean;
  notify: ReturnType<typeof useNotify>;
}) {
  const racksQ = useRacks();
  const updateItem = useUpdateMfgDeliveryOrderItem();
  const racksByWh = useMemo(() => {
    const m = new Map<string, { id: string; rack: string }[]>();
    for (const r of racksQ.data?.racks ?? []) {
      const arr = m.get(r.warehouse_id) ?? [];
      arr.push({ id: r.id, rack: r.rack });
      m.set(r.warehouse_id, arr);
    }
    return m;
  }, [racksQ.data]);

  const lines = items.filter(
    (l) => l.warehouse_id && (racksByWh.get(l.warehouse_id)?.length ?? 0) > 0
  );
  if (lines.length === 0) return null;

  const pick = (l: DoItem, rackId: string) => {
    updateItem.mutate(
      { id: doId, itemId: l.id, rackId: rackId || null },
      {
        onError: (e) =>
          notify({
            title: "Could not set source rack",
            body: e instanceof Error ? e.message : "Something went wrong.",
            tone: "error",
          }),
      }
    );
  };

  return (
    <AsideCard title="Source racks">
      <p className="mb-3 text-[11.5px] leading-snug text-ink-muted">
        {locked
          ? "This DO has shipped — stock was taken off these racks on dispatch."
          : "Pick which rack each line ships from. Applied when the DO is dispatched; leave on Auto to pull from the rack already holding it."}
      </p>
      <div className="space-y-3">
        {lines.map((l) => {
          const whRacks = racksByWh.get(l.warehouse_id as string) ?? [];
          return (
            <div key={l.id} className="border-b border-border-subtle pb-3 last:border-b-0 last:pb-0">
              <div className="truncate text-[12.5px] font-semibold text-ink">
                {l.description || l.item_code}
              </div>
              <div className="mb-1.5 text-[11px] text-ink-muted">
                {(l.racks?.length ?? 0) > 0 ? `On rack: ${l.racks!.join(", ")}` : "Not yet placed on a rack"}
              </div>
              <select
                className="w-full rounded-md border border-border bg-surface px-2 py-1.5 text-[12.5px] text-ink disabled:opacity-60"
                value={l.rack_id ?? ""}
                disabled={locked || updateItem.isPending}
                onChange={(e) => pick(l, e.target.value)}
              >
                <option value="">Auto — rack holding it</option>
                {whRacks.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.rack}
                  </option>
                ))}
              </select>
            </div>
          );
        })}
      </div>
    </AsideCard>
  );
}

function KeyDateRow({ k, v, muted }: { k: string; v: string; muted?: boolean }) {
  return (
    <div className="flex items-center justify-between border-b border-border-subtle py-2 last:border-b-0">
      <span className="text-[12.5px] text-ink-muted">{k}</span>
      <span
        className={cn(
          "text-[13px] font-semibold",
          muted ? "text-ink-muted" : "text-ink"
        )}
      >
        {v}
      </span>
    </div>
  );
}

function PersonRow({
  initials,
  name,
  role,
  tone = "accent",
}: {
  initials: string;
  name: string;
  role: string;
  tone?: "accent" | "neutral";
}) {
  return (
    <div className="flex items-center gap-3 border-b border-border-subtle py-3 last:border-b-0">
      <span
        className={cn(
          "flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[12px] font-bold",
          tone === "accent"
            ? "bg-accent-soft text-accent-ink"
            : "bg-border-subtle text-ink-secondary"
        )}
      >
        {initials}
      </span>
      <div className="min-w-0">
        <div className="truncate text-[13px] font-semibold text-ink">{name}</div>
        <div className="truncate text-[11.5px] text-ink-muted">{role}</div>
      </div>
    </div>
  );
}

type ActivityDot = "success" | "primary" | "muted";
const DOT_CLS: Record<ActivityDot, string> = {
  success: "bg-synced",
  primary: "bg-primary",
  muted: "bg-border-strong",
};
function ActivityRow({
  title,
  meta,
  dot,
  isLast,
}: {
  title: string;
  meta: string;
  dot: ActivityDot;
  isLast?: boolean;
}) {
  return (
    <div className="flex gap-3 pb-3.5">
      <div className="flex flex-col items-center">
        <span className={cn("mt-1 h-2 w-2 rounded-full", DOT_CLS[dot])} />
        {!isLast && <span className="mt-1 w-[2px] flex-1 bg-border-subtle" />}
      </div>
      <div className="min-w-0">
        <div className="text-[12.5px] font-semibold text-ink">{title}</div>
        <div className="mt-0.5 text-[11px] text-ink-muted">{meta}</div>
      </div>
    </div>
  );
}

function DeliveryStatusCard({
  header,
  totalQty,
  shipFrom,
}: {
  header: DoHeader;
  totalQty: number;
  shipFrom: string | null;
}) {
  const t = statusOf(header);
  return (
    <div className="rounded-lg bg-sidebar px-5 py-5 text-sidebar-ink shadow-stone">
      <div className="font-mono text-[10px] font-semibold uppercase tracking-brand text-sidebar-ink-muted">
        Delivery status
      </div>
      <div className="mt-2 font-display text-[22px] font-bold leading-tight tracking-tight text-white">
        {t.label}
      </div>
      <div className="mt-2.5 flex items-center gap-2">
        <span
          className={cn(
            "h-2 w-2 rounded-full",
            t.tone === "success"
              ? "bg-synced"
              : t.tone === "warning"
                ? "bg-accent-bright"
                : t.tone === "error"
                  ? "bg-err"
                  : "bg-sidebar-ink-muted"
          )}
        />
        <span className="text-[12.5px] text-sidebar-ink-muted">
          {t.delivered && doDeliveredDay(header)
            ? `Delivered ${fmtDate(doDeliveredDay(header))}`
            : header.customer_delivery_date
            ? `Scheduled ${fmtDate(header.customer_delivery_date)}`
            : header.expected_delivery_at
              ? `Delivery date ${fmtDate(header.expected_delivery_at)}`
              : "Not yet scheduled"}
        </span>
      </div>

      <div className="mt-4 space-y-2.5 border-t border-white/10 pt-4">
        <div className="flex items-center justify-between">
          <span className="text-[12.5px] text-sidebar-ink-muted">Total items</span>
          <span className="font-money text-[14px] font-bold text-white">
            {totalQty}
          </span>
        </div>
        <div className="flex items-center justify-between">
          <span className="text-[12.5px] text-sidebar-ink-muted">Warehouse</span>
          <span className="text-[13px] font-semibold text-sidebar-ink">
            {shipFrom || "—"}
          </span>
        </div>
      </div>
    </div>
  );
}

function DriverSubCard({ header }: { header: DoHeader }) {
  return (
    <div className="mt-4 rounded-lg border border-border-subtle bg-surface-2 px-4 py-4">
      <div className="mb-3 font-mono text-[9.5px] font-semibold uppercase tracking-brand text-ink-secondary">
        Driver
      </div>
      <div className="grid grid-cols-2 gap-x-5 gap-y-4 sm:grid-cols-4">
        <Field label="Driver name" value={header.driver_name || "Unassigned"} muted={!header.driver_name} />
        <Field label="IC number" value={header.driver_ic || "—"} mono={!!header.driver_ic} muted={!header.driver_ic} />
        <Field
          label="Phone"
          value={formatPhone(header.driver_phone) || "—"}
          mono={!!header.driver_phone}
          muted={!header.driver_phone}
        />
        <Field label="Vehicle" value={header.vehicle || "—"} mono={!!header.vehicle} muted={!header.vehicle} />
      </div>
    </div>
  );
}


export function DeliveryOrderDetailV2() {
  const [moreOpen, setMoreOpen] = useState(false);
  const { id: docRef } = useParams<{ id: string }>();
  const [params] = useSearchParams();
  const navigate = useNavigate();

  const detail = useMfgDeliveryOrderDetail(docRef ?? null);
  const id: string | undefined = detail.data?.deliveryOrder?.id;
  useDocNumberInAddress(DELIVERY_ORDER_REF, docRef, detail.data);
  const reno = useRenoDocInfo("do", id);
  const updateStatus = useUpdateMfgDeliveryOrderStatus();
  const { nameOf: salespersonNameOf } = useStaffLookup();
  const notify = useNotify();
  const askPrompt = usePrompt();
  const { cancelDo, isPending: cancelPending } = useDoCancelAction();
  const revert = useRevertMfgDeliveryOrder();
  const { user, can, pageAccess } = useAuth();
  // showCustomerPo + node click handling now live inside useDoRelationshipMap.
  // Mutation gate — a salesperson opens this DO read-only via the sales inherit
  // hatch (allowSales; backend readInheritsFrom scm.sales.orders) and cannot
  // edit/cancel/convert it. Hide those controls (owner off-not-hide rule); Print
  // PDF stays so the rep can still send the document.
  // ONE gate, shared with the lists, the SO drawer and mobile — this was a
  // hand-copied `["edit","full"].includes(...)`, and the copies disagreed.
  const canWriteDo = canOperateDeliveryOrders(user, can, pageAccess);
  const warehousesQ = useWarehouses();

  const deliveryOrder =
    (detail.data as { deliveryOrder?: DoHeader } | undefined)?.deliveryOrder ??
    null;
  const items: DoItem[] =
    ((detail.data as { items?: DoItem[] } | undefined)?.items ?? []).filter(
      (l) => !l.cancelled
    );

  const totalQty = useMemo(
    () => items.reduce((sum, l) => sum + Number(l.qty ?? 0), 0),
    [items]
  );
  const shipFromCode = (warehousesQ.data ?? []).find((w) => w.id === deliveryOrder?.warehouse_id)?.code ?? deliveryOrder?.sales_location ?? null;

  useSetBreadcrumbs([
    { label: "Delivery Orders", to: "/scm/delivery-orders" },
    { label: deliveryOrder?.do_number ?? id ?? "Delivery Order" },
  ]);

  const [modal, setModal] = useState<"relmap" | "print" | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const closeModal = () => setModal(null);
  const openPrintPreview = useCallback(() => setModal("print"), []);
  useOpenPrintPreviewFromUrl(openPrintPreview, !!deliveryOrder);

  const stageLabel = deliveryOrder ? statusOf(deliveryOrder).label : "";
  const badgeTone = deliveryOrder ? statusOf(deliveryOrder).tone : "neutral";

  const foldedNote = useMemo(
    () => deliveryOrder?.note || deliveryOrder?.notes || null,
    [deliveryOrder?.note, deliveryOrder?.notes]
  );

  /* What the ORDER has collected. Owner 2026-09-12: the money taken on the
     sales order must be visible on the documents that come out of it, and this
     page showed nothing at all. Read-only — carry means SHOW, not re-enter, and
     the order stays the one place a payment is taken (docs/bugs/0850). */
  const soPaymentsQ = useSalesOrderPayments(deliveryOrder?.so_doc_no ?? null);

  const relMapHeader = useMemo(
    () =>
      deliveryOrder
        ? {
            id: deliveryOrder.id,
            do_number: deliveryOrder.do_number,
            so_doc_no: deliveryOrder.so_doc_no,
            po_doc_no: deliveryOrder.po_doc_no,
            customer_so_no: deliveryOrder.customer_so_no,
            ref: deliveryOrder.ref,
          }
        : null,
    [deliveryOrder],
  );
  const {
    nodes: chainNodes,
    onNodeClick: onChainNodeClick,
    pairing: chainPairing,
    choice: chainChoice,
    closeChoice: closeChainChoice,
    pickChoice: pickChainChoice,
  } = useDoRelationshipMap(relMapHeader);

  const goBack = () => navigate(takeBack(`${window.location.pathname}${window.location.search}`) ?? scmListReturnTo("/scm/delivery-orders"));
  const goEdit = () => id && navigate(`/scm/delivery-orders/new?edit=${id}`);
  const doCancel = () => {
    if (deliveryOrder) void cancelDo(deliveryOrder.id, deliveryOrder.do_number);
  };
  const doStatusUpper = (deliveryOrder?.status || "").toUpperCase();
  const revertPlan: { to: "LOADED" | "DRAFT"; label: string; body: string } | null =
    doStatusUpper === "LOADED"
      ? { to: "DRAFT", label: "Undo load", body: "Returns the goods to warehouse stock and moves the delivery order back to Draft." }
      : doStatusUpper === "DISPATCHED"
        ? { to: "LOADED", label: "Undo dispatch", body: "Moves the delivery order back to Loaded. The goods stay out of stock — undo the load next to return them." }
        : null;
  const doRevert = async () => {
    if (!deliveryOrder || !revertPlan) return;
    const reason = await askPrompt({
      title: `${revertPlan.label} — ${deliveryOrder.do_number}?`,
      body: revertPlan.body,
      placeholder: "Reason (e.g. scanned the wrong order)",
      confirmLabel: revertPlan.label,
      multiline: true,
      validate: (v) => (v.trim() ? null : "A reason is required."),
    });
    if (reason == null) return;
    revert.mutate({ id: deliveryOrder.id, toStatus: revertPlan.to, reason: reason.trim() });
  };
  const doAdvance = () => {
    if (!deliveryOrder) return;
    const step = doAdvanceStep(deliveryOrder.status);
    if (!step) return;
    updateStatus.mutate({ id: deliveryOrder.id, status: step.status });
  };
  const goConvertToSi = () =>
    deliveryOrder && navigate(convertToLink('doToSi', deliveryOrder.id));

  const doDeliverPdf = (action: PdfAction) => {
    if (!deliveryOrder) return Promise.resolve();
    const salesperson =
      deliveryOrder.salesperson_name ||
      salespersonNameOf(deliveryOrder.agent, deliveryOrder.salesperson_id, "") ||
      null;
    return import("../../vendor/scm/lib/delivery-order-pdf")
      .then(async ({ generateDeliveryOrderPdf }) => {
        // armDoScanToken puts the PUBLIC scan token on the header — the print's
        // QR encodes /d/<token>, which opens with no login.
        const { armDoScanToken } = await import("../../vendor/scm/lib/do-scan-token-arm");
        const header = await armDoScanToken(
          deliveryOrder as Record<string, unknown>,
          (deliveryOrder as { id?: string }).id ?? "",
        );
        return generateDeliveryOrderPdf({ ...header, salesperson } as never, items as never, { action, renovation: reno });
      })
      .then(() => {
        if (action !== "preview") closeModal();
      })
      .catch((e) =>
        notify({
          title: "PDF generation failed",
          body: e instanceof Error ? e.message : "Something went wrong.",
          tone: "error",
        })
      );
  };

  const printRows: PrintPreviewRow[] = deliveryOrder
    ? [
        { label: "Deliver to", value: deliveryOrder.debtor_name },
        { value: shipTo(deliveryOrder).join(", ") || "No address on file" },
        {
          label: "Driver",
          value:
            (deliveryOrder.driver_name || "Unassigned") +
            (deliveryOrder.vehicle ? ` · ${deliveryOrder.vehicle}` : ""),
        },
        {
          label: "DO date",
          value:
            fmtDate(deliveryOrder.do_date) +
            (deliveryOrder.customer_delivery_date
              ? ` · Scheduled ${fmtDate(deliveryOrder.customer_delivery_date)}`
              : ""),
        },
        {
          label: "Items",
          value: `${items.length} line${items.length === 1 ? "" : "s"} · ${items.reduce(
            (sum, l) => sum + Number(l.qty ?? 0),
            0
          )} unit${items.reduce((sum, l) => sum + Number(l.qty ?? 0), 0) === 1 ? "" : "s"}`,
        },
      ]
    : [];

  const lineColumns: Column<DoItem>[] = [
    {
      key: "item",
      label: "Item",
      alwaysVisible: true,
      getValue: (l) => l.item_code,
      render: (l) => {
        const { primary, secondary } = orderLineIdentity({
          code: l.item_code,
          description: l.description,
          variant: buildVariantSummary(l.item_group ?? "others", l.variants) || (l.description2 ?? ""),
        });
        return (
          <div className="flex min-w-0 items-start gap-2">
            <SkuPhotoThumb itemCode={l.item_code} />
            <div className="min-w-0">
              <div className="text-[13px] font-semibold text-ink">
                {primary}
              </div>
              {secondary && (
                <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 font-mono text-[11px] text-ink-muted">
                  <span className="truncate text-ink-secondary">
                    {secondary}
                  </span>
                </div>
              )}
              {l.ac_substituted && (
                <div className="mt-1">
                  <Badge tone="warning" size="xs">
                    Substituted at dispatch — not on the SO
                  </Badge>
                </div>
              )}
              {l.committed_po_batch_no && (
                <div className="mt-1">
                  <CommittedBatchCell poNo={l.committed_po_batch_no} />
                </div>
              )}
            </div>
          </div>
        );
      },
    },
    {
      key: "type",
      label: "Type",
      width: "88px",
      getValue: (l) => (isFocLine(l) ? "FOC" : "Sale"),
      render: (l) => {
        const isFoc = isFocLine(l);
        return (
          <Badge tone={isFoc ? "warning" : "neutral"} size="xs">
            {isFoc ? "FOC" : "Sale"}
          </Badge>
        );
      },
    },
    {
      key: "qty",
      label: "Qty to deliver",
      width: "132px",
      align: "right",
      getValue: (l) => l.qty,
      render: (l) => (
        <span className="font-money text-[14px] font-semibold text-ink">
          {fmtQty(l.qty)}
          <span className="ml-1 text-[10.5px] font-normal text-ink-muted">
            {l.uom || ""}
          </span>
        </span>
      ),
    },
    {
      key: "lineDeliveryDate",
      label: "Delivery date",
      width: "132px",
      getValue: (l) => l.line_delivery_date ?? "",
      render: (l) =>
        l.line_delivery_date ? (
          <span
            className={
              l.line_delivery_date_overridden
                ? "text-[13px] text-ink"
                : "text-[13px] text-ink-secondary"
            }
            title={
              l.line_delivery_date_overridden
                ? "Set on this line"
                : "Follows the header's customer delivery date"
            }
          >
            {fmtDate(l.line_delivery_date)}
          </span>
        ) : (
          <span className="text-[13px] text-ink-muted">—</span>
        ),
    },
    {
      key: "photos",
      label: "Photos",
      width: "110px",
      getValue: (l) => (l.photo_urls ?? []).length,
      render: (l) => (
        <div className="flex items-center gap-1.5">
          <DoLinePhotoStrip
            doId={id ?? ""}
            itemId={l.id}
            photoKeys={l.photo_urls ?? []}
          />
          <LineFilesButton docType="delivery_order" docId={deliveryOrder?.id} lineId={l.id} canEdit={canWriteDo && (deliveryOrder?.status || "").toLowerCase() !== "cancelled"} />
        </div>
      ),
    },
  ];

  if (!docRef) {
    return (
      <div className="p-8 text-center text-ink-muted">
        No delivery order specified.
      </div>
    );
  }
  if (detail.isPending) {
    return (
      <div className="animate-fade-in p-8 text-center text-ink-muted">
        Loading delivery order…
      </div>
    );
  }
  if (detail.error || !deliveryOrder) {
    return (
      <div className="mx-auto max-w-lg px-4 py-16 text-center">
        <div className="mb-2 font-display text-[18px] font-extrabold text-err">
          Couldn't load delivery order
        </div>
        <p className="text-[13px] text-ink-muted">
          {(detail.error as Error | undefined)?.message ??
            "The delivery order was not found."}
        </p>
        <div className="mt-4">
          <Button variant="secondary" onClick={goBack} icon={<ArrowLeft size={14} />}>
            Back to Delivery Orders
          </Button>
        </div>
      </div>
    );
  }

  const goCall = () => {
    if (!deliveryOrder?.phone) return;
    window.location.href = `tel:${deliveryOrder.phone.replace(/\s+/g, "")}`;
  };

  const rawStatus = (deliveryOrder.status || "").toLowerCase();
  const advanceStep = doAdvanceStep(deliveryOrder.status);
  const advanceReason = doAdvanceBlockReason(deliveryOrder.status);
  // A renovation DO bills nothing, so the next-step sentence about a Sales Invoice would mislead.
  const advanceNote = reno && /Sales Invoice/.test(advanceReason ?? "") ? null : advanceReason;
  const siReason = reno ? "Renovation work is billed by instalment on the project, not from a delivery order." : siTransferBlockReason(deliveryOrder.status);
  const canConvertToSi = siReason === null;
  const isCancelled = rawStatus === "cancelled";

  const soNo = deliveryOrder.so_doc_no;

  return (
    <div className="pb-56 md:pb-0">
      <div className="sticky top-0 z-20 -mx-4 -mt-4 bg-sidebar text-sidebar-ink shadow-slab md:hidden">
        <div className="flex items-center justify-between gap-3 px-4 pt-3">
          <button
            type="button"
            onClick={goBack}
            className="inline-flex items-center gap-1 text-[14px] font-semibold text-accent-bright"
            aria-label="Back to Delivery Orders"
          >
            <ArrowLeft size={16} /> DOs
          </button>
          <span className="font-mono text-[12.5px] font-semibold text-sidebar-ink">
            {deliveryOrder.do_number}
          </span>
          <button type="button" className={PHONE_MORE_BUTTON} aria-label="More actions" aria-expanded={moreOpen} onClick={() => setMoreOpen((v) => !v)}>
            <MoreHorizontal size={18} />
          </button>
        </div>
        <div className="px-4 pb-4 pt-3">
          <h1 className="font-display text-[19px] font-bold leading-tight text-white">
            {deliveryOrder.debtor_name || "—"}
          </h1>
          <div className="mt-2">
            <span className="inline-flex items-center gap-1.5">
              <Badge tone={badgeTone} variant="solid" size="xs">
                {stageLabel}
              </Badge>
              <HoldChip onHold={deliveryOrder.on_hold} reason={deliveryOrder.hold_reason} />
            </span>
          </div>
        </div>
      </div>

      <div className={phoneMoreHeaderClass(moreOpen)}>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex min-w-0 items-start gap-3">
            <button
              type="button"
              onClick={goBack}
              aria-label="Back to Delivery Orders"
              className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-border bg-surface text-ink-secondary hover:border-primary/50 hover:text-primary"
            >
              <ArrowLeft size={16} />
            </button>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2.5">
                <h1 className="font-display text-[22px] font-extrabold leading-tight tracking-tight text-ink">
                  {deliveryOrder.debtor_name || "—"}
                </h1>
                <span className="inline-flex items-center gap-1.5">
                  <Badge tone={badgeTone} size="sm">
                    {stageLabel}
                  </Badge>
                  <HoldChip onHold={deliveryOrder.on_hold} reason={deliveryOrder.hold_reason} />
                </span>
              </div>
              <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[12.5px] text-ink-secondary">
                <span className="font-mono font-semibold text-primary-ink">
                  {deliveryOrder.do_number}
                </span>
                <Divider />
                <span>DO date {fmtDate(deliveryOrder.do_date)}</span>
                <Divider />
                <span>
                  {items.length} line{items.length === 1 ? "" : "s"}
                </span>
                {soNo && (
                  <>
                    <Divider />
                    <span>
                      {transferFromColumnLabel('so')}{" "}
                      <span className="font-mono font-semibold text-ink-secondary">
                        {soNo}
                      </span>
                    </span>
                  </>
                )}
              </div>
            </div>
          </div>
          <div className="ml-auto flex flex-shrink-0 flex-col items-end gap-1.5">
          <div className="flex flex-wrap items-center justify-end gap-2">
            <Button
              variant="ghost"
              icon={<History size={14} />}
              onClick={() => setHistoryOpen(true)}
            >
              History
            </Button>
            <Button
              variant="ghost"
              icon={<Share2 size={14} />}
              onClick={() => setModal("relmap")}
            >
              Relationship Map
            </Button>
            <Button
              variant="secondary"
              icon={<Printer size={14} />}
              onClick={() => setModal("print")}
            >
              Print PDF
            </Button>
            {!isCancelled && canWriteDo && (
              <Button
                variant="danger"
                icon={<XCircle size={14} />}
                onClick={doCancel}
                disabled={cancelPending}
              >
                Cancel DO
              </Button>
            )}
            {canRevertDelivery(user) && revertPlan && (
              <Button
                variant="secondary"
                icon={<Undo2 size={14} />}
                onClick={doRevert}
                disabled={revert.isPending}
              >
                {revertPlan.label}
              </Button>
            )}
            {canWriteDo && advanceStep && (
              <Button
                variant="secondary"
                icon={<CheckCircle2 size={14} />}
                onClick={doAdvance}
              >
                {advanceStep.label}
              </Button>
            )}
            {canWriteDo && (
              <MarkDeliveredButton doId={deliveryOrder.id} doNumber={deliveryOrder.do_number} status={deliveryOrder.status} />
            )}
            {canWriteDo && (
              <Button
                variant="primary"
                icon={<Receipt size={14} />}
                onClick={goConvertToSi}
                disabled={!canConvertToSi}
                title={siReason ?? undefined}
                aria-describedby={siReason ? "do-si-reason" : undefined}
              >
                {transferToLabel('si')}
              </Button>
            )}
            {canWriteDo && (
              <Button
                variant="primary"
                icon={<Edit3 size={14} />}
                onClick={goEdit}
              >
                Edit
              </Button>
            )}
          </div>
          {canWriteDo && (
            <div className="flex max-w-[420px] flex-col items-end gap-0.5 text-right">
              <NextStepNote id="do-advance-reason" reason={advanceNote} />
              <NextStepNote id="do-si-reason" reason={siReason} />
            </div>
          )}
          </div>
        </div>
      </div>

      <div className="py-5">
        <div className="mb-3 rounded-lg border border-border bg-surface p-4 shadow-stone md:hidden">
          <div className="font-mono text-[9.5px] font-semibold uppercase tracking-brand text-ink-muted">
            Delivery status
          </div>
          <div className="mt-1 font-display text-[22px] font-bold leading-tight text-ink">
            {statusOf(deliveryOrder).label}
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-ink-muted">
            <span>
              {statusOf(deliveryOrder).delivered && doDeliveredDay(deliveryOrder)
                ? `Delivered ${fmtDate(doDeliveredDay(deliveryOrder))}`
                : deliveryOrder.customer_delivery_date
                ? `Scheduled ${fmtDate(deliveryOrder.customer_delivery_date)}`
                : deliveryOrder.expected_delivery_at
                  ? `Delivery date ${fmtDate(deliveryOrder.expected_delivery_at)}`
                  : "Not scheduled"}
            </span>
            <span>· {totalQty} items</span>
            {shipFromCode && (
              <span>· {shipFromCode}</span>
            )}
          </div>
        </div>

        <DetailGrid>
          <DetailMain>
            <RenovationDocTrail kind="do" id={id} />
            <Section title="Customer">
              <div className="grid grid-cols-1 gap-x-6 gap-y-4 sm:grid-cols-3">
                <Field
                  label="Customer SO No."
                  value={soOf(deliveryOrder)}
                  mono={soOf(deliveryOrder) !== "—"}
                  accent={soOf(deliveryOrder) !== "—"}
                  muted={soOf(deliveryOrder) === "—"}
                />
                <Field
                  label="Customer name"
                  value={deliveryOrder.debtor_name || "—"}
                />
                <Field
                  label="Ref No."
                  value={refOf(deliveryOrder)}
                  mono={refOf(deliveryOrder) !== "—"}
                  accent={refOf(deliveryOrder) !== "—"}
                  muted={refOf(deliveryOrder) === "—"}
                />
                <Field
                  label="Phone"
                  value={formatPhone(deliveryOrder.phone) || "Not provided"}
                  muted={!deliveryOrder.phone}
                  mono={!!deliveryOrder.phone}
                />
                <Field
                  label="Email"
                  value={deliveryOrder.email || "Not provided"}
                  muted={!deliveryOrder.email}
                />
                <Field
                  label="Customer type"
                  value={deliveryOrder.customer_type || "—"}
                  muted={!deliveryOrder.customer_type}
                />
                <Field
                  label="Salesperson"
                  value={
                    deliveryOrder.salesperson_name ||
                    salespersonNameOf(
                      deliveryOrder.agent,
                      deliveryOrder.salesperson_id,
                      "Unassigned"
                    )
                  }
                  muted={
                    !deliveryOrder.agent &&
                    !deliveryOrder.salesperson_name &&
                    !deliveryOrder.salesperson_id
                  }
                />
                <Field
                  label="Branding"
                  value={brandOf(deliveryOrder)}
                  muted={brandOf(deliveryOrder) === "—"}
                />
                <Field
                  label="Building / venue"
                  value={
                    [deliveryOrder.building_type, deliveryOrder.venue]
                      .filter(Boolean)
                      .join(" · ") || "—"
                  }
                  muted={!deliveryOrder.building_type && !deliveryOrder.venue}
                />
              </div>
            </Section>

            {reno && (
              <Section title="Project">
                <RenovationDocBlock data={reno} kind="do" />
              </Section>
            )}
            <Section title="Delivery address">
              <div className="grid grid-cols-1 gap-6 sm:grid-cols-[1.4fr_1fr] sm:divide-x sm:divide-border-subtle">
                <div className="sm:pr-6">
                  <div className="font-mono text-[9.5px] font-semibold uppercase tracking-brand text-ink-muted">
                    Ship to
                  </div>
                  <div className="mt-1.5 text-[14px] font-semibold leading-relaxed text-ink">
                    {shipTo(deliveryOrder).length > 0 ? (
                      shipTo(deliveryOrder).map((line, i) => (
                        <div key={i}>{line}</div>
                      ))
                    ) : (
                      <span className="text-ink-muted">Not provided</span>
                    )}
                  </div>
                  {shipFromCode && (
                    <div className="mt-3 inline-flex items-center gap-2 rounded-md bg-primary-soft px-2.5 py-1 text-[11.5px] font-semibold text-primary-ink">
                      <Warehouse size={12} />
                      {shipFromCode}
                    </div>
                  )}
                </div>
                <div className="sm:pl-6">
                  <div className="font-mono text-[9.5px] font-semibold uppercase tracking-brand text-ink-muted">
                    Emergency contact
                  </div>
                  <div className="mt-1.5 text-[12.5px] text-ink-muted">
                    Only if unreachable on delivery day
                  </div>
                  <div className="mt-2.5 text-[14px] font-semibold text-ink">
                    {deliveryOrder.emergency_contact_name ||
                      deliveryOrder.emergency_contact_phone ||
                      "Not provided"}
                  </div>
                  {deliveryOrder.emergency_contact_phone && (
                    <div className="mt-1 font-mono text-[12.5px] text-ink-secondary">
                      {formatPhone(deliveryOrder.emergency_contact_phone)}
                    </div>
                  )}
                  {deliveryOrder.emergency_contact_relationship && (
                    <div className="mt-1 text-[12px] text-ink-muted">
                      {deliveryOrder.emergency_contact_relationship}
                    </div>
                  )}
                </div>
              </div>
            </Section>

            <Section title="Delivery info">
              <div className="grid grid-cols-1 gap-x-6 gap-y-4 sm:grid-cols-3">
                <Field label="DO date" value={fmtDate(deliveryOrder.do_date)} />
                <Field
                  label="Delivery date"
                  value={fmtDate(deliveryOrder.expected_delivery_at)}
                  muted={!deliveryOrder.expected_delivery_at}
                />
                <Field
                  label="Customer delivery date"
                  value={
                    deliveryOrder.customer_delivery_date
                      ? fmtDate(deliveryOrder.customer_delivery_date)
                      : "Not scheduled"
                  }
                  muted={!deliveryOrder.customer_delivery_date}
                />
                <Field
                  label="Ship-from warehouse"
                  value={
                    warehouseLabel(
                      (warehousesQ.data ?? []).find(
                        (w) => w.id === deliveryOrder.warehouse_id
                      ) ?? null
                    ) ||
                    deliveryOrder.sales_location ||
                    "Not recorded"
                  }
                  muted={
                    !deliveryOrder.warehouse_id && !deliveryOrder.sales_location
                  }
                />
              </div>

              <DriverSubCard header={deliveryOrder} />

              {foldedNote && (
                <div className="mt-4 rounded-lg border border-warning-text/25 bg-warning-bg px-4 py-3">
                  <div className="font-mono text-[9.5px] font-semibold uppercase tracking-brand text-warning-text">
                    Remarks
                  </div>
                  <p className="mt-1.5 text-[13px] leading-relaxed text-warning-text">
                    {foldedNote}
                  </p>
                </div>
              )}
            </Section>

            <Section
              title={`Line items · ${items.length}`}
              actions={
                <span className="text-[11.5px] text-ink-muted">
                  Delivery quantities — no pricing
                </span>
              }
            >
              <DataTable<DoItem>
                tableId={`do-lines-${id}`}
                layoutFamily={DATA_TABLE_LAYOUT_FAMILIES.deliveryOrderLines} persistSort={false} persistFilters={false}
                rows={items}
                loading={false}
                columns={reno ? [...renoLineColumns<DoItem>(reno, false), ...lineColumns] : lineColumns}
                getRowKey={(l) => l.id}
                emptyLabel="No line items"
              />
            </Section>

            <OnsiteTwinCard kind="do" id={deliveryOrder.id} confirmed={rawStatus !== "draft" && rawStatus !== "cancelled"} />
            <DocAttachments
              docType="delivery_order"
              docId={deliveryOrder.id}
              canEdit={canWriteDo && !isCancelled}
              hint="Delivery photos: loading, at site, signed paperwork. The driver's proof-of-delivery photo shows here too."
            />
          </DetailMain>

          <DetailAside>
            <div className="hidden lg:sticky lg:top-[124px] space-y-3 md:block">
              <DeliveryStatusCard header={deliveryOrder} totalQty={totalQty} shipFrom={shipFromCode} />

              <SourceRackCard
                items={items}
                doId={deliveryOrder.id}
                locked={(DO_SHIPPED_STATES as readonly string[]).some((s) => s.toLowerCase() === rawStatus)}
                notify={notify}
              />

              <AsideCard title="Key dates">
                <KeyDateRow k="DO date" v={fmtDate(deliveryOrder.do_date)} />
                {(deliveryOrder as { pod_received_by?: string | null }).pod_received_by && <KeyDateRow k="Received by" v={(deliveryOrder as { pod_received_by?: string | null }).pod_received_by!} />}
                <KeyDateRow
                  k="Scheduled"
                  v={
                    deliveryOrder.customer_delivery_date
                      ? fmtDate(deliveryOrder.customer_delivery_date)
                      : deliveryOrder.expected_delivery_at
                        ? fmtDate(deliveryOrder.expected_delivery_at)
                        : "Not set"
                  }
                  muted={
                    !deliveryOrder.customer_delivery_date &&
                    !deliveryOrder.expected_delivery_at
                  }
                />
                <KeyDateRow
                  k="Delivered"
                  v={deliveredKeyDate(deliveryOrder)}
                  muted={!statusOf(deliveryOrder).delivered}
                />
              </AsideCard>

              <DoProofOfDeliveryCard h={deliveryOrder} />

              <AsideCard title="People">
                <PersonRow
                  initials={
                    deliveryOrder.driver_name
                      ? initialsOf(deliveryOrder.driver_name)
                      : "?"
                  }
                  name={deliveryOrder.driver_name || "Driver"}
                  role={
                    deliveryOrder.driver_name
                      ? `Driver${deliveryOrder.vehicle ? ` · ${deliveryOrder.vehicle}` : ""}`
                      : "Not yet assigned"
                  }
                  tone={deliveryOrder.driver_name ? "accent" : "neutral"}
                />
                <PersonRow
                  initials={initialsOf(
                    deliveryOrder.issued_by_name ||
                      deliveryOrder.issued_by_name ||
                      deliveryOrder.salesperson_name ||
                      salespersonNameOf(
                        deliveryOrder.agent,
                        deliveryOrder.salesperson_id,
                        ""
                      )
                  )}
                  name={
                    deliveryOrder.issued_by_name ||
                    deliveryOrder.salesperson_name ||
                    salespersonNameOf(
                      deliveryOrder.agent,
                      deliveryOrder.salesperson_id,
                      "Issued by"
                    )
                  }
                  role={
                    deliveryOrder.issued_by_name
                      ? "Issued by"
                      : deliveryOrder.agent || deliveryOrder.salesperson_id
                        ? "Salesperson"
                        : "Not recorded"
                  }
                  tone="neutral"
                />
              </AsideCard>

              {deliveryOrder.so_doc_no && (
                <AsideCard title={`Collected on ${deliveryOrder.so_doc_no}`}>
                  <CollectedOnOrderCard
                    soDocNo={deliveryOrder.so_doc_no}
                    payments={soPaymentsQ.data}
                    error={soPaymentsQ.error}
                    isLoading={soPaymentsQ.isLoading}
                    currency={deliveryOrder.currency}
                  />
                </AsideCard>
              )}

              <AsideCard title="Recent activity">
                <ActivityRow
                  title={`Status · ${statusOf(deliveryOrder).label}`}
                  meta={fmtDate(deliveryOrder.do_date)}
                  dot={
                    statusOf(deliveryOrder).tone === "success"
                      ? "success"
                      : statusOf(deliveryOrder).tone === "error"
                        ? "muted"
                        : "primary"
                  }
                />
                {deliveryOrder.customer_delivery_date && (
                  <ActivityRow
                    title={`Delivery scheduled ${fmtDate(deliveryOrder.customer_delivery_date)}`}
                    meta={fmtDate(deliveryOrder.do_date)}
                    dot="primary"
                  />
                )}
                <ActivityRow
                  title={
                    deliveryOrder.so_doc_no
                      ? `Created from ${deliveryOrder.so_doc_no}`
                      : "Created"
                  }
                  meta={`${fmtDate(deliveryOrder.created_at || deliveryOrder.do_date)}${
                    deliveryOrder.issued_by_name
                      ? ` · ${deliveryOrder.issued_by_name}`
                      : ""
                  }`}
                  dot="muted"
                  isLast
                />
              </AsideCard>
            </div>
          </DetailAside>
        </DetailGrid>
      </div>

      <div className="fixed inset-x-0 bottom-0 z-20 border-t border-border bg-surface/95 px-3 pb-6 pt-2.5 shadow-slab backdrop-blur-sm md:hidden">
        {canWriteDo && (
          <div className="mb-1.5 flex flex-col gap-0.5">
            <NextStepNote id="do-advance-reason-phone" reason={advanceNote} />
            <NextStepNote id="do-si-reason-phone" reason={siReason} />
          </div>
        )}
        {canWriteDo && (
          <div className="mb-2 flex items-center gap-2">
            {advanceStep && (
            <button
              type="button"
              onClick={doAdvance}
              className="inline-flex h-11 flex-1 items-center justify-center gap-1.5 rounded-lg border border-border bg-surface text-[13.5px] font-bold text-ink hover:bg-surface-dim"
            >
              <CheckCircle2 size={16} /> {advanceStep.label}
            </button>
            )}
            <MarkDeliveredButton doId={deliveryOrder.id} doNumber={deliveryOrder.do_number} status={deliveryOrder.status} phone />
            <button
              type="button"
              onClick={goConvertToSi}
              disabled={!canConvertToSi}
              aria-describedby={siReason ? "do-si-reason-phone" : undefined}
              className="inline-flex h-11 flex-1 items-center justify-center gap-1.5 rounded-lg bg-primary text-[13.5px] font-bold text-white shadow-sm hover:bg-primary-ink disabled:bg-primary/40"
            >
              <Receipt size={16} /> {transferToLabel('si')}
            </button>
          </div>
        )}
        <div className="flex items-center gap-2">
          {canWriteDo && (
            <button
              type="button"
              onClick={goEdit}
              className="inline-flex h-11 flex-1 items-center justify-center gap-1.5 rounded-lg border border-border bg-surface text-[13.5px] font-bold text-ink hover:bg-surface-dim"
            >
              <Edit3 size={16} /> Edit
            </button>
          )}
          <button
            type="button"
            onClick={() => setModal("print")}
            className={cn(
              "inline-flex h-11 items-center justify-center gap-1.5 rounded-lg bg-surface-2 text-primary-ink hover:bg-primary-soft",
              canWriteDo ? "w-11" : "flex-1 text-[13.5px] font-bold"
            )}
            aria-label="Print PDF"
          >
            <Printer size={17} />
            {!canWriteDo && <span>Print PDF</span>}
          </button>
          <button
            type="button"
            onClick={goCall}
            disabled={!deliveryOrder.phone}
            className="inline-flex h-11 w-11 items-center justify-center rounded-lg bg-surface-2 text-primary-ink hover:bg-primary-soft disabled:opacity-40"
            aria-label={
              deliveryOrder.phone
                ? `Call ${deliveryOrder.phone}`
                : "No phone on file"
            }
          >
            <PhoneIcon size={17} />
          </button>
        </div>
      </div>

      {historyOpen && (
        <DocumentHistoryDrawer doc="DELIVERY_ORDER" id={String(deliveryOrder.id)}
          label={deliveryOrder.do_number} onClose={() => setHistoryOpen(false)} />
      )}
      <DocumentRelationshipMapModal
        open={modal === "relmap"}
        onClose={closeModal}
        nodes={chainNodes}
        onNodeClick={(n) => {
          if (onChainNodeClick(n)) closeModal();
        }}
        pairing={chainPairing}
      />
      <DocumentChoiceDialog
        prompt={chainChoice}
        onClose={closeChainChoice}
        onPick={pickChainChoice}
      />
      <PrintPreviewModal
        open={modal === "print"}
        onClose={closeModal}
        docTitle="Delivery Order"
        docNo={deliveryOrder.do_number}
        rows={printRows}
        onViewPdf={() => doDeliverPdf("preview")}
        onPrint={() => doDeliverPdf("print")}
        onDownload={() => doDeliverPdf("save")}
      />
    </div>
  );
}

function Divider() {
  return (
    <span className="inline-flex items-center text-border-strong">
      <CircleDot size={4} className="mx-0.5 opacity-40" />
    </span>
  );
}

export default DeliveryOrderDetailV2;
