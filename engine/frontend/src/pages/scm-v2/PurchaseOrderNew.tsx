import { pickableBindings } from '../../vendor/scm/lib/pickable-bindings';
import { todayMyt } from '../../vendor/scm/lib/dates';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Save, X, ArrowRightLeft, Plus, ChevronsDownUp, ChevronsUpDown, Package } from 'lucide-react';
import { PackagePickerDialog } from '../renovation/renovationPackagePick';
import { expandPackage, type ExpandedPackage, type PackageHit } from '../../lib/renovation/renovationPackagesApi';
import { describePackageItems, groupPackageLinesByMainSupplier, packageLinesForSupplier, type PackageSupplierGroup } from './poPackageLines';
import { PoPackageSupplierDialog } from './PoPackageSupplierDialog';
import { AddLineButton } from '../../vendor/scm/components/AddLineButton';
import { ItemPickerDialog, type ItemPickerRow } from '../../vendor/scm/components/ItemPickerDialog';
import { Button } from '@2990s/design-system';
import {
  useCreateBinding,
  useCreatePurchaseOrder,
  useCreateSupplier,
  usePurchaseOrderDetail,
  useSuppliers,
  useSupplierDetail,
  useSuppliersForMaterial,
  useSupplierIdsForMaterials,
  useFetchSupplierDetail,
  type BindingRow,
  type SupplierDetail,
  type NewPoItem,
  type MaterialKind,
  type OutstandingSoItem,
} from '../../vendor/scm/lib/suppliers-queries';
import { outcomeOfError, useContentBoundIdempotencyKey } from '../../lib/idempotency';
import { serviceConfirm } from '../../vendor/scm/lib/dialog-service';
import { readScmHandoff, removeScmHandoff, writeScmHandoff } from '../../lib/scmHandoffStorage';
import { matchBinding, matchProduct, matchSupplier, rememberLocation, rememberedLocation } from './receiptPoAutofill';
import { authedFetch } from '../../vendor/scm/lib/authed-fetch';
import { bindMaterialsTo, formPickOfProduction, mainSupplierHolding, type ProductionPick } from './renovation-po-from-production';
import { rematchLinesToCreditor } from './po-creditor-rematch';
import { CreditorRematchSummary } from './CreditorRematchSummary';
import { creditorIdsForLines } from './po-creditor-options';
import { useMfgProducts, useMaintenanceConfig, useSpecialAddons, mfgCategoryLabel } from '../../vendor/scm/lib/mfg-products-queries';
import { activeOptions, maintPickerValues, fmtMoneySen } from '@2990s/shared';
import { useFabricTrackings, fabricOptionLabel, type FabricTrackingRow } from '../../vendor/scm/lib/fabric-queries';
import { poMissingOptionLabels } from '../../conts/flowRules';
import { lineProjectOf, projectFromLines, projectsOfReceipt, type LineProject } from '../../conts/poProject';
import { PoLineProjectField } from '../../conts/PoLineProjectField';
import { useWarehouses } from '../../vendor/scm/lib/inventory-queries';
import { sortByText, sortByNumeric, byText } from '../../vendor/scm/lib/sort-options';
import {
  computeMfgPoUnitCost,
  type MfgFabricTier,
  type PoPriceMatrix,
} from '@2990s/shared/mfg-pricing';
import { MoneyInput } from '../../vendor/scm/components/MoneyInput';
import { NumberInput } from '../../vendor/scm/components/NumberInput';
import { DiscountInput } from '../../vendor/scm/components/DiscountInput';
import { SpecialOrders } from '../../vendor/scm/components/SpecialOrders';
import { PO_LINE_CONTROL, PO_LINE_IDENTITY_GRID, PO_LINE_PRICING_GRID, PoLineCardBody, PoLineCardFrame, PoLineCategoryBadge, PoLineField, PoLineFieldLabel, PoLineHeader, PoLineRemoveButton } from '../../vendor/scm/components/PoLineCardShell';
import { PoLineTotalField } from '../../conts/PoLineTotalField';
import { withTotal } from '../../conts/poLineTotal';
import { specialOrderSurface } from '../../vendor/scm/lib/special-order-surface';
import { ActionResultDialog } from '../../vendor/scm/components/ActionResultDialog';
import { useNotify } from '../../vendor/scm/components/NotifyDialog';
import { notifyAcNotSent } from '../../vendor/scm/lib/ac-not-sent';
import styles from './SalesOrderDetail.module.css';
import { PageHeader } from '../../components/Layout';
import { computeTotalHeight, isTotalHeightCategory, isTotalHeightPart } from '../../vendor/shared/total-height';
import { DateField } from "../../vendor/scm/components/DateField";
import { PurchaseOrderHeaderCard, type PoHeaderDateKey } from './PurchaseOrderHeaderCard';
import { PurchaseOrderReceiptPanel } from './PurchaseOrderReceiptPanel';
import layout from './PurchaseOrderLayout.module.css';
import { extraFabricCodesOf, purchaseLineVariantCategory, showsVariantEditor } from '../../vendor/scm/lib/variant-editor-groups';
import { CurtainExtraFabrics } from '../../vendor/scm/components/CurtainExtraFabrics';

const ICON    = { size: 16, strokeWidth: 1.75 } as const;
const SM_ICON = { size: 14, strokeWidth: 1.75 } as const;

const fmtRm = (centi: number | null | undefined, currency = 'MYR'): string => {
  const v = centi ?? 0;
  return fmtMoneySen(v, currency);
};

type DraftLine = {
  rid: string;
  bindingId?: string;
  materialKind: MaterialKind;
  itemCode: string;
  materialName: string;
  notes?: string;
  supplierSku?: string;
  qty: number;
  unitPriceSen: number;
  discountSen?: number;
  /** Conts — the total typed in the line's Total box, which a new qty keeps, and the sen of the discount that even it
      out (conts/poLineTotal.ts). Not saved: the PO keeps qty, price and discount. */
  totalSen?: number | null;
  roundingSen?: number;
  deliveryDate?: string;
  supplierDeliveryDate2?: string;
  supplierDeliveryDate3?: string;
  supplierDeliveryDate4?: string;
  warehouseId?: string;
  category?: string;
  variants: Record<string, unknown>;
  /** Phase 3 (2026-05-29) — true once the operator types into Unit Price.
      A manual override always wins: auto-pricing from the supplier price
      table + maintenance surcharges stops touching this line's cost. */
  priceTouched?: boolean;
  soItemId?: string | null;
  soVariants?: Record<string, unknown>;
  soSourceLabel?: string;
  project?: LineProject | null;
  projectId?: number | null;
  productionMaterialId?: string | null;
  mainSupplierCode?: string | null;
};

type FormPick = Pick<OutstandingSoItem, 'itemCode' | 'description' | 'remainingQty' | 'qty' | 'variants' | 'lineDeliveryDate' | 'deliveryDate' | 'salesLocation' | 'mainSupplierCode' | 'remark'> & Partial<Pick<OutstandingSoItem, 'soDocNo' | 'projectId' | 'projectName' | 'projectCode'>> & {
  itemGroup: string | null;
  soItemId: string | null;
  _pickQty?: number;
  productionMaterialId?: string;
};

