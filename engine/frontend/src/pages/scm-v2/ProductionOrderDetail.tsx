import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  ArrowLeft, FileText, Pencil, Plus, Trash2, Printer, Save, Ban, ArrowRightLeft,
  ChevronDown, RotateCcw, History, Check, Download, Send,
} from 'lucide-react';
import { Button } from '@2990s/design-system';
import { buildVariantSummary, fmtDate, fmtDateTime, fmtMoneySen } from '@2990s/shared';
import { poDisplayNumber } from '../../vendor/scm/lib/po-status';

const fmtDmy = fmtDate;
import { formatPhone } from '@2990s/shared/phone';
import { PrintPreviewModal, usePrintPreview } from '../../components/scm-v2/PrintPreviewModal';
import type { PdfAction } from '../../vendor/scm/lib/pdf-common';
import {
  useOutstandingSoItems,
  type PoItemRow,
} from '../../vendor/scm/lib/production-order-queries';
import {
  useProductionOrderDetail,
  PRODUCTION_ORDER_REF,
  useUpdateProductionOrderHeader,
  useAddProductionOrderItem,
  useUpdateProductionOrderItem,
  useDeleteProductionOrderItem,
  useConfirmProductionOrder,
  useReopenProductionOrder,
} from '../../vendor/scm/lib/production-order-queries';
import {
  useSuppliers,
  useSupplierDetail,
  type BindingRow,
  type SupplierRow,
} from '../../vendor/scm/lib/suppliers-queries';
import { useMfgProducts, useMaintenanceConfig, useSpecialAddons } from '../../vendor/scm/lib/mfg-products-queries';
import { useFabricTrackings } from '../../vendor/scm/lib/fabric-queries';
import { useWarehouses } from '../../vendor/scm/lib/inventory-queries';
import { sortByText } from '../../vendor/scm/lib/sort-options';
import {
  computeMfgPoUnitCost,
  type MfgFabricTier,
  type PoPriceMatrix,
} from '@2990s/shared/mfg-pricing';
import { PoLineCard, emptyPoLine, type PoLineDraft } from '../../vendor/scm/components/PoLineCard';
import { useConfirm } from '../../vendor/scm/components/ConfirmDialog';
import { useNotify } from '../../vendor/scm/components/NotifyDialog';
import { SkeletonDetailPage } from '../../vendor/scm/components/Skeleton';
import { StatusPill } from '../../vendor/scm/components/StatusPill';
import { usePoCancelAction } from './use-production-cancel-action';
import { SearchableSelect } from '../../vendor/scm/components/SearchableSelect';
import { useAuth as useHouzsAuth } from '../../auth/AuthContext';
import { canOperateProductionOrders } from '../../auth/salesAccess';
import { SoLinePhotoStrip } from '../../components/scm-v2/SoLinePhotoStrip';
import {
  uploadProductionItemPhoto,
  deleteProductionItemPhoto,
  isProductionOwnedPhotoKey,
} from '../../vendor/scm/lib/sales-order-queries';
import {
  useApprovePo,
  useSendAmendment,
  type SoRevisionRow,
} from '../../vendor/scm/lib/so-amendment-queries';
import styles from './SalesOrderDetail.module.css';
import { computeTotalHeight, isTotalHeightCategory, isTotalHeightPart } from '../../vendor/shared/total-height';
import { DateField } from "../../vendor/scm/components/DateField";

import { ADD_LINE_LABEL } from '../../vendor/scm/lib/add-line-handoff';
import { purchaseOrderLinesLocked } from '../../vendor/scm/lib/line-add-lock';
import { useAddLineHandoff } from '../../vendor/scm/lib/useAddLineHandoff';
import { useProductionRevisions } from '../../vendor/scm/lib/production-order-queries';
import { useRenoDocInfo } from './RenovationDocInfo';
import { renoPoCategoryClashes, renoPoCategoryRefusal } from './renovationPoCategory';

const RENO_CATEGORY_NOTE = {
  fontSize: 'var(--fs-12)', fontWeight: 700,
  color: 'var(--c-danger, #b8331f)',
  background: 'rgba(184, 51, 31, 0.06)',
  border: '1px solid rgba(184, 51, 31, 0.3)',
  borderRadius: 'var(--radius-sm)',
  padding: '8px 10px',
  margin: 'var(--space-2) var(--space-3) 0',
  display: 'grid', gap: 2,
} as const;
const ICON = { size: 16, strokeWidth: 1.75 } as const;

const fmtRm = (centi: number | null | undefined, currency = 'MYR'): string => {
  const v = centi ?? 0;
  return fmtMoneySen(v, currency);
};

type HeaderDraft = {
  supplierId: string;
  poDate: string;
  expectedAt: string;
  supplierDeliveryDate2: string;
  supplierDeliveryDate3: string;
  supplierDeliveryDate4: string;
  currency: string;
  notes: string;
  purchaseLocationId: string;
  productionTimeHours: string;
  planStart: string;
};

type EditLine = PoLineDraft & { itemId?: string };

type SupplierDateKey = 'supplierDeliveryDate2' | 'supplierDeliveryDate3' | 'supplierDeliveryDate4';
const SUPPLIER_DATE_KEYS: readonly SupplierDateKey[] = [
  'supplierDeliveryDate2', 'supplierDeliveryDate3', 'supplierDeliveryDate4',
] as const;
const SUPPLIER_DATE_LABEL: Record<SupplierDateKey, string> = {
  supplierDeliveryDate2: 'Supplier Date 2',
  supplierDeliveryDate3: 'Supplier Date 3',
  supplierDeliveryDate4: 'Supplier Date 4',
};

const blankDateToNull = (v: string | null | undefined): string | null => {
  const s = (v ?? '').trim();
  return s === '' ? null : s;
};

const headerSnapshot = (p: any): HeaderDraft => ({
  supplierId:            p.supplier_id ?? '',
  poDate:                p.po_date ?? '',
  expectedAt:            p.expected_at ?? '',
  supplierDeliveryDate2: p.supplier_delivery_date_2 ?? '',
  supplierDeliveryDate3: p.supplier_delivery_date_3 ?? '',
  supplierDeliveryDate4: p.supplier_delivery_date_4 ?? '',
  currency:              p.currency ?? 'MYR',
  notes:                 p.notes ?? '',
  purchaseLocationId:    p.purchase_location_id ?? '',
  productionTimeHours: (p as { production_time_hours?: number | string | null }).production_time_hours == null ? '' : String((p as { production_time_hours?: number | string | null }).production_time_hours),
  planStart: (p as { plan_start?: string | null }).plan_start ?? '',
});

const draftFromItem = (it: PoItemRow): EditLine => ({
  rid:            `i${it.id}`,
  itemId:         it.id,
  bindingId:      it.binding_id ?? undefined,
  materialKind:   it.material_kind,
  itemCode:   it.item_code,
  materialName:   it.material_name,
  notes:          it.notes ?? '',
  supplierSku:    it.supplier_sku ?? undefined,
  qty:            it.qty,
  unitPriceSen: it.unit_price_sen,
  discountSen:  it.discount_sen ?? 0,
  deliveryDate:   it.delivery_date ?? undefined,
  supplierDeliveryDate2: it.supplier_delivery_date_2 ?? undefined,
  supplierDeliveryDate3: it.supplier_delivery_date_3 ?? undefined,
  supplierDeliveryDate4: it.supplier_delivery_date_4 ?? undefined,
  warehouseId:    it.warehouse_id ?? undefined,
  category:       it.item_group ?? undefined,
  variants:       (it.variants as Record<string, unknown> | null) ?? {},
  soItemId:       it.so_item_id ?? null,
  /* An existing line's stored price is authoritative — don't let the cost
     auto-recompute clobber it on enter-edit. Editing the variants re-arms it. */
  priceTouched:   true,
});