const newLine = (): DraftLine => ({
  rid: `l${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
  materialKind: 'mfg_product',
  itemCode: '',
  materialName: '',
  notes: '',
  qty: 1,
  unitPriceSen: 0,
  variants: {},
});

type ItemPickerTarget = { mode: 'add' } | { mode: 'replace'; rid: string };
type PackageLineOf = ExpandedPackage['sections'][number]['lines'][number];

export const PurchaseOrderNew = () => {
  const navigate = useNavigate();
  const create   = useCreatePurchaseOrder();
  /* Bound to the form's CONTENT as well (lib/idempotency.ts, createContentBoundKey): the same form re-pressed replays,
     a form corrected after a refusal is a new request (owner, 19 Nov 2026: a refused save followed by an edit answered
     "an earlier submission with different details already finished"). */
  const poKeys   = useContentBoundIdempotencyKey();
  const bindSupplier = useCreateBinding();
  const fetchSupplierDetail = useFetchSupplierDetail();
  const notify   = useNotify();

  const [supplierId, setSupplierId]   = useState<string>('');
  const [poDate, setPoDate]           = useState<string>(() => todayMyt());
  const [expectedAt, setExpectedAt]   = useState<string>('');
  const [expectedAsap, setExpectedAsap] = useState(false);
  const [supplierDeliveryDate2, setSupplierDeliveryDate2] = useState<string>('');
  const [supplierDeliveryDate3, setSupplierDeliveryDate3] = useState<string>('');
  const [supplierDeliveryDate4, setSupplierDeliveryDate4] = useState<string>('');
  const [purchaseLocationId, setPurchaseLocationId] = useState<string>('');
  const [notes, setNotes]             = useState<string>('');
  const [projectId, setProjectId]     = useState<number | null>(null);

  const [lines, setLines] = useState<DraftLine[]>([]);
  const linesProject = projectFromLines(lines);
  const [collapsedRids, setCollapsedRids] = useState<ReadonlySet<string>>(() => new Set());

  const [dialog, setDialog] = useState<{ title: string; body: string } | null>(null);


  const suppliers       = useSuppliers({ status: 'ACTIVE' });
  const supplierDetail  = useSupplierDetail(supplierId || null);
  const warehouses      = useWarehouses();
  const supplier        = supplierDetail.data?.supplier ?? null;
  const bindings        = useMemo(() => supplierDetail.data?.bindings ?? [], [supplierDetail.data?.bindings]);
  const currency        = supplier?.currency ?? 'MYR';
  const transferredItemCodes = useMemo(
    () => [...new Set(lines.filter((line) => line.soItemId && line.itemCode).map((line) => line.itemCode))].sort(),
    [lines],
  );
  const supplierIdsPerTransferredItem = useSupplierIdsForMaterials('mfg_product', transferredItemCodes);
  const allowedCreditorIds = useMemo(
    () => creditorIdsForLines(supplierIdsPerTransferredItem, supplierId),
    [supplierIdsPerTransferredItem, supplierId],
  );
  const creditorOptions = useMemo(
    () => sortByText(suppliers.data ?? [])
      .filter((s) => !allowedCreditorIds || allowedCreditorIds.has(s.id))
      .map((s) => ({ value: s.id, label: `${s.code} · ${s.name}` })),
    [suppliers.data, allowedCreditorIds],
  );
  const warehouseOptions = useMemo(
    () => sortByText(warehouses.data ?? []).map((w) => ({ value: w.id, label: w.code })),
    [warehouses.data],
  );
  const headerDateSetters: Record<PoHeaderDateKey, (iso: string) => void> = {
    poDate: setPoDate,
    expectedAt: setExpectedAt,
    supplierDate2: setSupplierDeliveryDate2,
    supplierDate3: setSupplierDeliveryDate3,
    supplierDate4: setSupplierDeliveryDate4,
  };

  const allSkus = useMfgProducts();
  const pickable = useMemo(() => pickableBindings(bindings, allSkus.data ?? []), [bindings, allSkus.data]);
  /* PR #126 — Pull maintenance config + fabrics list so per-category variant
     editors can render the same dropdowns SO uses (single source of truth).
     PR #208 — when a supplier is picked, surcharges resolve from the supplier
     scope first (commander's per-supplier price book) and fall back to the
     master / selling-price config when no supplier row exists. The query is
     gated so a no-supplier PO doesn't fire a doomed lookup. */
  const supplierMaintQ = useMaintenanceConfig(
    supplierId ? `supplier:${supplierId}` : '',
    { enabled: Boolean(supplierId) },
  );
  const masterMaintQ = useMaintenanceConfig('master', {
    enabled: !supplierId || !supplierMaintQ.data?.data,
  });
  const maint =
    supplierMaintQ.data?.data ?? masterMaintQ.data?.data ?? null;
  const fabrics = useFabricTrackings().data ?? [];
  const curtainFabricOptions = (selectedCode: string): FabricTrackingRow[] =>
    fabrics.filter((fabric) => fabric.is_active !== false || fabric.fabric_code === selectedCode)
      .sort((a, b) => byText(fabricOptionLabel(a), fabricOptionLabel(b)));

  const specialAddonsQ = useSpecialAddons();
  const specialsPools = useMemo(() => {
    const rows = (specialAddonsQ.data ?? [])
      .filter((r) => r.active)
      .slice()
      .sort((a, b) => a.sortOrder - b.sortOrder || (a.code ?? '').localeCompare(b.code ?? ''));
    const pick = (cat: string) => rows.filter((r) => r.categories.includes(cat));
    return { bedframe: pick('BEDFRAME'), sofa: pick('SOFA') };
  }, [specialAddonsQ.data]);

  const categoryForCode = (code: string): string | undefined => {
    const sku = (allSkus.data ?? []).find((p) => p.code === code);
    return sku?.category.toLowerCase();
  };
  const [pendingItemPick, setPendingItemPick] = useState<{ rid: string; code: string } | null>(null);
  const itemSuppliersQuery = useSuppliersForMaterial(
    pendingItemPick ? 'mfg_product' : null,
    pendingItemPick?.code ?? null,
  );
  useEffect(() => {
    if (!pendingItemPick) return;
    if (supplierId) { setPendingItemPick(null); return; }
    if (itemSuppliersQuery.isLoading) return;
    const matches = itemSuppliersQuery.data?.bindings ?? [];
    const mains = matches.filter((m) => m.is_main_supplier);
    const b = matches.length === 1 ? matches[0] : mains.length === 1 ? mains[0] : undefined;
    if (b) {
      setSupplierId(b.supplier.id);
      setLines((prev) => prev.map((l) => (l.rid === pendingItemPick.rid ? {
        ...l,
        bindingId:      b.id,
        materialKind:   b.material_kind,
        itemCode:   b.item_code,
        materialName:   b.material_name,
        supplierSku:    b.supplier_sku,
        unitPriceSen: b.unit_price_sen,
        category:       categoryForCode(b.item_code) ?? l.category,
      } : l)));
      setPendingItemPick(null);
    }
    // N > 1 — leave pendingItemPick set so the hint banner renders.
    // 0      — keep pendingItemPick so the "no bindings, free entry" hint renders.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- categoryForCode is a stable code→category lookup, not a reactive trigger
  }, [pendingItemPick, supplierId, itemSuppliersQuery.isLoading, itemSuppliersQuery.data]);

  useEffect(() => {
    if (!supplierId || bindings.length === 0) return;
    setLines((prev) => prev.map((l) => {
      if (l.bindingId || !l.itemCode) return l;
      const b = bindings.find((x) => x.item_code === l.itemCode);
      if (!b) return l;
      return {
        ...l,
        bindingId:      b.id,
        materialKind:   b.material_kind,
        materialName:   b.material_name,
        supplierSku:    b.supplier_sku,
        unitPriceSen: l.unitPriceSen || b.unit_price_sen,
        category:       l.category ?? categoryForCode(b.item_code),
      };
    }));
    setPendingItemPick(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- categoryForCode is a stable code→category lookup, not a reactive trigger
  }, [supplierId, bindings]);

  useEffect(() => {
    if (!purchaseLocationId) return;
    setLines((prev) => prev.map((l) => ({ ...l, warehouseId: purchaseLocationId })));
  }, [purchaseLocationId]);
  useEffect(() => {
    if (!expectedAt) return;
    setLines((prev) => prev.map((l) => ({ ...l, deliveryDate: expectedAt })));
  }, [expectedAt]);

  const applyFromSo = (picks: FormPick[]) => {
    if (picks.length === 0) return;

    const formSupplierCode = (() => {
      if (supplierId) {
        return (suppliers.data ?? []).find((s) => s.id === supplierId)?.code ?? null;
      }
      const existing = lines.find((l) => l.itemCode.trim());
      if (!existing) return null;
      const b = existing.bindingId
        ? bindings.find((x) => x.id === existing.bindingId)
        : bindings.find((x) => x.item_code === existing.itemCode);
      return b ? (suppliers.data ?? []).find((s) => s.id === b.supplier_id)?.code ?? null : null;
    })();

    const picksSupplierCode = picks.find((p) => p.mainSupplierCode)?.mainSupplierCode ?? null;

    if (formSupplierCode && picksSupplierCode && picksSupplierCode !== formSupplierCode) {
      setDialog({
        title: 'One supplier per PO',
        body: `These Sales Order lines belong to supplier ${picksSupplierCode}, but this PO is already bound to ${formSupplierCode}. Clear this PO first, or start a new PO to convert them.`,
      });
      return;
    }

    const keep = formSupplierCode
      ? picks.filter((p) => !p.mainSupplierCode || p.mainSupplierCode === formSupplierCode)
      : picks;
    const dropped = picks.length - keep.length;

    if (!formSupplierCode && picksSupplierCode) {
      const sup = (suppliers.data ?? []).find((s) => s.code === picksSupplierCode);
      if (sup) setSupplierId(sup.id);
    }

    if (keep.length === 0) {
      setDialog({
        title: 'One supplier per PO',
        body: `No lines match supplier ${formSupplierCode}. Lines from other suppliers were skipped — clear this PO or start a new one.`,
      });
      return;
    }

    const mapped: DraftLine[] = keep.map((p) => ({
      rid: `l${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      materialKind: 'mfg_product',
      itemCode: p.itemCode,
      materialName: p.description ?? p.itemCode,
      qty: p._pickQty ?? (p.remainingQty > 0 ? p.remainingQty : p.qty),
      unitPriceSen: 0,
      variants: (p.variants ?? {}) as Record<string, unknown>,
      category: p.itemGroup || categoryForCode(p.itemCode),
      deliveryDate: p.lineDeliveryDate ?? p.deliveryDate ?? undefined,
      notes: p.remark ?? '',
      soItemId: p.soItemId,
      soVariants: p.soItemId ? ((p.variants ?? {}) as Record<string, unknown>) : undefined,
      soSourceLabel: p.soItemId ? [p.soDocNo, p.projectName?.trim() || p.projectCode?.trim()].filter(Boolean).join(' · ') : undefined,
      project: lineProjectOf(p),
      productionMaterialId: p.productionMaterialId ?? null,
      mainSupplierCode: p.productionMaterialId ? p.mainSupplierCode ?? null : null,
    }));
    setLines((prev) => (prev.some((l) => l.itemCode.trim()) ? [...prev, ...mapped] : mapped));

    const firstDelivery = keep.map((p) => p.lineDeliveryDate ?? p.deliveryDate).find(Boolean) ?? null;
    if (firstDelivery) setExpectedAt((cur) => cur || firstDelivery);
    const firstLoc = keep.map((p) => p.salesLocation).find(Boolean) ?? null;
    if (firstLoc) {
      const wh = (warehouses.data ?? []).find((w) => w.code === firstLoc || w.name === firstLoc);
      if (wh) setPurchaseLocationId((cur) => cur || wh.id);
    }

    if (dropped > 0) {
      setDialog({
        title: 'Some lines skipped',
        body: `Added ${keep.length} line(s) for supplier ${formSupplierCode}. The other ${dropped} line(s) belong to different suppliers and were skipped — one supplier per PO.`,
      });
    }
  };

  const appliedFromSoRef = useRef(false);
  useEffect(() => {
    if (appliedFromSoRef.current || suppliers.isLoading) return;
    const pickedRows = readScmHandoff<Array<OutstandingSoItem & { _pickQty?: number }>>('poFromSoPicks');
    const draft = readScmHandoff<{
      supplierId?: string; poDate?: string; expectedAt?: string; expectedAsap?: boolean;
      purchaseLocationId?: string; projectId?: number | null; notes?: string; lines?: DraftLine[];
    }>('poNewDraft');
    removeScmHandoff('poNewDraft');

    appliedFromSoRef.current = true;
    try {
      if (draft) {
        if (draft.supplierId)         setSupplierId(draft.supplierId);
        if (draft.poDate)             setPoDate(draft.poDate);
        if (draft.expectedAt)         setExpectedAt(draft.expectedAt);
        if (draft.expectedAsap)       setExpectedAsap(true);
        if (draft.purchaseLocationId) setPurchaseLocationId(draft.purchaseLocationId);
        if (draft.projectId != null)  setProjectId(draft.projectId);
        if (draft.notes)              setNotes(draft.notes);
        if (Array.isArray(draft.lines) && draft.lines.length) setLines(draft.lines);
      }
      if (pickedRows) {
        removeScmHandoff('poFromSoPicks');
        if (Array.isArray(pickedRows) && pickedRows.length) applyFromSo(pickedRows);
      }
      const productionRows = readScmHandoff<ProductionPick[]>('poFromProductionPicks');
      if (productionRows) {
        removeScmHandoff('poFromProductionPicks');
        if (Array.isArray(productionRows) && productionRows.length) applyFromSo(productionRows.map(formPickOfProduction));
      }
    } catch { /* malformed — ignore */ }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [suppliers.isLoading]);

  /* Copy as new (HC-0149): ?copyFrom=<poId> seeds supplier, purchase location,
     notes and lines from an existing PO. Dates, the SO link (soItemId would
     re-pick the SO quota), received qty and the number stay with the source.
     The copied price is kept as the operator's own (priceTouched), the same
     rule the SO copy applies, so auto-pricing does not silently re-cost it. */
  const [searchParams] = useSearchParams();
  const copyFrom = searchParams.get('copyFrom');
  const fromReceipt = searchParams.get('fromReceipt');
  const receiptApplied = useRef(false);
  const receiptFloatId = useRef<string | null>(null);
  const [receiptVendor, setReceiptVendor] = useState<string | null>(null);
  const [creditorChecked, setCreditorChecked] = useState(false);
  const [newShop, setNewShop] = useState<{ name: string; receiptNo: string } | null>(null);
  const [receiptProjects, setReceiptProjects] = useState<ReturnType<typeof projectsOfReceipt> | null>(null);
  const receiptNoRef = useRef('');
  const createSupplier = useCreateSupplier();
  const addShopAsCreditor = () => {
    if (!newShop) return;
    createSupplier.mutate({ name: newShop.name, notes: `Added from petty cash receipt ${newShop.receiptNo}.` }, {
      onSuccess: (res) => { setSupplierId(res.supplier.id); setNewShop(null); },
    });
  };
  useEffect(() => {
    if (!fromReceipt || receiptApplied.current) return;
    receiptApplied.current = true;
    const r = readScmHandoff<{ receiptId: string; receiptNo: string; keeperName: string; vendorName: string | null; supplierId: string | null; floatId?: string | null; spendDate?: string; lines: Array<{ description: string; amountSen: number; projectId?: number | null }> }>('poFromReceipt');
    if (!r || r.receiptId !== fromReceipt) return;
    const named = projectsOfReceipt(r.lines);
    setReceiptProjects(named);
    if (named.po != null) setProjectId(named.po);
    receiptFloatId.current = r.floatId ?? null;
    receiptNoRef.current = r.receiptNo;
    if (r.supplierId) setSupplierId(r.supplierId);
    if (!r.supplierId && r.vendorName) setReceiptVendor(r.vendorName); else setCreditorChecked(true);
    if (r.spendDate) { setPoDate(r.spendDate); setExpectedAt(r.spendDate); }
    const loc = rememberedLocation(r.floatId);
    if (loc) setPurchaseLocationId(loc);
    setNotes(`Paid by petty cash: ${r.receiptNo}${r.keeperName ? ` (${r.keeperName})` : ''}${r.vendorName ? `, ${r.vendorName}` : ''}. Not to be paid again.`);
    if (r.lines.length > 0) {
      setLines(r.lines.map((l) => ({ ...newLine(), materialName: l.description, notes: l.description, qty: 1, unitPriceSen: l.amountSen, priceTouched: true, projectId: named.perLine ? l.projectId ?? null : null })));
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps -- once, on arrival from the float page
  }, [fromReceipt]);
  useEffect(() => {
    if (!receiptVendor || !suppliers.data) return;
    const s = matchSupplier(receiptVendor, suppliers.data);
    if (s) setSupplierId((cur) => cur || s.id);
    else setNewShop({ name: receiptVendor.trim().toUpperCase(), receiptNo: receiptNoRef.current });
    setReceiptVendor(null);
    setCreditorChecked(true);
  }, [receiptVendor, suppliers.data]);
  const creditorSettled = creditorChecked && (!supplierId || !supplierDetail.isLoading);
  useEffect(() => {
    if (!fromReceipt || !creditorSettled || !allSkus.data) return;
    const skus = allSkus.data;
    setLines((prev) => prev.map((l) => {
      if (l.itemCode || !l.notes) return l;
      const b = matchBinding(l.notes, pickable);
      if (b) return { ...l, bindingId: b.id, materialKind: b.material_kind, itemCode: b.item_code, materialName: b.material_name, supplierSku: b.supplier_sku, category: categoryForCode(b.item_code) ?? l.category };
      const p = matchProduct(l.notes, skus);
      if (p) return { ...l, materialKind: 'mfg_product', itemCode: p.code, materialName: p.name, category: p.category.toLowerCase() };
      return l;
    }));
  // eslint-disable-next-line react-hooks/exhaustive-deps -- categoryForCode is a stable code→category lookup, not a reactive trigger
  }, [fromReceipt, creditorSettled, pickable, allSkus.data]);
  const copySource = usePurchaseOrderDetail(copyFrom);
  const copyApplied = useRef(false);
  useEffect(() => {
    if (!copyFrom || copyApplied.current || !copySource.data) return;
    copyApplied.current = true;
    const h = copySource.data.purchaseOrder;
    setSupplierId(h.supplier_id);
    if (h.purchase_location_id) setPurchaseLocationId(h.purchase_location_id);
    if (h.notes) setNotes(h.notes);
    const items = copySource.data.items;
    if (items.length > 0) {
      setLines(items.map((it) => ({
        ...newLine(),
        bindingId:    it.binding_id ?? undefined,
        materialKind: it.material_kind,
        itemCode:     it.item_code,
        materialName: it.material_name,
        notes:        it.notes ?? '',
        supplierSku:  it.supplier_sku ?? undefined,
        qty:          it.qty,
        unitPriceSen: it.unit_price_sen,
        discountSen:  it.discount_sen ?? 0,
        warehouseId:  it.warehouse_id ?? h.purchase_location_id ?? undefined,
        category:     it.item_group ?? categoryForCode(it.item_code),
        variants:     it.variants ?? {},
        priceTouched: true,
      })));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- categoryForCode is a stable code→category lookup, not a reactive trigger
  }, [copyFrom, copySource.data]);

  const goToFromSo = () => {
    if (!writeScmHandoff('poNewDraft', {
      supplierId, poDate, expectedAt, expectedAsap, purchaseLocationId, projectId, notes, lines,
    })) {
      notify({ title: 'Unable to continue', body: 'This browser could not safely store the current Purchase Order draft. Nothing was discarded; free some browser storage and try again.', tone: 'error' });
      return;
    }
    navigate('/scm/purchase-orders/from-so');
  };

  const fabricTierForLine = (line: DraftLine): MfgFabricTier | null => {
    const code = String(line.variants.fabricCode ?? '');
    if (!code) return null;
    const f = fabrics.find((x) => x.fabric_code === code);
    if (!f) return null;
    const cat = line.category?.toLowerCase();
    if (cat === 'sofa')     return f.sofa_price_tier ?? f.price_tier ?? null;
    if (cat === 'bedframe') return f.bedframe_price_tier ?? f.price_tier ?? null;
    return null;
  };

  const recomputeLineCost = (line: DraftLine): number => {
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

  const setLine  = (rid: string, patch: Partial<DraftLine>) =>
    setLines((prev) => prev.map((l) => (l.rid === rid ? { ...l, ...patch } : l)));
  const priceLine = (rid: string, patch: Partial<DraftLine>) =>
    setLines((prev) => prev.map((l) => (l.rid === rid ? { ...l, ...withTotal(l, patch) } : l)));
  const addLine  = () => setLines((prev) => [...prev, { ...newLine(), warehouseId: purchaseLocationId || undefined, deliveryDate: expectedAt || undefined }]);
  const dropLine = (rid: string) => setLines((prev) =>
    prev.filter((l) => l.rid !== rid),
  );

  // Lines carry the old creditor's supplier SKU and price: a different creditor keeps only the SKUs it also sells.
  const changeCreditor = async (nextSupplierId: string) => {
    if (nextSupplierId === supplierId) return;
    const filled = lines.filter((l) => l.itemCode.trim());
    if (nextSupplierId && filled.length > 0 && filled.every((l) => l.productionMaterialId)) {
      const nextCode = (suppliers.data ?? []).find((s) => s.id === nextSupplierId)?.code ?? null;
      const followed = mainSupplierHolding(filled, nextCode);
      if (followed) {
        setDialog({
          title: 'Main supplier stays',
          body: 'These raw materials follow their main supplier ' + followed + '. Only materials with no main supplier can be bought from another creditor; change the main supplier on the item first.',
        });
        return;
      }
      const name = (suppliers.data ?? []).find((s) => s.id === nextSupplierId)?.name ?? 'this creditor';
      const proceed = await serviceConfirm({
        title: 'Change creditor?',
        body: `The ${filled.length} raw material line${filled.length === 1 ? '' : 's'} move to ${name}. Each material is bound to ${name} and its price starts over from that supplier.`,
        confirmLabel: 'Change creditor',
      });
      if (!proceed) return;
      try {
        await bindMaterialsTo(nextSupplierId, filled, (b) => bindSupplier.mutateAsync(b));
      } catch (e) {
        void notify({ title: 'Could not bind the materials', body: e instanceof Error ? e.message : 'Something went wrong.', tone: 'error' });
        return;
      }
      setLines((prev) => prev.map((l) => (l.productionMaterialId ? { ...l, bindingId: undefined, supplierSku: undefined, unitPriceSen: 0, priceTouched: false } : l)));
      setPendingItemPick(null);
      setSupplierId(nextSupplierId);
      return;
    }
    if (nextSupplierId && filled.length > 0) {
      let next: SupplierDetail;
      try {
        next = await fetchSupplierDetail(nextSupplierId);
      } catch (e) {
        void notify({ title: 'Could not load the creditor’s items', body: e instanceof Error ? e.message : 'Something went wrong.', tone: 'error' });
        return;
      }
      const { supplier: nextSupplier, bindings: nextBindings } = next;
      const { kept, removed } = rematchLinesToCreditor(
        lines, nextBindings, pickableBindings(nextBindings, allSkus.data ?? []), nextSupplier.code,
      );
      const proceed = await serviceConfirm({
        title: 'Change creditor?',
        body: <CreditorRematchSummary creditorName={nextSupplier.name} kept={kept} removed={removed} />,
        confirmLabel: removed.length > 0 ? `Change and remove ${removed.length}` : 'Change creditor',
        danger: removed.length > 0,
      });
      if (!proceed) return;
      setLines(kept);
      setPendingItemPick(null);
      setSupplierId(nextSupplierId);
      return;
    }
    if (lines.length > 0) {
      const proceed = await serviceConfirm({
        title: nextSupplierId ? 'Change creditor?' : 'Remove creditor?',
        body: `The ${lines.length} item line${lines.length === 1 ? '' : 's'} below will be removed, because their supplier SKU and price belong to the current creditor.`,
        confirmLabel: 'Remove lines',
        danger: true,
      });
      if (!proceed) return;
      setLines([]);
      setPendingItemPick(null);
    }
    setSupplierId(nextSupplierId);
  };

  const [itemPicker, setItemPicker] = useState<ItemPickerTarget | null>(null);
  const isItemPickerOpen = itemPicker !== null;
  const isSupplierScoped = Boolean(supplierId) && pickable.length > 0;
  const skusWithMainCost = useMfgProducts({ withMain: true, enabled: isItemPickerOpen && !isSupplierScoped });
  const itemPickerRows = useMemo<ItemPickerRow[]>(() => {
    const skus = allSkus.data ?? [];
    if (isSupplierScoped) {
      const skuByCode = new Map(skus.map((p) => [p.code, p]));
      return sortByText(pickable).map((b) => {
        const sku = skuByCode.get(b.item_code);
        return {
          key: b.id, code: b.item_code, name: b.material_name, supplierSku: b.supplier_sku,
          categoryLabel: sku ? mfgCategoryLabel(sku.category) : 'Other',
          priceLabel: fmtRm(b.unit_price_sen, b.currency), uom: sku?.uom ?? undefined,
        };
      });
    }
    const withMainByCode = new Map((skusWithMainCost.data ?? []).map((p) => [p.code, p]));
    return sortByText(skus).map((p) => {
      const withMain = withMainByCode.get(p.code);
      const mainCostSen = withMain?.mainCostSen;
      return {
        key: p.id, code: p.code, name: p.name, supplierSku: withMain?.supplierSkus?.join(' · ') || undefined,
        categoryLabel: mfgCategoryLabel(p.category), uom: p.uom ?? undefined,
        priceLabel: mainCostSen == null ? undefined : fmtRm(mainCostSen, 'MYR'),
      };
    });
  }, [isSupplierScoped, pickable, allSkus.data, skusWithMainCost.data]);

  const pickedItemFields = ({ key, code }: ItemPickerRow): Partial<DraftLine> => {
    const binding = isSupplierScoped ? pickable.find((b) => b.id === key) : undefined;
    const sku = (allSkus.data ?? []).find((p) => p.code === code);
    return {
      itemCode: code,
      materialName: binding?.material_name ?? sku?.name ?? '',
      category: sku?.category.toLowerCase(),
      bindingId: binding?.id,
      materialKind: binding?.material_kind ?? 'mfg_product',
      supplierSku: binding?.supplier_sku,
      unitPriceSen: binding?.unit_price_sen ?? 0,
      priceTouched: false,
    };
  };

  const addPickedItem = (row: ItemPickerRow) => {
    const line: DraftLine = {
      ...newLine(),
      warehouseId: purchaseLocationId || undefined,
      deliveryDate: expectedAt || undefined,
      ...pickedItemFields(row),
    };
    setLines((prev) => (prev.length === 1 && !prev[0].itemCode && !prev[0].materialName ? [line] : [...prev, line]));
    if (!supplierId) setPendingItemPick({ rid: line.rid, code: row.code });
  };

  const replacePickedItem = (rid: string, row: ItemPickerRow) => {
    setLine(rid, { ...pickedItemFields(row), variants: {} });
    if (!supplierId) setPendingItemPick({ rid, code: row.code });
  };
  const [isPackagePickerOpen, setIsPackagePickerOpen] = useState(false);
  const [packageAwaitingSupplier, setPackageAwaitingSupplier] = useState<{ code: string; lines: PackageLineOf[]; groups: PackageSupplierGroup[] } | null>(null);
  const hasItemLines = lines.some((l) => l.itemCode.trim());
  const canAddPackage = isSupplierScoped || (!supplierId && !hasItemLines);
  const addPackageLinesFrom = (packageCode: string, packageLines: PackageLineOf[], supplierBindings: BindingRow[], expectedItemCodes?: ReadonlySet<string>) => {
    const { picks, skipped } = packageLinesForSupplier(packageLines, supplierBindings);
    const unexpectedSkips = expectedItemCodes ? skipped.filter((packageItem) => expectedItemCodes.has(packageItem.itemCode)) : skipped;
    const skuByCode = new Map((allSkus.data ?? []).map((sku) => [sku.code, sku]));
    const packageDraftLines: DraftLine[] = picks.map(({ binding, qty }) => ({
      ...newLine(),
      warehouseId: purchaseLocationId || undefined,
      deliveryDate: expectedAt || undefined,
      itemCode: binding.item_code,
      materialName: binding.material_name,
      category: skuByCode.get(binding.item_code)?.category.toLowerCase(),
      bindingId: binding.id,
      materialKind: binding.material_kind,
      supplierSku: binding.supplier_sku,
      unitPriceSen: binding.unit_price_sen,
      qty,
    }));
    if (packageDraftLines.length) setLines((prev) => [...prev.filter((l) => l.itemCode || l.materialName), ...packageDraftLines]);
    if (unexpectedSkips.length) {
      void notify({
        title: packageDraftLines.length ? `${packageCode}: ${unexpectedSkips.length} product(s) left out` : `${packageCode}: nothing from this supplier`,
        body: `This supplier has no price for ${describePackageItems(unexpectedSkips)}. Put those on a PO to their own supplier.`,
        tone: packageDraftLines.length ? 'info' : 'error',
      });
    }
  };
  const addPackageLines = async (hit: PackageHit) => {
    setIsPackagePickerOpen(false);
    try {
      const expanded = await expandPackage(hit.id);
      const packageLines = expanded.sections.flatMap((section) => section.lines);
      if (supplierId) addPackageLinesFrom(hit.code, packageLines, pickable);
      else setPackageAwaitingSupplier({ code: hit.code, lines: packageLines, groups: groupPackageLinesByMainSupplier(packageLines) });
    } catch (e) {
      void notify({ title: `Could not add ${hit.code}`, body: e instanceof Error ? e.message : 'Something went wrong.', tone: 'error' });
    }
  };
  const addPackageForSupplier = async (chosenSupplierId: string) => {
    if (!packageAwaitingSupplier) return;
    const { code, lines: packageLines, groups } = packageAwaitingSupplier;
    const chosenItemCodes = new Set(groups.find((group) => group.supplierId === chosenSupplierId)?.items.map((packageItem) => packageItem.itemCode) ?? []);
    setPackageAwaitingSupplier(null);
    try {
      const chosen = await fetchSupplierDetail(chosenSupplierId);
      setPendingItemPick(null);
      setSupplierId(chosenSupplierId);
      addPackageLinesFrom(code, packageLines, pickableBindings(chosen.bindings, allSkus.data ?? []), chosenItemCodes);
    } catch (e) {
      void notify({ title: `Could not add ${code}`, body: e instanceof Error ? e.message : 'Something went wrong.', tone: 'error' });
    }
  };
  const replacingLineIndex = itemPicker?.mode === 'replace' ? lines.findIndex((l) => l.rid === itemPicker.rid) : -1;

  const pickBinding = (rid: string, b: BindingRow) => {
    setLine(rid, {
      bindingId:      b.id,
      materialKind:   b.material_kind,
      itemCode:   b.item_code,
      materialName:   b.material_name,
      supplierSku:    b.supplier_sku,
      unitPriceSen: b.unit_price_sen,
      category:       categoryForCode(b.item_code),
      priceTouched:   false,
    });
  };

  const setVariant = (rid: string, k: string, v: unknown) =>
    setLines((prev) => prev.map((l) => {
      if (l.rid !== rid) return l;
      const variants: Record<string, unknown> = { ...l.variants, [k]: v };
      if (isTotalHeightCategory(l.category) && isTotalHeightPart(k)) {
        variants.totalHeight = computeTotalHeight(l.category, variants);
      }
      return { ...l, variants };
    }));

  useEffect(() => {
    setLines((prev) => {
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
    // recomputeLineCost closes over bindings / fabrics / maint; re-run when any
    // of those (or the lines' pricing-relevant fields) change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bindings, fabrics, maint, lines]);

  const subtotalSen = useMemo(
    () => lines.reduce(
      (s, l) => s + Math.max(0, l.qty * l.unitPriceSen - (l.discountSen ?? 0)),
      0,
    ),
    [lines],
  );
  const receiptTotals = useMemo(() => {
    const grossSen = lines.reduce((sum, line) => sum + line.qty * line.unitPriceSen, 0);
    return {
      totalUnits: lines.reduce((sum, line) => sum + line.qty, 0),
      grossSen,
      discountSen: grossSen - subtotalSen,
      netSen: subtotalSen,
    };
  }, [lines, subtotalSen]);
  const areAllLinesCollapsed = lines.length > 0 && lines.every((line) => collapsedRids.has(line.rid));
  const toggleLineCollapsed = (rid: string): void =>
    setCollapsedRids((prev) => {
      const next = new Set(prev);
      if (!next.delete(rid)) next.add(rid);
      return next;
    });
  const toggleAllLinesCollapsed = (): void =>
    setCollapsedRids(areAllLinesCollapsed ? new Set() : new Set(lines.map((line) => line.rid)));

  const onSave = (asDraft = false) => {
    if (!supplierId) {
      notify({ title: 'Pick a Creditor (supplier) first.', tone: 'error' });
      return;
    }
    if (!purchaseLocationId) {
      notify({ title: 'Purchase Location is required.', tone: 'error' });
      return;
    }
    const validLines = lines.filter((l) => l.itemCode.trim() && l.qty > 0);
    if (!asDraft) {
      const variantGaps = validLines
        .map((l) => ({ code: l.itemCode, miss: poMissingOptionLabels(l.category, l.variants, l.itemCode, l.soItemId ? l.soVariants : undefined) }))
        .filter((x) => x.miss.length > 0);
      if (variantGaps.length > 0) {
        notify({
          title: 'Complete the product options before confirming this PO:',
          body: variantGaps.map((x) => `• ${x.code}: ${x.miss.join(', ')}`).join('\n')
            + '\n\nThe supplier needs these to know what to make. (Special Orders stay optional.)',
          tone: 'error',
        });
        return;
      }
    }
    const items: NewPoItem[] = validLines.map((l) => ({
      materialKind:   l.materialKind,
      itemCode:   l.itemCode,
      materialName:   l.materialName || l.itemCode,
      notes:          l.notes || undefined,
      supplierSku:    l.supplierSku,
      qty:            l.qty,
      unitPriceSen: l.unitPriceSen,
      bindingId:      l.bindingId,
      discountSen:  l.discountSen,
      deliveryDate:   l.deliveryDate || undefined,
      supplierDeliveryDate2: l.supplierDeliveryDate2 || undefined,
      supplierDeliveryDate3: l.supplierDeliveryDate3 || undefined,
      supplierDeliveryDate4: l.supplierDeliveryDate4 || undefined,
      warehouseId:    l.warehouseId  || undefined,
      itemGroup:      l.category,
      variants:       Object.keys(l.variants).length ? l.variants : undefined,
      soItemId:       l.soItemId ?? null,
      productionMaterialId: l.productionMaterialId ?? null,
      projectId:      l.project ? undefined : l.projectId ?? undefined,
    }));

    const basePayload = {
      supplierId,
      currency,
      poDate,
      expectedAt,
      expectedAsap,
      supplierDeliveryDate2: supplierDeliveryDate2 || undefined,
      supplierDeliveryDate3: supplierDeliveryDate3 || undefined,
      supplierDeliveryDate4: supplierDeliveryDate4 || undefined,
      notes: notes || undefined,
      purchaseLocationId,
      items,
      asDraft,
      projectId: linesProject ? undefined : projectId ?? undefined,
    };

    /* Over-convert soft-warn -> confirm -> replay (mirror of the confirmShortStock
       "ship anyway?" gate in authedFetch). SO-sourced lines are capped server-side
       at the source SO line's remaining qty; the backend returns 409
       qty_exceeds_remaining. On confirm we replay the SAME create with
       confirmOverConvert set — the server marked that 409 no-write, so the
       idempotency key re-runs instead of replaying the rejection. */
    const runCreate = (idempotencyKey: string, confirmOverConvert = false) => {
      create.mutate(
        confirmOverConvert ? { ...basePayload, idempotencyKey, confirmOverConvert } : { ...basePayload, idempotencyKey },
        {
          onSuccess: async (res) => {
            poKeys.settle('succeeded');
            await notifyAcNotSent(notify, res, 'Purchase order');
            if (fromReceipt) {
              try {
                await authedFetch(`/accounting/petty-cash/receipts/${fromReceipt}/purchase-order`, { method: 'PUT', body: JSON.stringify({ purchaseOrderId: res.id }) });
                removeScmHandoff('poFromReceipt');
                rememberLocation(receiptFloatId.current, purchaseLocationId);
              } catch (e) {
                void notify({ title: 'The receipt does not name this PO yet', body: `The purchase order is saved. ${e instanceof Error ? e.message : ''}`.trim(), tone: 'error' });
              }
            }
            navigate(`/scm/purchase-orders/${res.id}`);
          },
          onError: async (err) => {
            poKeys.settle(outcomeOfError(err));
            const e = err as { status?: number; body?: string } | null;
            if (
              !confirmOverConvert && e?.status === 409 &&
              typeof e.body === 'string' && e.body.includes('"qty_exceeds_remaining"')
            ) {
              let detail = 'One line orders more than its Sales Order still needs.';
              try {
                const b = JSON.parse(e.body.slice(e.body.indexOf('{'))) as
                  { soItemId?: string; requested?: number; remaining?: number };
                const ln = lines.find((l) => l.soItemId === b.soItemId);
                const code = ln?.itemCode || ln?.materialName || 'This line';
                detail = `${code}: ordering ${b.requested}, but this Sales Order line only needs ${b.remaining} more.`;
              } catch { /* keep the generic fallback */ }
              const proceed = await serviceConfirm({
                title: 'Ordering more than this Sales Order needs',
                body: `${detail}\n\nCreate the Purchase Order anyway? The extra quantity will be ordered beyond what the Sales Order requires.`,
                confirmLabel: 'Create anyway',
                danger: true,
              });
              if (proceed) runCreate(idempotencyKey, true);
              return;
            }
            notify({ title: 'Save failed', body: `${err instanceof Error ? err.message : 'Something went wrong.'}`, tone: 'error' });
          },
        },
      );
    };
    void (async () => {
      const decision = poKeys.keyFor(basePayload);
      let key = decision.key;
      if (decision.needsConfirm) {
        const again = await serviceConfirm({
          title: 'Your last save did not get an answer',
          body: 'It may already have created this purchase order. Check Procurement > Purchase Orders first.\n\nCreate this changed version as a purchase order anyway?',
          confirmLabel: 'Create changed version',
          danger: true,
        });
        if (!again) return;
        key = poKeys.confirmNewKey(basePayload);
      }
      if (key) runCreate(key);
    })();
  };

  const projectHint = linesProject ? `From the ${linesProject.from}.`
    : !fromReceipt ? 'Default for every line. Each line can change it.'
    : receiptProjects?.perLine ? 'Each line has its own, from the receipt.'
    : receiptProjects?.po != null ? 'From the receipt.' : 'The receipt names no project.';

  return (
    <div className={`${layout.page} mx-auto w-full max-w-7xl space-y-4`}>
      <PageHeader back
        eyebrow="Procurement"
        title="New purchase order"
        actions={
          <div className={styles.actions}>
            <Button variant="ghost" size="md" onClick={goToFromSo}>
              <ArrowRightLeft {...ICON} /> From Sales Order
            </Button>
            <Button variant="ghost" size="md" onClick={() => navigate('/scm/purchase-orders')}>
              <X {...ICON} /> Cancel
            </Button>
            <Button
              variant="ghost" size="md"
              onClick={() => onSave(true)}
              disabled={create.isPending}
            >
              <Save {...ICON} />
              {create.isPending ? 'Saving…' : 'Save as Draft'}
            </Button>
            <Button
              variant="primary" size="md"
              onClick={() => onSave(false)}
              disabled={create.isPending}
            >
              <Save {...ICON} />
              {create.isPending ? 'Saving…' : 'Create Purchase Order'}
            </Button>
          </div>
        }
      />

      <div className={layout.columns}>
      <div className="min-w-0 space-y-4">
      <PurchaseOrderHeaderCard
        supplierId={supplierId}
        creditorOptions={creditorOptions}
        onCreditorChange={changeCreditor}
        supplier={supplier}
        currency={currency}
        dates={{ poDate, expectedAt, supplierDate2: supplierDeliveryDate2, supplierDate3: supplierDeliveryDate3, supplierDate4: supplierDeliveryDate4 }}
        onDateChange={(key, iso) => headerDateSetters[key](iso)}
        expectedAsap={expectedAsap}
        onExpectedAsapChange={(asap) => {
          setExpectedAsap(asap);
          if (asap) { setExpectedAt(''); setLines((prev) => prev.map((l) => ({ ...l, deliveryDate: undefined }))); }
        }}
        purchaseLocationId={purchaseLocationId}
        warehouseOptions={warehouseOptions}
        onPurchaseLocationChange={setPurchaseLocationId}
        project={{ value: projectId, onChange: setProjectId, fromLines: linesProject?.project.label ?? null, hint: projectHint }}
        notes={notes}
        onNotesChange={setNotes}
      />

      {newShop && !supplierId && (
        <div style={{ padding: 'var(--space-3) var(--space-4)', background: 'var(--c-cream)', border: '1px solid var(--line)', borderRadius: 'var(--radius-md)', fontSize: 'var(--fs-13)', color: 'var(--fg)', display: 'flex', alignItems: 'center', gap: 'var(--space-3)', flexWrap: 'wrap' }}>
          <span style={{ flex: 1, minWidth: 240 }}>The receipt's shop <strong>{newShop.name}</strong> is not in the creditor list. Pick it above if it is there under another name, or add it.</span>
          <Button variant="secondary" disabled={createSupplier.isPending} onClick={addShopAsCreditor}>
            {createSupplier.isPending ? 'Adding…' : `Add ${newShop.name} as a new creditor`}
          </Button>
        </div>
      )}

      {pendingItemPick && !supplierId && !itemSuppliersQuery.isLoading && (() => {
        const matches = itemSuppliersQuery.data?.bindings ?? [];
        if (matches.length === 0) {
          return (
            <div style={{
              padding: 'var(--space-3) var(--space-4)',
              background: 'var(--c-cream)',
              border: '1px solid var(--line)',
              borderRadius: 'var(--radius-md)',
              fontSize: 'var(--fs-13)',
              color: 'var(--fg)',
            }}>
              <strong style={{ fontFamily: 'var(--font-mono)' }}>{pendingItemPick.code}</strong> isn't bound to any supplier yet. Pick any Creditor above for a one-off purchase, or add a binding from the supplier detail page first.
            </div>
          );
        }
        return (
          <div style={{
            padding: 'var(--space-3) var(--space-4)',
            background: 'rgba(213, 90, 40, 0.06)',
            border: '1px solid var(--c-orange)',
            borderRadius: 'var(--radius-md)',
            fontSize: 'var(--fs-13)',
            color: 'var(--fg)',
            display: 'flex',
            flexDirection: 'column',
            gap: 6,
          }}>
            <div>
              <strong style={{ fontFamily: 'var(--font-mono)' }}>{pendingItemPick.code}</strong> is bound to {matches.length} suppliers — pick one above to auto-fill price + supplier SKU.
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, fontSize: 'var(--fs-12)', color: 'var(--fg-muted)' }}>
              {matches.map((b) => (
                <span key={b.id}>
                  <button
                    type="button"
                    onClick={() => setSupplierId(b.supplier.id)}
                    style={{
                      background: 'transparent',
                      border: 'none',
                      padding: 0,
                      color: 'var(--c-orange)',
                      cursor: 'pointer',
                      fontWeight: 600,
                      textDecoration: 'underline',
                    }}
                  >
                    {b.supplier.code} · {b.supplier.name}
                  </button>
                  {' '}({fmtRm(b.unit_price_sen, b.currency)})
                </span>
              ))}
            </div>
          </div>
        );
      })()}

      <section className={styles.card}>
        <div className={styles.cardHeader}>
          <h2 className={styles.cardTitle} style={{ whiteSpace: 'nowrap' }}>Items ({lines.length})</h2>
          <div className="flex flex-wrap items-center justify-end gap-2">
            {lines.length > 0 && (
              <Button variant="ghost" size="md" onClick={toggleAllLinesCollapsed} style={{ minHeight: 44 }}>
                {areAllLinesCollapsed ? <ChevronsUpDown {...ICON} /> : <ChevronsDownUp {...ICON} />}
                {areAllLinesCollapsed ? 'Expand all' : 'Collapse all'}
              </Button>
            )}
            {allSkus.isError ? (
              <span style={{ fontSize: 'var(--fs-12)', color: 'var(--fg-muted)' }}>
                The item list couldn't be loaded — refresh the page to try again.
              </span>
            ) : (
              <Button variant="secondary" size="md" onClick={() => setItemPicker({ mode: 'add' })} disabled={allSkus.isLoading} style={{ minHeight: 44 }}>
                <Plus {...ICON} /> {allSkus.isLoading ? 'Loading items…' : isSupplierScoped ? 'Add items from supplier' : 'Add items'}
              </Button>
            )}
            <Button variant="secondary" size="md" onClick={() => setIsPackagePickerOpen(true)} disabled={!canAddPackage} title={canAddPackage ? undefined : 'Choose the creditor first'} style={{ minHeight: 44 }}>
              <Package {...ICON} /> From package
            </Button>
            <PackagePickerDialog open={isPackagePickerOpen} onClose={() => setIsPackagePickerOpen(false)} onPick={(hit) => { void addPackageLines(hit); }} />
            <PoPackageSupplierDialog packageCode={packageAwaitingSupplier?.code ?? null} groups={packageAwaitingSupplier?.groups ?? []}
              supplierNameOf={(id) => (suppliers.data ?? []).find((supplier) => supplier.id === id)?.name ?? 'Unknown supplier'}
              onPick={(id) => { void addPackageForSupplier(id); }} onClose={() => setPackageAwaitingSupplier(null)} />
          </div>
        </div>
        <div className={styles.cardBody} style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-3)' }}>
          {lines.length === 0 && (
            <div style={{
              border: '1px dashed var(--line-strong)',
              borderRadius: 'var(--radius-lg)',
              background: 'var(--c-cream)',
              padding: 'var(--space-6) var(--space-4)',
              textAlign: 'center',
              color: 'var(--fg-muted)',
              fontSize: 'var(--fs-14)',
            }}>
              No items yet. Use {isSupplierScoped ? 'Add items from supplier' : 'Add items'} to pick them, or Add line to type one in.
            </div>
          )}
          {lines.map((l, idx) => {
            const lineTotalSen = Math.max(0, l.qty * l.unitPriceSen - (l.discountSen ?? 0));
            const categoryLabel = l.category?.toUpperCase() ?? 'UNSET';
            const variantCategory = purchaseLineVariantCategory(l.category, (allSkus.data ?? []).find((sku) => sku.code === l.itemCode));
            const showVariants  = showsVariantEditor(variantCategory) && maint;
            const specialSurface = specialOrderSurface({
              category: l.category ?? '',
              hasItemCode: Boolean(l.itemCode),
              pickedSpecialCount: 0,
            });

            const isLineCollapsed = collapsedRids.has(l.rid);

            return (
              <PoLineCardFrame
                key={l.rid}
                header={
                  <PoLineHeader
                    lineNumber={idx + 1}
                    isCollapsed={isLineCollapsed}
                    onToggleCollapsed={() => toggleLineCollapsed(l.rid)}
                    badges={l.category ? <PoLineCategoryBadge label={categoryLabel} /> : null}
                    summary={{
                      itemCode: l.itemCode,
                      description: l.materialName,
                      qty: l.qty,
                      unitPriceLabel: fmtRm(l.unitPriceSen, currency),
                    }}
                    totalLabel={fmtRm(lineTotalSen, currency)}
                    removeButton={<PoLineRemoveButton lineNumber={idx + 1} onRemove={() => dropLine(l.rid)} />}
                  />
                }
              >
                {l.soSourceLabel && (
                  <div className={`truncate px-3 pt-2 text-xs font-semibold text-ink-muted ${isLineCollapsed ? 'pb-2' : ''}`}>
                    {l.soSourceLabel}
                  </div>
                )}
                {!isLineCollapsed && (
                <PoLineCardBody>
                <div className={PO_LINE_IDENTITY_GRID}>
                  <div className="flex min-w-0 flex-col gap-1 lg:col-span-3">
                    <PoLineFieldLabel>Item Code</PoLineFieldLabel>
                    <button
                      type="button"
                      onClick={() => setItemPicker({ mode: 'replace', rid: l.rid })}
                      disabled={allSkus.isLoading}
                      aria-label={`Line ${idx + 1} item code: ${l.itemCode || 'none'}. Change item`}
                      className={`${styles.fieldInput} field-trigger ${PO_LINE_CONTROL} flex cursor-pointer items-center justify-between gap-2 text-left`}
                      style={{ fontFamily: 'var(--font-mono)' }}
                    >
                      <span className={`truncate ${l.itemCode ? '' : 'text-ink-muted'}`}>
                        {l.itemCode || 'Pick an item…'}
                      </span>
                      <ArrowRightLeft {...SM_ICON} aria-hidden className="shrink-0" />
                    </button>
                  </div>
                  <PoLineField label="Supplier SKU" className="lg:col-span-3">
                    <input
                      type="text"
                      list={`supplier-skus-${l.rid}`}
                      value={l.supplierSku ?? ''}
                      onChange={(e) => {
                        const sku = e.target.value;
                        if (supplierId) {
                          const match = pickable.find((b) => b.supplier_sku === sku);
                          if (match) {
                            pickBinding(l.rid, match);
                          } else {
                            setLine(l.rid, { supplierSku: sku });
                          }
                        } else {
                          setLine(l.rid, { supplierSku: sku });
                        }
                      }}
                      placeholder={supplierId
                        ? 'Type or pick supplier’s code…'
                        : 'Pick a supplier first to enable picker'}
                      className={`${styles.fieldInput} ${PO_LINE_CONTROL}`}
                      style={{ fontFamily: 'var(--font-mono)' }}
                    />
                    <datalist id={`supplier-skus-${l.rid}`}>
                      {supplierId && sortByText(pickable).map((b) => (
                        <option key={b.id} value={b.supplier_sku || ''}>
                          {b.item_code} · {b.material_name} · {fmtRm(b.unit_price_sen, b.currency)}
                        </option>
                      ))}
                    </datalist>
                  </PoLineField>
                  <PoLineField label="Description" className="sm:col-span-2 lg:col-span-6">
                    <input
                      type="text"
                      value={l.materialName}
                      onChange={(changeEvent) => setLine(l.rid, { materialName: changeEvent.target.value })}
                      placeholder="(auto-filled if bound, editable for one-off purchases)"
                      className={`${styles.fieldInput} ${PO_LINE_CONTROL}`}
                    />
                  </PoLineField>
                </div>

                {specialSurface.block && (
                  <div style={{
                    background: 'var(--c-cream)',
                    border: '1px solid var(--line)',
                    borderRadius: 'var(--radius-md)',
                    padding: 'var(--space-3)',
                  }}>
                    <SpecialOrders
                      options={[]}
                      variants={l.variants}
                      onPatch={(patch) => setLine(l.rid, { variants: { ...l.variants, ...patch } })}
                      showPrices={false}
                      sourceLinked={Boolean(l.soItemId)}
                      sourceLabel="Sales Order"
                    />
                  </div>
                )}
                {showVariants && (
                  <div style={{
                    background: 'var(--c-cream)',
                    border: '1px solid var(--line)',
                    borderRadius: 'var(--radius-md)',
                    padding: 'var(--space-3)',
                  }}>
                    <div style={{
                      fontFamily: 'var(--font-button)',
                      fontSize: 'var(--fs-11)',
                      fontWeight: 700,
                      letterSpacing: '0.16em',
                      textTransform: 'uppercase',
                      color: 'var(--fg-muted)',
                      marginBottom: 'var(--space-2)',
                    }}>
                      {mfgCategoryLabel(variantCategory)} Variants
                    </div>

                    {variantCategory === 'curtain' && (
                      <div className={styles.formGrid4}>
                        <label className={styles.field}>
                          <span className={styles.fieldLabel}>Fabric 1</span>
                          <select
                            className={styles.fieldSelect}
                            value={String(l.variants.fabricCode ?? '')}
                            onChange={(changeEvent) => setVariant(l.rid, 'fabricCode', changeEvent.target.value)}
                          >
                            <option value="" disabled>Select…</option>
                            {curtainFabricOptions(String(l.variants.fabricCode ?? '')).map((fabric) => (
                              <option key={fabric.id} value={fabric.fabric_code}>
                                {fabricOptionLabel(fabric)}
                              </option>
                            ))}
                          </select>
                        </label>
                        <CurtainExtraFabrics
                          codes={extraFabricCodesOf(l.variants)}
                          onChangeCodes={(codes) => setVariant(l.rid, 'extraFabricCodes', codes)}
                          renderPicker={(code, onPick, label) => (
                            <label className={styles.field}>
                              <span className={styles.fieldLabel}>{label}</span>
                              <select
                                className={styles.fieldSelect}
                                value={code}
                                onChange={(changeEvent) => onPick(changeEvent.target.value)}
                              >
                                <option value="" disabled>Select…</option>
                                {curtainFabricOptions(code).map((fabric) => (
                                  <option key={fabric.id} value={fabric.fabric_code}>
                                    {fabricOptionLabel(fabric)}
                                  </option>
                                ))}
                              </select>
                            </label>
                          )}
                        />
                      </div>
                    )}

                    {l.category === 'bedframe' && (
                      <>
                        <div className={styles.formGrid4}>
                          <label className={styles.field}>
                            <span className={styles.fieldLabel}>Fabrics</span>
                            <select
                              className={styles.fieldSelect}
                              value={String(l.variants.fabricCode ?? '')}
                              onChange={(e) => setVariant(l.rid, 'fabricCode', e.target.value)}
                            >
                              <option value="" disabled>Select…</option>
                              {[...fabrics.filter((f) => f.is_active !== false || f.fabric_code === String(l.variants.fabricCode ?? ''))].sort((a, b) => byText(fabricOptionLabel(a), fabricOptionLabel(b))).map((f) => (
                                <option key={f.id} value={f.fabric_code}>
                                  {fabricOptionLabel(f)}
                                </option>
                              ))}
                            </select>
                          </label>
                          <label className={styles.field}>
                            <span className={styles.fieldLabel}>Gaps</span>
                            <select
                              className={styles.fieldSelect}
                              value={String(l.variants.gap ?? '')}
                              onChange={(e) => setVariant(l.rid, 'gap', e.target.value)}
                            >
                              <option value="" disabled>Select…</option>
                              {sortByNumeric(maintPickerValues(maint!.gaps, String(l.variants.gap ?? ''))).map((g) => (<option key={g} value={g}>{g}</option>))}
                            </select>
                          </label>
                          <label className={styles.field}>
                            <span className={styles.fieldLabel}>Divan Heights</span>
                            <select
                              className={styles.fieldSelect}
                              value={String(l.variants.divanHeight ?? '')}
                              onChange={(e) => setVariant(l.rid, 'divanHeight', e.target.value)}
                            >
                              <option value="" disabled>Select…</option>
                              {sortByNumeric(activeOptions(maint!.divanHeights, String(l.variants.divanHeight ?? ''))).map((o) => (<option key={o.value} value={o.value}>{o.value}</option>))}
                            </select>
                          </label>
                          <label className={styles.field}>
                            <span className={styles.fieldLabel}>Leg Heights</span>
                            <select
                              className={styles.fieldSelect}
                              value={String(l.variants.legHeight ?? '')}
                              onChange={(e) => setVariant(l.rid, 'legHeight', e.target.value)}
                            >
                              <option value="" disabled>Select…</option>
                              {sortByNumeric(activeOptions(maint!.legHeights, String(l.variants.legHeight ?? ''))).map((o) => (<option key={o.value} value={o.value}>{o.value}</option>))}
                            </select>
                          </label>
                        </div>
                        <SpecialOrders
                          options={specialsPools.bedframe}
                          variants={l.variants}
                          onPatch={(patch) => setLine(l.rid, { variants: { ...l.variants, ...patch } })}
                          showPrices={false}
                          sourceLinked={Boolean(l.soItemId)}
                          sourceLabel="Sales Order"
                        />
                      </>
                    )}

                    {l.category === 'fabric_accessory' && (
                      <div className={styles.formGrid4}>
                        <label className={styles.field}>
                          <span className={styles.fieldLabel}>Fabrics</span>
                          <select
                            className={styles.fieldSelect}
                            value={String(l.variants.fabricCode ?? '')}
                            onChange={(e) => setVariant(l.rid, 'fabricCode', e.target.value)}
                          >
                            <option value="" disabled>Select…</option>
                            {[...fabrics.filter((f) => f.is_active !== false || f.fabric_code === String(l.variants.fabricCode ?? ''))].sort((a, b) => byText(fabricOptionLabel(a), fabricOptionLabel(b))).map((f) => (
                              <option key={f.id} value={f.fabric_code}>{fabricOptionLabel(f)}</option>
                            ))}
                          </select>
                        </label>
                      </div>
                    )}
                    {l.category === 'sofa' && (
                      <>
                        <div className={styles.formGrid4}>
                          <label className={styles.field}>
                            <span className={styles.fieldLabel}>Fabrics</span>
                            <select
                              className={styles.fieldSelect}
                              value={String(l.variants.fabricCode ?? '')}
                              onChange={(e) => setVariant(l.rid, 'fabricCode', e.target.value)}
                            >
                              <option value="" disabled>Select…</option>
                              {[...fabrics.filter((f) => f.is_active !== false || f.fabric_code === String(l.variants.fabricCode ?? ''))].sort((a, b) => byText(fabricOptionLabel(a), fabricOptionLabel(b))).map((f) => (
                                <option key={f.id} value={f.fabric_code}>
                                  {fabricOptionLabel(f)}
                                </option>
                              ))}
                            </select>
                          </label>
                          <label className={styles.field}>
                            <span className={styles.fieldLabel}>Seat Size</span>
                            <select
                              className={styles.fieldSelect}
                              value={String(l.variants.seatHeight ?? '')}
                              onChange={(e) => setVariant(l.rid, 'seatHeight', e.target.value)}
                            >
                              <option value="" disabled>Select…</option>
                              {sortByNumeric(maintPickerValues(maint!.sofaSizes, String(l.variants.seatHeight ?? ''))).map((s) => (<option key={s} value={s}>{s}</option>))}
                            </select>
                          </label>
                          <label className={styles.field}>
                            <span className={styles.fieldLabel}>Leg Heights</span>
                            <select
                              className={styles.fieldSelect}
                              value={String(l.variants.legHeight ?? '')}
                              onChange={(e) => setVariant(l.rid, 'legHeight', e.target.value)}
                            >
                              <option value="" disabled>Select…</option>
                              {sortByNumeric(activeOptions(maint!.sofaLegHeights, String(l.variants.legHeight ?? ''))).map((o) => (<option key={o.value} value={o.value}>{o.value}</option>))}
                            </select>
                          </label>
                          <span />
                        </div>
                        <SpecialOrders
                          options={specialsPools.sofa}
                          variants={l.variants}
                          onPatch={(patch) => setLine(l.rid, { variants: { ...l.variants, ...patch } })}
                          showPrices={false}
                          sourceLinked={Boolean(l.soItemId)}
                          sourceLabel="Sales Order"
                        />
                      </>
                    )}

                  </div>
                )}

                <div className={PO_LINE_PRICING_GRID}>
                  <PoLineField label="Qty" className="lg:col-span-1">
                    <NumberInput
                      value={l.qty}
                      sign="unsigned"
                      decimal={false}
                      onValueChange={(n) => priceLine(l.rid, { qty: n ?? 0 })}
                      className={`${styles.fieldInput} ${PO_LINE_CONTROL} tabular-nums`}
                      style={{ textAlign: 'right' }}
                    />
                  </PoLineField>
                  <PoLineField label={`Unit Price (${currency})`} className="lg:col-span-2">
                    <MoneyInput
                      bare
                      valueSen={l.unitPriceSen}
                      onCommit={(sen) => priceLine(l.rid, { unitPriceSen: sen ?? 0, priceTouched: true })}
                      inputClassName={`${styles.fieldInput} ${PO_LINE_CONTROL} tabular-nums`}
                      selectOnFocus
                    />
                  </PoLineField>
                  <PoLineField label={`Discount (${currency})`} className="lg:col-span-2">
                    <DiscountInput
                      bare
                      valueSen={l.discountSen ?? 0}
                      baseSen={l.qty * l.unitPriceSen}
                      onCommit={(sen) => priceLine(l.rid, { discountSen: sen ?? 0 })}
                      inputClassName={`${styles.fieldInput} ${PO_LINE_CONTROL} tabular-nums`}
                      selectOnFocus
                      currency={currency}
                    />
                  </PoLineField>
                  <PoLineTotalField lineNumber={idx + 1} line={l} currency={currency} onTotal={(totalSen) => priceLine(l.rid, { totalSen })} />
                  <PoLineField label="Delivery Date" className="lg:col-span-2">
                    <DateField
                      fullWidth
                      value={l.deliveryDate ?? ''}
                      onChange={(iso) => setLine(l.rid, { deliveryDate: iso })}
                      className={`${styles.fieldInput} ${PO_LINE_CONTROL}`}
                    />
                  </PoLineField>
                  <PoLineField label="Ship-to" className="col-span-2 lg:col-span-3">
                    <select
                      value={l.warehouseId ?? ''}
                      onChange={(e) => setLine(l.rid, { warehouseId: e.target.value })}
                      className={`${styles.fieldInput} ${PO_LINE_CONTROL}`}
                    >
                      <option value="">— Inherit Purchase Location —</option>
                      {sortByText(warehouses.data ?? []).map((w) => (
                        <option key={w.id} value={w.id}>{w.code}</option>
                      ))}
                    </select>
                  </PoLineField>
                  <PoLineProjectField
                    lineNumber={idx + 1}
                    value={l.projectId ?? null}
                    orderProject={l.project?.label ?? null}
                    onChange={(chosen) => setLine(l.rid, { projectId: chosen })}
                  />
                  <PoLineField label="Remarks" className="col-span-2 lg:col-span-7">
                    <input
                      type="text"
                      value={l.notes ?? ''}
                      onChange={(changeEvent) => setLine(l.rid, { notes: changeEvent.target.value })}
                      placeholder="Type remarks…"
                      className={`${styles.fieldInput} ${PO_LINE_CONTROL}`}
                    />
                  </PoLineField>
                </div>
                </PoLineCardBody>
                )}
              </PoLineCardFrame>
            );
          })}

          <AddLineButton variant="block" onClick={addLine} />
        </div>
      </section>
      </div>

      <PurchaseOrderReceiptPanel
        meta={{
          creditorLabel: supplier ? `${supplier.code} · ${supplier.name}` : null,
          poDate,
          expectedAt: expectedAsap ? 'ASAP' : expectedAt,
          purchaseLocationLabel: warehouseOptions.find((option) => option.value === purchaseLocationId)?.label ?? null,
          currency,
        }}
        lines={lines.map((line) => ({
          rid: line.rid,
          itemCode: line.itemCode,
          description: line.materialName,
          qty: line.qty,
          lineTotalSen: Math.max(0, line.qty * line.unitPriceSen - (line.discountSen ?? 0)),
        }))}
        totals={receiptTotals}
      />
      </div>
      {itemPicker && (
        <ItemPickerDialog
          mode={itemPicker.mode}
          title={replacingLineIndex >= 0 ? `Change item · Line ${replacingLineIndex + 1}` : 'Select items'}
          currentCode={lines[replacingLineIndex]?.itemCode}
          subtitle={isSupplierScoped
            ? `${supplier?.code ?? ''} · ${supplier?.name ?? ''} · ${pickable.length} items offered`
            : `All ${itemPickerRows.length} SKUs · pick a creditor first to see only theirs with prices`}
          rows={itemPickerRows}
          onPick={(row) => (itemPicker.mode === 'replace' ? replacePickedItem(itemPicker.rid, row) : addPickedItem(row))}
          onClose={() => setItemPicker(null)}
        />
      )}

      {dialog && (
        <ActionResultDialog
          title={dialog.title}
          body={dialog.body}
          onClose={() => setDialog(null)}
        />
      )}

    </div>
  );
};