export const ProductionOrderDetail = () => {
  const { id: docRef } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const addLineHandoff = useAddLineHandoff();
  const detail = useProductionOrderDetail(docRef ?? null);
  const id: string | undefined = detail.data?.purchaseOrder.id;
  const updateHeader = useUpdateProductionOrderHeader();
  const { cancelPo, isPending: cancelling } = usePoCancelAction();
  const confirm = useConfirmProductionOrder();
  const reopen = useReopenProductionOrder();
  const addItem = useAddProductionOrderItem();
  const updateItem = useUpdateProductionOrderItem();
  const deleteItem = useDeleteProductionOrderItem();
  const askConfirm = useConfirm();
  const notify = useNotify();
  const executeCancel = (poNumber: string) => {
    if (!id) return;
    void cancelPo(id, poNumber);
  };
  const warehousesQTop = useWarehouses();
  const outstandingSoQ = useOutstandingSoItems();

  const { can, pageAccess } = useHouzsAuth();
  const mayEditPoPhotos = canOperateProductionOrders(can, pageAccess);
  const uploadLinePhoto = async (itemId: string, file: File) => {
    if (!po?.id) return;
    await uploadProductionItemPhoto(po.id, itemId, file);
    await detail.refetch();
  };
  const deleteLinePhoto = async (itemId: string, photoKey: string) => {
    if (!po?.id) return;
    await deleteProductionItemPhoto(po.id, itemId, photoKey);
    await detail.refetch();
  };
  const approvePo = useApprovePo();
  const sendAmendment = useSendAmendment();
  const [activeTab, setActiveTab] = useState<'order' | 'revisions'>('order');

  const po = detail.data?.purchaseOrder ?? null;
  const items = useMemo(() => detail.data?.items ?? [], [detail.data?.items]);

  const poSupplierId = po?.supplier_id ?? '';
  const supplierDetailQ = useSupplierDetail(poSupplierId || null);
  const bindings = useMemo(() => supplierDetailQ.data?.bindings ?? [], [supplierDetailQ.data?.bindings]);
  const allSkusQ = useMfgProducts();
  const allSkus = useMemo(() => allSkusQ.data ?? [], [allSkusQ.data]);
  const warehousesForLines = warehousesQTop.data ?? [];
  const supplierMaintQ = useMaintenanceConfig(
    poSupplierId ? `supplier:${poSupplierId}` : '',
    { enabled: Boolean(poSupplierId) },
  );
  const masterMaintQ = useMaintenanceConfig('master', {
    enabled: !poSupplierId || !supplierMaintQ.data?.data,
  });
  const maint = supplierMaintQ.data?.data ?? masterMaintQ.data?.data ?? null;
  const fabrics = useFabricTrackings().data ?? [];
  const specialAddonsQ = useSpecialAddons();
  const specialsPools = useMemo(() => {
    const rows = (specialAddonsQ.data ?? [])
      .filter((r) => r.active)
      .slice()
      .sort((a, b) => a.sortOrder - b.sortOrder || (a.code ?? '').localeCompare(b.code ?? ''));
    const pick = (cat: string) => rows.filter((r) => r.categories.includes(cat));
    return { bedframe: pick('BEDFRAME'), sofa: pick('SOFA') };
  }, [specialAddonsQ.data]);

  const categoryForCode = (code: string): string | undefined =>
    allSkus.find((p) => p.code === code)?.category.toLowerCase();

  const [searchParams] = useSearchParams();
  const [isEditing, setIsEditing] = useState(() => searchParams.get('edit') === '1');

  const [headerDraft, setHeaderDraft] = useState<HeaderDraft | null>(null);
  const [editLines, setEditLines] = useState<EditLine[]>([]);
  const [savingDraft, setSavingDraft] = useState(false);
  const reno = useRenoDocInfo('pro', id);
  const [categoryRefusal, setCategoryRefusal] = useState<string | null>(null);

  // PR-DRAFT-removal — Production Orders are always SUBMITTED on create (no DRAFT). Header
  // edits stay open while the Production Order can still be received (SUBMITTED / PARTIALLY_RECEIVED).
  // Tier 2 downstream-lock — also lock once a non-cancelled GRN exists; the GRN
  // must be cancelled / deleted before editing again. Partial receiving (more
  // GRNs) is still allowed via the list's Convert-to-GRN action.
  const hasChildren = Boolean(po?.has_children);
  const isEditableStatus = po ? (po.status === 'DRAFT' || po.status === 'SUBMITTED' || po.status === 'PARTIALLY_RECEIVED') : false;
  /* Owner 2026-08-20 (§8 GAP-1) — a GRN no longer freezes the WHOLE Production Order. The
     lock is now field-level (matching the backend po-identity-lock):
       · hardLocked — RECEIVED / CANCELLED: everything read-only, no Edit at all.
       · lockedDueToChildren — a live GRN exists: only the INHERITED header
         fields (supplier / currency / purchase location) + the LINES freeze; the
         Production Order's own dates + notes stay editable. To change an inherited field,
         cancel the GRN and edit the Production Order.
     `isLocked` (= hard OR children) still gates the LINE editor + inherited
     fields; `hardLocked` gates the Edit button + the Production Order-own header fields. */
  const hardLocked = po ? !isEditableStatus : true;
  const isLocked = po ? purchaseOrderLinesLocked({ status: po.status, has_children: po.has_children ?? null }) : true;
  const lockedDueToChildren = po ? (isEditableStatus && hasChildren) : false;

  useEffect(() => {
    if (hardLocked && isEditing && docRef) navigate(PRODUCTION_ORDER_REF.pagePath(docRef), { replace: true });
  }, [hardLocked, isEditing]);

  useEffect(() => {
    if (!isEditing) { setEditLines([]); return; }
    setEditLines(items.map(draftFromItem));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isEditing, items]);

  const fabricTierForLine = (line: EditLine): MfgFabricTier | null => {
    const code = String(line.variants.fabricCode ?? '');
    if (!code) return null;
    const f = fabrics.find((x) => x.fabric_code === code);
    if (!f) return null;
    const cat = line.category?.toLowerCase();
    if (cat === 'sofa')     return f.sofa_price_tier ?? f.price_tier ?? null;
    if (cat === 'bedframe') return f.bedframe_price_tier ?? f.price_tier ?? null;
    return null;
  };
  const recomputeLineCost = (line: EditLine): number => {
    const binding = line.bindingId
      ? bindings.find((b) => b.id === line.bindingId)
      : bindings.find((b) => b.item_code === line.itemCode);
    if (!binding) return line.unitPriceSen;
    const category = (line.category?.toUpperCase() ?? '') as
      'BEDFRAME' | 'SOFA' | 'MATTRESS' | 'ACCESSORY' | 'SERVICE' | '';
    if (!category) return binding.unit_price_sen;
    const v = line.variants;
    const specials = Array.isArray(v.specials) ? (v.specials as string[]) : [];
    const breakdown = computeMfgPoUnitCost(
      {
        category,
        priceMatrix:    (binding.price_matrix ?? null) as PoPriceMatrix,
        unitPriceSen: binding.unit_price_sen,
        fabricTier:     fabricTierForLine(line),
        seatSize:       category === 'SOFA' ? (v.seatHeight as string | undefined) ?? null : null,
        divanHeight:    (v.divanHeight as string | undefined) ?? null,
        legHeight:      category === 'BEDFRAME' ? (v.legHeight as string | undefined) ?? null : null,
        sofaLegHeight:  category === 'SOFA' ? (v.legHeight as string | undefined) ?? null : null,
        totalHeight:    (v.totalHeight as string | undefined) ?? null,
        specials,
      },
      maint,
    );
    return breakdown.unitPriceSen;
  };

  useEffect(() => {
    if (!isEditing) return;
    setEditLines((prev) => {
      let changed = false;
      const next = prev.map((l) => {
        if (l.priceTouched) return l;
        const cost = recomputeLineCost(l);
        if (cost === l.unitPriceSen) return l;
        changed = true;
        return { ...l, unitPriceSen: cost };
      });
      return changed ? next : prev;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isEditing, bindings, fabrics, maint, editLines]);

  const generatePoPdf = (docTitle?: string, action: PdfAction = 'save') => {
    if (!po) return;
    const wh = (warehousesQTop.data ?? []).find((w) => w.id === po.purchase_location_id);
    const headerForPdf = {
      ...po,
      purchase_location_name: wh ? wh.code : null,
      delivery_address: wh?.location ?? null,
      your_ref_no:      (po as unknown as { your_ref_no?: string | null }).your_ref_no      ?? null,
      source_so_doc_no: (po as unknown as { source_so_doc_no?: string | null }).source_so_doc_no ?? null,
    };
    import('../../vendor/scm/lib/production-order-pdf').then(({ generateProductionOrderPdf }) =>
      generateProductionOrderPdf(headerForPdf, items, { ...(docTitle ? { docTitle } : {}), action }),
    ).catch((e) => notify({ title: 'PDF generation failed', body: `${e instanceof Error ? e.message : 'Something went wrong.'}`, tone: 'error' }));
  };
  const print = usePrintPreview((action: PdfAction) => generatePoPdf(undefined, action));

  if (detail.isPending) {
    return <SkeletonDetailPage />;
  }
  if (detail.isError || !po) {
    return (
      <div className={styles.page}>
        <Link to="/scm/production-orders" className={styles.backBtn}>
          <ArrowLeft {...ICON} />
          <span>Back</span>
        </Link>
        <div className={styles.bannerWarn}>
          <strong>Production order not found.</strong>
          {detail.error instanceof Error ? ` ${detail.error.message}` : null}
        </div>
      </div>
    );
  }

  const visibleItems = items;

  const soLinkOptionsFor = (l: EditLine): Array<{ value: string; label: string }> => {
    const code = l.itemCode.trim().toUpperCase();
    const opts: Array<{ value: string; label: string }> = [];
    if (code) {
      for (const s of outstandingSoQ.data ?? []) {
        if ((s.itemCode ?? '').trim().toUpperCase() !== code) continue;
        const who = s.debtorName ? ` · ${s.debtorName}` : '';
        opts.push({ value: s.soItemId, label: `${s.soDocNo}${who} · ${s.remainingQty} short` });
      }
    }
    if (l.soItemId && !opts.some((o) => o.value === l.soItemId)) {
      const stored = items.find((it) => it.id === l.itemId);
      opts.unshift({
        value: l.soItemId,
        label: `${stored?.so_doc_no ?? 'Linked Sales Order'} · currently linked`,
      });
    }
    return opts;
  };

  const driftCount = visibleItems.filter((it) => it.so_drift).length;
  const showDrift = po.status === 'SUBMITTED' || po.status === 'PARTIALLY_RECEIVED';
  const itemsSubtotal = isEditing
    ? editLines.reduce((s, d) => s + Math.max(0, d.qty * d.unitPriceSen - (d.discountSen ?? 0)), 0)
    : visibleItems.reduce((s, it) => s + (it.line_total_sen ?? 0), 0);
  const grandTotal = itemsSubtotal + (po.tax_sen ?? 0);

  const renderReceived = (it: PoItemRow) => {
    const receipts = it.receipts ?? [];
    if (receipts.length === 0) return <span className={styles.muted}>—</span>;
    const remaining = Math.max(0, it.qty - (it.received_qty ?? 0));
    return (
      <div>
        {receipts.map((r, ri) => (
          <div key={ri} style={{ fontWeight: 600, whiteSpace: 'nowrap' }}>
            {r.grnNumber} <span className={styles.muted} style={{ fontWeight: 400 }}>×{r.qty}</span>
          </div>
        ))}
        <div style={{
          fontSize: 'var(--fs-11)', marginTop: 1,
          color: remaining > 0 ? 'var(--c-festive-b, #B8331F)' : 'var(--c-secondary-a, #2F5D4F)',
        }}>
          {remaining > 0 ? `Balance ${remaining}` : 'Fully received'}
        </div>
      </div>
    );
  };

  const headerView = headerDraft ?? headerSnapshot(po);

  const setHeaderField = (k: keyof HeaderDraft, v: string) => {
    setHeaderDraft((h) => ({ ...(h ?? headerSnapshot(po)), [k]: v }));
    if (lockedDueToChildren) return;
    if (k === 'expectedAt') {
      setEditLines((prev) => prev.map((d) => ({ ...d, deliveryDate: v || undefined })));
    }
    if (k === 'supplierDeliveryDate2') {
      setEditLines((prev) => prev.map((d) => (d.supplierDeliveryDate2 ? d : { ...d, supplierDeliveryDate2: v || undefined })));
    }
    if (k === 'supplierDeliveryDate3') {
      setEditLines((prev) => prev.map((d) => (d.supplierDeliveryDate3 ? d : { ...d, supplierDeliveryDate3: v || undefined })));
    }
    if (k === 'supplierDeliveryDate4') {
      setEditLines((prev) => prev.map((d) => (d.supplierDeliveryDate4 ? d : { ...d, supplierDeliveryDate4: v || undefined })));
    }
  };

  const applySupplierDateToAll = (k: SupplierDateKey): number => {
    const v = (headerView[k] ?? '').trim();
    if (!v) return 0;
    setEditLines((prev) => prev.map((d) => ({ ...d, [k]: v })));
    return editLines.length;
  };

  const patchLine = (rid: string, patch: Partial<EditLine>) =>
    setEditLines((prev) => prev.map((l) => (l.rid === rid ? { ...l, ...patch } : l)));

  const pickBinding = (rid: string, b: BindingRow) =>
    patchLine(rid, {
      bindingId:      b.id,
      materialKind:   b.material_kind,
      itemCode:   b.item_code,
      materialName:   b.material_name,
      supplierSku:    b.supplier_sku,
      unitPriceSen: b.unit_price_sen,
      category:       categoryForCode(b.item_code),
      priceTouched:   false,
    });

  const setVariant = (rid: string, k: string, v: unknown) =>
    setEditLines((prev) => prev.map((l) => {
      if (l.rid !== rid) return l;
      const variants: Record<string, unknown> = { ...l.variants, [k]: v };
      if (isTotalHeightCategory(l.category) && isTotalHeightPart(k)) {
        variants.totalHeight = computeTotalHeight(l.category, variants);
      }
      return { ...l, variants, priceTouched: false };
    }));

  const startAddLine = () =>
    setEditLines((prev) => [...prev, {
      ...emptyPoLine(),
      warehouseId:  po.purchase_location_id ?? undefined,
      deliveryDate: headerView.expectedAt || undefined,
    }]);
  addLineHandoff.current = { enabled: isEditing && !isLocked, onTrigger: startAddLine };

  const removeLine = async (rid: string) => {
    const l = editLines.find((x) => x.rid === rid);
    if (!l) return;
    if (!l.itemId) { setEditLines((prev) => prev.filter((x) => x.rid !== rid)); return; }
    if (await askConfirm({
      title: 'Remove this line?',
      body: 'The line is deleted and its converted SO quantity is released back to the From-SO picker.',
      confirmLabel: 'Remove',
      danger: true,
    })) {
      deleteItem.mutate(
        { poId: po.id, itemId: l.itemId },
        { onSuccess: () => setEditLines((prev) => prev.filter((x) => x.rid !== rid)) },
      );
    }
  };

  const enterEdit = () => {
    setHeaderDraft(null);
    setCategoryRefusal(null);
    setEditLines(items.map(draftFromItem));
    setIsEditing(true);
  };

  const categoryClashes = renoPoCategoryClashes(reno, editLines, (code) => allSkus.find((p) => p.code === code)?.category_group);
  const handleSave = async () => {
    if (savingDraft) return;
    const blankLine = editLines.find((d) => !d.itemCode.trim());
    if (blankLine) {
      notify({ title: 'Every line needs a product', body: 'Pick a product for each line, or remove the empty one before saving.', tone: 'error' });
      return;
    }
    if (categoryClashes.size > 0) {
      setCategoryRefusal([...categoryClashes.values()][0]!);
      return;
    }
    setCategoryRefusal(null);
    setSavingDraft(true);
    // New lines saved during this Save, so a refused Save does not insert them twice when it is pressed again.
    const savedNow = new Map<string, PoItemRow>();
    try {
      if (headerDraft) {
        await updateHeader.mutateAsync({
          id: po.id,
          ...(headerDraft as Record<string, unknown>),
          supplierDeliveryDate2: blankDateToNull(headerDraft.supplierDeliveryDate2),
          supplierDeliveryDate3: blankDateToNull(headerDraft.supplierDeliveryDate3),
          supplierDeliveryDate4: blankDateToNull(headerDraft.supplierDeliveryDate4),
        });
      }
      const byId = new Map(items.map((it) => [it.id, it]));
      for (const d of editLines) {
        if (!d.itemId) {
          const added = await addItem.mutateAsync({
            poId: po.id,
            materialKind:   d.materialKind,
            itemCode:   d.itemCode,
            materialName:   d.materialName || d.itemCode,
            notes:          d.notes || undefined,
            supplierSku:    d.supplierSku,
            qty:            d.qty,
            unitPriceSen: d.unitPriceSen,
            bindingId:      d.bindingId,
            discountSen:  d.discountSen,
            deliveryDate:   d.deliveryDate || undefined,
            supplierDeliveryDate2: d.supplierDeliveryDate2 || undefined,
            supplierDeliveryDate3: d.supplierDeliveryDate3 || undefined,
            supplierDeliveryDate4: d.supplierDeliveryDate4 || undefined,
            warehouseId:    d.warehouseId  || undefined,
            itemGroup:      d.category,
            variants:       Object.keys(d.variants).length ? d.variants : undefined,
            soItemId:       d.soItemId ?? null,
          });
          savedNow.set(d.rid, added.item);
          continue;
        }
        const it = byId.get(d.itemId);
        if (!it) continue;
        const changed =
          d.itemCode !== it.item_code ||
          (d.materialName || d.itemCode) !== it.material_name ||
          (d.notes ?? '') !== (it.notes ?? '') ||
          (d.supplierSku ?? '') !== (it.supplier_sku ?? '') ||
          (d.category ?? '') !== (it.item_group ?? '') ||
          d.qty !== it.qty ||
          d.unitPriceSen !== it.unit_price_sen ||
          (d.discountSen ?? 0) !== (it.discount_sen ?? 0) ||
          (d.deliveryDate ?? null) !== (it.delivery_date ?? null) ||
          (d.supplierDeliveryDate2 ?? null) !== (it.supplier_delivery_date_2 ?? null) ||
          (d.supplierDeliveryDate3 ?? null) !== (it.supplier_delivery_date_3 ?? null) ||
          (d.supplierDeliveryDate4 ?? null) !== (it.supplier_delivery_date_4 ?? null) ||
          (d.warehouseId ?? null) !== (it.warehouse_id ?? null) ||
          (d.soItemId ?? null) !== (it.so_item_id ?? null) ||
          JSON.stringify(d.variants ?? {}) !== JSON.stringify((it.variants as Record<string, unknown> | null) ?? {});
        if (!changed) continue;
        await updateItem.mutateAsync({
          poId: po.id, itemId: d.itemId,
          itemCode:   d.itemCode,
          materialName:   d.materialName || d.itemCode,
          notes:          d.notes ?? '',
          supplierSku:    d.supplierSku,
          qty:            d.qty,
          unitPriceSen: d.unitPriceSen,
          discountSen:  d.discountSen ?? 0,
          deliveryDate:   blankDateToNull(d.deliveryDate),
          supplierDeliveryDate2: blankDateToNull(d.supplierDeliveryDate2),
          supplierDeliveryDate3: blankDateToNull(d.supplierDeliveryDate3),
          supplierDeliveryDate4: blankDateToNull(d.supplierDeliveryDate4),
          warehouseId:    d.warehouseId ?? null,
          itemGroup:      d.category,
          variants:       d.variants ?? {},
          soItemId:       d.soItemId ?? null,
        });
      }
      navigate(`/scm/production-orders/${po.id}`);
    } catch (e) {
      const refusal = renoPoCategoryRefusal(e);
      if (savedNow.size > 0) {
        setEditLines((prev) => prev.map((l) => { const row = savedNow.get(l.rid); return row ? draftFromItem(row) : l; }));
      }
      if (refusal) setCategoryRefusal(refusal);
      else notify({ title: 'Save failed', body: `${e instanceof Error ? e.message : 'Something went wrong.'}`, tone: 'error' });
    } finally {
      setSavingDraft(false);
    }
  };

  const openAmendment = (po as unknown as { open_amendment?: { id: string; status: string; amendment_no: string } | null }).open_amendment ?? null;
  const canAmendAction = can('scm.amendment.approve_po');

  const handleApprovePo = () => {
    if (!openAmendment) return;
    askConfirm({
      title: `Approve Production Order ${po.po_number}?`,
      body: 'This applies the supplier-confirmed changes to this Production Order: it is re-derived in place '
        + '(same Production Order number, revision bumped) and the current version is snapshotted into Revisions. This cannot be undone.',
      confirmLabel: 'Approve Production Order',
    }).then((ok) => {
      if (!ok) return;
      approvePo.mutate({ id: openAmendment.id }, {
        onError: (e) => {
          /* approve-po may 409 with { code:'received_floor', poItemId, revisedQty,
             receivedQty } — the revised qty on a line is below what's already been
             received, so a Purchase Return must clear the excess first. Read the
             structured body off the thrown error (authed-fetch rides err.body /
             err.status) and render ONE plain sentence naming the line — never the
             raw JSON. Any other error falls back to its humanised message. */
          const body = (e as { body?: Record<string, unknown> }).body ?? null;
          if (body && body.code === 'received_floor') {
            const hit = items.find((it) => it.id === String(body.poItemId ?? ''));
            const lineName = (hit?.material_name || hit?.item_code || '').trim();
            const revised = Number(body.revisedQty ?? 0);
            const received = Number(body.receivedQty ?? 0);
            notify({
              title: 'Cannot approve — quantity already received',
              body: (lineName
                ? `The line for ${lineName} would be revised down to ${revised}, but ${received} have already been received. `
                : `One Production Order line would be revised down to ${revised}, but ${received} have already been received. `)
                + 'Raise a Purchase Return for the excess first, then approve the VO again.',
              tone: 'error',
            });
            return;
          }
          notify({ title: 'Could not approve the Production Order', body: e instanceof Error ? e.message : 'Something went wrong.', tone: 'error' });
        },
        onSuccess: (res) => {
          const warns = (res as { warnings?: string[] } | undefined)?.warnings ?? [];
          if (warns.length) {
            notify({ title: 'Production Order revision approved — please check a few items', body: warns.join(' '), tone: 'info' });
          } else {
            notify({ title: 'Production Order revision approved' });
          }
        },
      });
    });
  };

  const handleSendAmendment = () => {
    if (!openAmendment) return;
    askConfirm({
      title: `Mark amendment ${openAmendment.amendment_no} as sent?`,
      body: 'This marks the VO SENT. There is no automatic email — download the Revised Production Order below and send it to the supplier yourself (print / WhatsApp).',
      confirmLabel: 'Mark sent',
    }).then((ok) => {
      if (!ok) return;
      sendAmendment.mutate({ id: openAmendment.id }, {
        onError: (e) => notify({ title: 'Could not mark sent', body: e instanceof Error ? e.message : 'Something went wrong.', tone: 'error' }),
        onSuccess: () => notify({ title: 'VO marked sent' }),
      });
    });
  };

  return (
    <div className={styles.page}>

      <div className="mb-3 border-b border-border pb-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex min-w-0 items-start gap-3">
            <button
              type="button"
              onClick={() => navigate('/scm/production-orders')}
              aria-label="Back to Production Orders"
              className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-border bg-surface text-ink-secondary hover:border-primary/50 hover:text-primary"
            >
              <ArrowLeft size={16} />
            </button>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2.5">
                <h1 className="font-display text-[22px] font-extrabold leading-tight tracking-tight text-ink">
                  {po.supplier?.name ?? po.supplier?.code ?? po.po_number}
                </h1>
                <StatusPill docType="production" status={po.status} />
              </div>
              <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[12.5px] text-ink-secondary">
                <span className="font-mono font-semibold text-primary-ink text-[15px]">
                  {poDisplayNumber(po.po_number, (po as unknown as { revision?: number | null }).revision)}
                </span>
                <span>·</span>
                <span>Ordered {fmtDmy(po.po_date)}</span>
                {po.expected_at && (
                  <>
                    <span>·</span>
                    <span>Expected {fmtDmy(po.expected_at)}</span>
                  </>
                )}
                <span>·</span>
                <span>{visibleItems.length} line{visibleItems.length === 1 ? '' : 's'}</span>
                {po.supplier?.code && (
                  <>
                    <span>·</span>
                    <span className="font-mono font-semibold">{po.supplier.code}</span>
                  </>
                )}
                <span>·</span>
                <span className="font-money font-semibold text-ink">
                  Total {fmtRm(grandTotal, po.currency)}
                </span>
              </div>
            </div>
          </div>
          <div className="flex min-w-0 flex-1 flex-wrap items-center justify-end gap-2">
          {((po as unknown as { revision?: number }).revision ?? 1) > 1 && (
            <span style={{
              display: 'inline-flex', alignItems: 'center', gap: 4,
              padding: '2px 8px', borderRadius: 'var(--radius-pill, 999px)',
              background: 'rgba(47, 93, 79, 0.12)', color: 'var(--c-secondary-a, #2F5D4F)',
              fontSize: 'var(--fs-11)', fontWeight: 700, whiteSpace: 'nowrap',
            }}>
              <History size={12} strokeWidth={1.75} />
              Revised · rev {(po as unknown as { revision?: number }).revision}
            </span>
          )}
          {!isEditing && (
            <>
            <Button variant="ghost" size="md" onClick={print.openPreview}>
              <Printer {...ICON} />
              <span>Print PDF</span>
            </Button>
            <PrintPreviewModal
              open={print.open}
              onClose={print.close}
              docTitle="Production Order"
              docNo={poDisplayNumber(po.po_number, (po as unknown as { revision?: number | null }).revision)}
              rows={[
                { label: 'Supplier', value: po.supplier?.name ?? po.supplier?.code ?? '—' },
                { label: 'Items', value: `${items.length} line${items.length === 1 ? '' : 's'}` },
              ]}
              {...print.handlers}
            />
            </>
          )}
          {isEditing && (po.status === 'SUBMITTED' || po.status === 'PARTIALLY_RECEIVED') && (
            <Button
              variant="ghost"
              size="md"
              onClick={() => navigate(`/scm/production-orders/from-so?poId=${po.id}`)}
            >
              <ArrowRightLeft {...ICON} />
              <span>From Sales Order</span>
            </Button>
          )}
          {po.status === 'DRAFT' && !isEditing && (
            <Button variant="primary" size="md"
              onClick={async () => {
                if (!(await askConfirm({
                  title: `Confirm Production Order ${po.po_number}?`,
                  body: 'This turns the draft into a live Production Order — it counts as MRP supply, locks the source SO lines, and becomes receivable (GRN).',
                  confirmLabel: 'Confirm Production Order',
                }))) return;
                confirm.mutate(po.id, {
                  onError: (err) => notify({ title: 'Confirm failed', body: `${err instanceof Error ? err.message : 'Something went wrong.'}`, tone: 'error' }),
                });
              }}
              disabled={confirm.isPending}>
              <span>{confirm.isPending ? 'Confirming…' : 'Confirm Production Order'}</span>
            </Button>
          )}
          {/* Owner 2026-09-09 —「Production Order cancelled 不需要审批，只需要 remark 原因取消」:
              the approval this button briefly routed through is gone, the
              mandatory reason it introduced is not. Same for a DRAFT and a live
              Production Order; the server refuses either without a reason. */}
          {(po.status === 'DRAFT' || po.status === 'SUBMITTED' || po.status === 'PARTIALLY_RECEIVED') && (
            <Button variant="ghost" size="md"
              onClick={() => executeCancel(po.po_number)}
              disabled={cancelling}>
              <Ban {...ICON} />
              <span>{cancelling ? 'Cancelling…' : 'Cancel Production Order'}</span>
            </Button>
          )}
          {po.status === 'CANCELLED' && (
            <Button variant="ghost" size="md"
              onClick={async () => {
                if (await askConfirm({
                  title: `Reopen Production Order ${po.po_number}?`,
                  body: 'Status returns to SUBMITTED and this Production Order re-claims its Sales-Order quota (those lines leave the From-SO picker again).',
                  confirmLabel: 'Reopen',
                })) {
                  reopen.mutate(po.id, {
                    onError: (err) => notify({ title: 'Reopen failed', body: `${err instanceof Error ? err.message : 'Something went wrong.'}`, tone: 'error' }),
                  });
                }
              }}
              disabled={reopen.isPending}>
              <RotateCcw {...ICON} />
              <span>{reopen.isPending ? 'Reopening…' : 'Reopen'}</span>
            </Button>
          )}
          {!isEditing ? (
            <Button variant="primary" size="md" onClick={enterEdit} disabled={hardLocked}>
              <Pencil {...ICON} />
              <span>Edit</span>
            </Button>
          ) : (
            <Button variant="primary" size="md" onClick={handleSave} disabled={savingDraft}>
              <Save {...ICON} />
              <span>{savingDraft ? 'Saving…' : 'Save'}</span>
            </Button>
          )}
          </div>
        </div>
      </div>

      {openAmendment && (openAmendment.status === 'SO_APPROVED' || openAmendment.status === 'PO_APPROVED') && (
        <div style={{
          display: 'flex', alignItems: 'center', justifyContent: 'space-between',
          flexWrap: 'wrap', gap: 'var(--space-3)',
          marginBottom: 'var(--space-3)',
          padding: 'var(--space-3) var(--space-4)',
          background: 'rgba(47, 93, 79, 0.10)',
          border: '1px solid var(--c-secondary-a, #2F5D4F)',
          borderRadius: 'var(--radius-md)',
          fontSize: 'var(--fs-13)',
        }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <History {...ICON} />
            <span>
              Revision ready — amendment{' '}
              <button
                type="button"
                onClick={() => navigate(`/scm/amendments/${openAmendment.id}`)}
                style={{
                  background: 'none', border: 'none', padding: 0, cursor: 'pointer',
                  color: 'var(--c-secondary-a, #2F5D4F)', fontWeight: 700,
                  fontSize: 'inherit', textDecoration: 'underline',
                }}
              >
                {openAmendment.amendment_no}
              </button>
              {' '}(view change details)
            </span>
            <StatusPill docType="soAmendment" status={openAmendment.status} />
            {openAmendment.status === 'SO_APPROVED'
              ? <span className={styles.muted}>Approve this Production Order to apply the supplier-confirmed changes.</span>
              : <span className={styles.muted}>Mark sent, then download the Revised Production Order to send to the supplier.</span>}
          </span>
          {canAmendAction && (
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
              {openAmendment.status === 'SO_APPROVED' && (
                <Button variant="primary" size="sm" onClick={handleApprovePo} disabled={approvePo.isPending}>
                  <Check {...ICON} />
                  <span>{approvePo.isPending ? 'Approving…' : 'Approve Production Order'}</span>
                </Button>
              )}
              {openAmendment.status === 'PO_APPROVED' && (
                <>
                  <Button variant="ghost" size="sm" onClick={() => generatePoPdf('Revised Production Order')}>
                    <Download {...ICON} />
                    <span>Download Revised Production Order</span>
                  </Button>
                  <Button variant="primary" size="sm" onClick={handleSendAmendment} disabled={sendAmendment.isPending}>
                    <Send {...ICON} />
                    <span>{sendAmendment.isPending ? 'Sending…' : 'Send'}</span>
                  </Button>
                </>
              )}
            </span>
          )}
        </div>
      )}

      {activeTab === 'revisions' ? (
        <PoRevisionsTab poId={po.id} currency={po.currency} />
      ) : (
      <>

      {po.status === 'DRAFT' && (
        <div style={{
          display: 'flex', alignItems: 'center', justifyContent: 'space-between',
          marginBottom: 'var(--space-3)',
          padding: 'var(--space-3) var(--space-4)',
          background: 'rgba(232, 107, 58, 0.08)',
          border: '1px solid var(--c-orange)',
          borderRadius: 'var(--radius-md)',
          fontSize: 'var(--fs-13)',
        }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 'var(--space-2)' }}>
            <FileText {...ICON} />
            <span>
              <strong>Draft — not yet confirmed.</strong>{' '}
              Review and Confirm to make it a live Production Order (it stays out of MRP supply, doesn't lock the source SO lines, and can't be received until then).
            </span>
          </span>
          <Button variant="primary" size="sm"
            onClick={async () => {
              if (!(await askConfirm({
                title: `Confirm Production Order ${po.po_number}?`,
                body: 'This turns the draft into a live Production Order — it counts as MRP supply, locks the source SO lines, and becomes receivable (GRN).',
                confirmLabel: 'Confirm Production Order',
              }))) return;
              confirm.mutate(po.id, {
                onError: (err) => notify({ title: 'Confirm failed', body: `${err instanceof Error ? err.message : 'Something went wrong.'}`, tone: 'error' }),
              });
            }}
            disabled={confirm.isPending}>
            <span>{confirm.isPending ? 'Confirming…' : 'Confirm Production Order'}</span>
          </Button>
        </div>
      )}

      {lockedDueToChildren && (
        <div className={styles.bannerWarn} style={{ marginBottom: 'var(--space-3)' }}>
          <strong>Locked — has a Goods Receipt.</strong>{' '}
          Cancel or delete the downstream GRN to edit this Production Order again.
        </div>
      )}

      <SupplierCard
        po={po}
        draft={headerView}
        onField={setHeaderField}
        onApplySupplierDateToAll={applySupplierDateToAll}
        locked={hardLocked}
        identityLocked={lockedDueToChildren}
        isEditing={isEditing}
      />

      <section className={styles.card}>
        <header className={styles.cardHeader}>
          <h2 className={styles.cardTitle}>Line items ({isEditing ? editLines.length : visibleItems.length})</h2>
          {isEditing && !isLocked && (
            <Button variant="primary" size="sm" onClick={startAddLine}>
              <Plus {...ICON} />
              <span>{ADD_LINE_LABEL}</span>
            </Button>
          )}
        </header>

        {isEditing && categoryRefusal && (
          <div role="alert" style={RENO_CATEGORY_NOTE} data-testid="reno-po-category-refusal">
            <div>Not saved. {categoryRefusal}</div>
            <div style={{ fontWeight: 500 }}>Remove that line or pick a product of this Production Order's category, then Save again.</div>
          </div>
        )}

        {showDrift && driftCount > 0 && (
          <div className={styles.bannerWarn} style={{ margin: 'var(--space-2) var(--space-3)' }}>
            <span>
              ⚠ <strong>{driftCount}</strong> line{driftCount === 1 ? "'s" : 's'} source SO changed after this
              Production Order was raised. Check the red notes below, copy the new details across, then <strong>re-send to the
              supplier</strong> — otherwise the factory keeps building to the old spec.
            </span>
          </div>
        )}

        {isEditing ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-3)', padding: 'var(--space-3)' }}>
            {editLines.map((l, idx) => {
              const drift = showDrift
                ? (visibleItems.find((it) => it.id === l.itemId)?.so_drift ?? null)
                : null;
              return (
                <div key={l.rid} style={{ display: 'grid', gap: 4 }}>
                  {drift && (
                    <div style={{
                      fontSize: 'var(--fs-11)', fontWeight: 700,
                      color: 'var(--c-danger, #b8331f)',
                      background: 'rgba(184, 51, 31, 0.06)',
                      border: '1px solid rgba(184, 51, 31, 0.3)',
                      borderRadius: 'var(--radius-sm)',
                      padding: '6px 10px',
                      display: 'grid', gap: 2,
                    }}>
                      {drift.itemChanged && (
                        <div>⚠ SO now orders {drift.itemSo} (this Production Order still has {drift.itemPo}) — cancel &amp; re-raise is safer than editing.</div>
                      )}
                      {!drift.itemChanged && drift.specSo !== drift.specPo && (
                        <div>⚠ SO spec now: {drift.specSo || '—'} (this Production Order still: {drift.specPo || '—'})</div>
                      )}
                      {drift.warehouseChanged && (
                        <div>⚠ SO warehouse moved — change this line's warehouse to the SO's, then Save.</div>
                      )}
                    </div>
                  )}
                  {categoryClashes.get(l.rid) && (
                    <div role="alert" style={{ ...RENO_CATEGORY_NOTE, margin: 0 }}>{categoryClashes.get(l.rid)}</div>
                  )}
                  <PoLineCard
                    index={idx}
                    line={l}
                    showRemarks
                    currency={po.currency}
                    supplierId={poSupplierId}
                    bindings={bindings}
                    allSkus={allSkus}
                    warehouses={warehousesForLines}
                    maint={maint}
                    fabrics={fabrics}
                    specialsPools={specialsPools}
                    onChange={(patch) => patchLine(l.rid, patch)}
                    onPickBinding={(b) => pickBinding(l.rid, b)}
                    onSetVariant={(k, v) => setVariant(l.rid, k, v)}
                    onPendingItemPick={() => {}}
                    onRemove={() => removeLine(l.rid)}
                    disabled={isLocked}
                    soLinkOptions={soLinkOptionsFor(l)}
                    photos={
                      l.itemId ? (
                        <div style={{ display: 'grid', gap: 4 }}>
                          <span className={styles.fieldLabel}>Photos</span>
                          <SoLinePhotoStrip
                            source="pro"
                            docId={po.id}
                            itemId={l.itemId}
                            photoKeys={
                              visibleItems.find((it) => it.id === l.itemId)?.photo_urls ?? []
                            }
                            edit={
                              mayEditPoPhotos && !isLocked && po.status !== 'CANCELLED'
                                ? {
                                    onUpload: (file) => uploadLinePhoto(l.itemId!, file),
                                    onDelete: (key) => deleteLinePhoto(l.itemId!, key),
                                    canDeleteKey: isProductionOwnedPhotoKey,
                                  }
                                : null
                            }
                          />
                        </div>
                      ) : (
                        <div style={{ display: 'grid', gap: 4 }}>
                          <span className={styles.fieldLabel}>Photos</span>
                          <span style={{ fontSize: 'var(--fs-11)', color: 'var(--fg-muted)' }}>
                            Save this line first, then attach photos to it.
                          </span>
                        </div>
                      )
                    }
                  />
                </div>
              );
            })}
            {editLines.length === 0 && (
              <p className={styles.emptyRow} style={{ padding: 'var(--space-3)' }}>
                No items yet — click "Add item" above, or "From Sales Order" to convert.
              </p>
            )}
          </div>
        ) : visibleItems.length === 0 ? (
          <p className={styles.emptyRow}>
            No items yet — click "Edit" then "Add item" (or "From Sales Order") to add lines.
          </p>
        ) : (
          <table className={styles.table}>
            <thead>
              <tr>
                <th>Item</th>
                <th>Supplier Code</th>
                <th>Group</th>
                <th className={styles.tableRight}>Qty</th>
                <th>Transfer To (GRN)</th>
                <th className={styles.tableRight}>Unit</th>
                <th className={styles.tableRight}>Disc</th>
                <th className={styles.tableRight}>Total</th>
                <th className={styles.tableRight}>Delivery</th>
              </tr>
            </thead>
            <tbody>
              {visibleItems.map((it) => (
                <tr key={it.id}>
                  <td>
                    <div className={styles.codeCell}>{it.item_code}</div>
                    {(() => {
                      const summary = buildVariantSummary(it.item_group, it.variants as Record<string, unknown> | null)
                        || it.description
                        || it.material_name;
                      return summary ? <div className={styles.muted} style={{ fontSize: 'var(--fs-11)' }}>{summary}</div> : null;
                    })()}
                    {showDrift && it.so_drift && (
                      <div style={{ marginTop: 3, fontSize: 'var(--fs-11)', fontWeight: 700, color: 'var(--c-danger, #b8331f)', display: 'grid', gap: 2 }}>
                        {it.so_drift.itemChanged && (
                          <div>⚠ SO now orders {it.so_drift.itemSo} (this Production Order still has {it.so_drift.itemPo}) — cancel &amp; re-raise is safer than editing.</div>
                        )}
                        {!it.so_drift.itemChanged && it.so_drift.specSo !== it.so_drift.specPo && (
                          <div>⚠ SO spec now: {it.so_drift.specSo || '—'} (this Production Order still: {it.so_drift.specPo || '—'})</div>
                        )}
                        {it.so_drift.warehouseChanged && (
                          <div>⚠ SO warehouse moved — this Production Order still points at the old one. Edit → change this line's warehouse to the SO's → Save (blocked once received).</div>
                        )}
                      </div>
                    )}
                  </td>
                  <td style={{ fontFamily: 'var(--font-mono)' }}>{it.supplier_sku?.trim() || '—'}</td>
                  <td className={styles.muted}>{it.item_group ?? it.material_kind}</td>
                  <td className={styles.tableRight}>{it.qty}</td>
                  <td>{renderReceived(it)}</td>
                  <td className={styles.tableRight}>{fmtRm(it.unit_price_sen, po.currency)}</td>
                  <td className={styles.tableRight}>{(it.discount_sen ?? 0) > 0 ? fmtRm(it.discount_sen, po.currency) : '—'}</td>
                  <td className={styles.priceCell}>{fmtRm(it.line_total_sen, po.currency)}</td>
                  <td className={styles.tableRight}>{fmtDate(it.delivery_date)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <section className={styles.card}>
        <header className={styles.cardHeader}>
          <h2 className={styles.cardTitle}>Totals</h2>
        </header>
        <div className={styles.cardBody}>
          <div className={styles.totalsGrid}>
            <div className={styles.totalRow}>
              <span className={styles.totalLabel}>Subtotal</span>
              <span className={styles.totalValue}>{fmtRm(itemsSubtotal, po.currency)}</span>
            </div>
            <div className={styles.totalRow}>
              <span className={styles.totalLabel}>Tax</span>
              <span className={styles.totalValue}>{fmtRm(po.tax_sen, po.currency)}</span>
            </div>
            <div className={`${styles.totalRow} ${styles.grandTotalRow}`}>
              <span className={styles.totalLabel}>Total</span>
              <span className={`${styles.totalValue} ${styles.grandTotal}`}>{fmtRm(grandTotal, po.currency)}</span>
            </div>
          </div>
        </div>
      </section>
      </>
      )}
    </div>
  );
};

const SupplierCard = ({
  po, draft, onField, onApplySupplierDateToAll, locked, identityLocked = false, isEditing = true,
}: {
  po: any;
  draft: HeaderDraft;
  onField: (k: keyof HeaderDraft, v: string) => void;
  onApplySupplierDateToAll: (k: SupplierDateKey) => number;
  locked: boolean;
  /** A live GRN exists: the INHERITED fields (supplier / currency / purchase
   *  location) freeze because a GRN was received against them, but the Production Order's own
   *  dates + notes stay editable (owner 2026-08-20, §8 GAP-1). */
  identityLocked?: boolean;
  isEditing?: boolean;
}) => {
  const inheritedLocked = locked || identityLocked;
  const [appliedFlash, setAppliedFlash] = useState<{ key: SupplierDateKey; count: number } | null>(null);
  useEffect(() => {
    if (!appliedFlash) return;
    const t = setTimeout(() => setAppliedFlash(null), 2600);
    return () => clearTimeout(t);
  }, [appliedFlash]);

  const suppliersQ = useSuppliers();
  const suppliers = suppliersQ.data ?? [];
  const warehousesQ = useWarehouses();
  const warehouses = warehousesQ.data ?? [];
  const supplierIdForDetail = isEditing ? (draft.supplierId || null) : (po.supplier_id ?? null);
  const supplierDetail = useSupplierDetail(supplierIdForDetail);
  const supplier: SupplierRow | null = supplierDetail.data?.supplier ?? null;

  return (
    <section className={styles.card}>
      <header className={styles.cardHeader}>
        <h2 className={styles.cardTitle}>Job · dates · notes</h2>
      </header>
      <div className={styles.cardBody}>
        {!isEditing ? (
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))',
              gap: 'var(--space-3) var(--space-4)',
              fontFamily: 'var(--font-sans)',
              fontSize: 'var(--fs-13)',
            }}
          >
            <div style={{ gridColumn: 'span 2' }}>
              <InfoCell label="Supplier"
                value={po.supplier?.name ?? po.supplier?.code ?? supplier?.name ?? supplier?.code ?? null} />
            </div>
            <InfoCell label="Currency" value={po.currency || null} />
            <div />
            <InfoCell label="Production Order Date" value={po.po_date || null} />
            <InfoCell label="Expected Delivery" value={po.expected_at || null} />
            {po.supplier_delivery_date_2 && <InfoCell label="Supplier Date 2" value={po.supplier_delivery_date_2} />}
            {po.supplier_delivery_date_3 && <InfoCell label="Supplier Date 3" value={po.supplier_delivery_date_3} />}
            {po.supplier_delivery_date_4 && <InfoCell label="Supplier Date 4" value={po.supplier_delivery_date_4} />}
            <InfoCell label="Purchase Location"
              value={(() => {
                const wh = warehouses.find((w) => w.id === po.purchase_location_id);
                return wh ? wh.code : null;
              })()} />
            <div style={{ gridColumn: 'span 2' }}>
              <InfoCell label="Deliver To"
                value={(() => {
                  const wh = warehouses.find((w) => w.id === po.purchase_location_id);
                  return wh?.location || null;
                })()} />
            </div>
            <div style={{ gridColumn: 'span 2' }}>
              <InfoCell label="Notes" value={po.notes || null} />
            </div>
          </div>
        ) : (
        <>
        {identityLocked && (
          <div className={styles.bannerWarn} style={{ marginBottom: 'var(--space-3)' }}>
            <span>
              This Production Order has a Goods Receipt, so its <strong>supplier, currency, purchase location</strong> and
              line items are locked — a GRN was received against them. Its dates and notes are still editable.
              To change a locked field, cancel the GRN first, then edit the Production Order.
            </span>
          </div>
        )}
        <div className={styles.formGrid4}>
          <label className={styles.field} style={{ gridColumn: 'span 2' }}>
            <span className={styles.fieldLabel}>Done by *</span>
            <span className={styles.selectWrap}>
              <SearchableSelect
                className={styles.fieldSelect}
                value={draft.supplierId}
                disabled={inheritedLocked}
                onChange={(v) => onField('supplierId', v)}
                placeholder="— Pick supplier —"
                options={sortByText(suppliers).map((s) => ({ value: s.id, label: `${s.code} · ${s.name}` }))}
              />
              <ChevronDown size={14} strokeWidth={1.75} className={styles.selectChevron} />
            </span>
          </label>
          <label className={styles.field}>
            <span className={styles.fieldLabel}>Currency</span>
            <span className={styles.selectWrap}>
              <SearchableSelect
                className={styles.fieldSelect}
                value={draft.currency}
                disabled={inheritedLocked}
                onChange={(v) => onField('currency', v)}
                options={[
                  { value: 'MYR', label: 'MYR' },
                  { value: 'RMB', label: 'RMB' },
                  /* CNY is the ISO code for the same currency as RMB. Both are
                     listed because the AutoCount book states CNY and the
                     migration copies the book's value rather than translating
                     it (mig 20260907T2330). A stored value missing from this
                     list renders the select BLANK and the next save silently
                     rewrites it — which is why the code has to be here, not
                     only in the DB enum. */
                  { value: 'CNY', label: 'CNY' },
                  { value: 'USD', label: 'USD' },
                  { value: 'SGD', label: 'SGD' },
                ]}
              />
              <ChevronDown size={14} strokeWidth={1.75} className={styles.selectChevron} />
            </span>
          </label>
          <div />
          <label className={styles.field}>
            <span className={styles.fieldLabel}>Production Order Date</span>
            <DateField fullWidth className={styles.fieldInput} value={draft.poDate} disabled={locked} onChange={(iso) => onField('poDate', iso)}/>
          </label>
          <label className={styles.field}>
            <span className={styles.fieldLabel}>Completion date</span>
            <DateField
              fullWidth
              className={styles.fieldInput}
              value={draft.expectedAt}
              disabled={locked}
              onChange={(iso) => onField('expectedAt', iso)}
            />
          </label>
          <label className={styles.field}>
            <span className={styles.fieldLabel}>Production Time (hours)</span>
            <input type="number" min="0" step="0.5" className={styles.fieldInput} value={draft.productionTimeHours} disabled={locked}
              onChange={(e) => onField('productionTimeHours', e.target.value)} aria-label="Production Time in hours" />
          </label>
          <label className={styles.field}>
            <span className={styles.fieldLabel}>Plan start</span>
            <DateField fullWidth className={styles.fieldInput} value={draft.planStart} disabled={locked} onChange={(iso) => onField('planStart', iso)} />
          </label>
          <label className={styles.field}>
            <span className={styles.fieldLabel}>Ship-to warehouse</span>
            <span className={styles.selectWrap}>
              <SearchableSelect
                className={styles.fieldSelect}
                value={draft.purchaseLocationId}
                disabled={inheritedLocked}
                onChange={(v) => onField('purchaseLocationId', v)}
                options={[
                  { value: '', label: '— No default —' },
                  ...sortByText(warehouses.filter((w) => w.is_active)).map((w) => ({ value: w.id, label: w.code })),
                ]}
              />
              <ChevronDown size={14} strokeWidth={1.75} className={styles.selectChevron} />
            </span>
          </label>
          <label className={styles.field} style={{ gridColumn: 'span 2' }}>
            <span className={styles.fieldLabel}>Notes</span>
            <input className={styles.fieldInput} value={draft.notes} disabled={locked}
              onChange={(e) => onField('notes', e.target.value)} />
          </label>
        </div>
        </>
        )}

      </div>
    </section>
  );
};

function InfoCell({ label, value }: { label: string; value: string | null | undefined }) {
  return (
    <div className={value ? undefined : "max-md:!hidden"}>
      <div style={{
        fontSize: "var(--fs-11)",
        textTransform: "uppercase",
        letterSpacing: "0.06em",
        color: "var(--fg-muted)",
        marginBottom: 2,
      }}>{label}</div>
      <div style={{ color: value ? "var(--fg)" : "var(--fg-muted)" }}>{value || "—"}</div>
    </div>
  );
}

const PoRevisionsTab = ({ poId, currency }: { poId: string; currency: string }) => {
  const { data, isLoading, error } = useProductionRevisions(poId);
  const [openId, setOpenId] = useState<string | null>(null);
  const revisions = (data?.revisions ?? []) as SoRevisionRow[];

  return (
    <section className={styles.card}>
      <header className={styles.cardHeader}>
        <h2 className={styles.cardTitle}>Revisions ({revisions.length})</h2>
      </header>
      <div className={styles.cardBody}>
        {isLoading ? (
          <p className={styles.muted}>Loading revisions…</p>
        ) : error ? (
          <div className={styles.bannerWarn}>
            <strong>Could not load revisions.</strong>{' '}
            {error instanceof Error ? error.message : 'Something went wrong.'}
          </div>
        ) : revisions.length === 0 ? (
          <p className={styles.muted}>
            No prior revisions — this Production Order hasn't been amended yet. Approved
            amendments keep the earlier version here.
          </p>
        ) : (
          <table className={styles.table}>
            <thead>
              <tr>
                <th className={styles.tableRight}>Rev.</th>
                <th>Date</th>
                <th>Snapshot</th>
              </tr>
            </thead>
            <tbody>
              {revisions.map((r) => {
                const isOpen = openId === r.id;
                return (
                  <tr key={r.id}>
                    <td className={styles.tableRight}><strong>{r.revision}</strong></td>
                    <td>{r.created_at ? fmtDateTime(r.created_at) : '—'}</td>
                    <td>
                      <button type="button"
                        onClick={() => setOpenId(isOpen ? null : r.id)}
                        style={{
                          background: 'none', border: 'none', padding: 0, cursor: 'pointer',
                          color: 'var(--c-burnt)', fontWeight: 600, fontSize: 'var(--fs-13)',
                          textDecoration: 'underline',
                        }}>
                        {isOpen ? 'Hide this version' : 'View this version'}
                      </button>
                      {isOpen && (
                        <PoRevisionSnapshot snapshot={r.snapshot} currency={currency} />
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </section>
  );
};

const PoRevisionSnapshot = ({ snapshot, currency }: { snapshot: unknown; currency: string }) => {
  const snap = (snapshot ?? {}) as Record<string, unknown>;
  const header = (snap.header ?? snap.purchaseOrder ?? snap) as Record<string, unknown>;
  const rawLines = (snap.lines ?? snap.items ?? []) as Array<Record<string, unknown>>;
  const lines = Array.isArray(rawLines) ? rawLines : [];
  const str = (v: unknown): string => (v == null ? '—' : String(v));
  const centi = (v: unknown): string =>
    typeof v === 'number' ? fmtRm(v, currency) : '—';

  return (
    <div style={{
      marginTop: 'var(--space-2)', padding: 'var(--space-3)',
      background: 'var(--bg-subtle, rgba(34,31,32,0.03))',
      border: '1px solid var(--line)', borderRadius: 'var(--radius-md)',
      fontSize: 'var(--fs-12)',
    }}>
      <div style={{ marginBottom: 'var(--space-2)' }}>
        <strong>Supplier:</strong> {str((header.supplier as { name?: string } | null)?.name ?? header.supplier_name ?? header.supplierName)}
        {' · '}<strong>Total:</strong> {centi(header.total_sen ?? header.totalSen)}
      </div>
      {lines.length > 0 ? (
        <table className={styles.table}>
          <thead>
            <tr>
              <th>Item</th>
              <th className={styles.tableRight}>Qty</th>
              <th className={styles.tableRight}>Unit</th>
            </tr>
          </thead>
          <tbody>
            {lines.map((l, i) => {
              const itemGroup = str(l.item_group ?? l.itemGroup ?? 'others');
              const variants = (l.variants ?? null) as Record<string, unknown> | null;
              const spec =
                buildVariantSummary(itemGroup === '—' ? 'others' : itemGroup, variants) ||
                str(l.description2 ?? l.description ?? '').replace(/^—$/, '');
              return (
                <tr key={i}>
                  <td>
                    <div>{str(l.item_code ?? l.itemCode ?? l.item_code ?? l.itemCode)}</div>
                    {spec && (
                      <div style={{ fontSize: 'var(--fs-11)', color: 'var(--fg-muted)', marginTop: 2 }}>
                        {spec}
                      </div>
                    )}
                  </td>
                  <td className={styles.tableRight}>{str(l.qty)}</td>
                  <td className={styles.tableRight}>{centi(l.unit_price_sen ?? l.unitPriceSen)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      ) : (
        <span className={styles.muted}>Snapshot has no line detail.</span>
      )}
    </div>
  );
};
