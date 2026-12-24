import { todayMyt } from '../../vendor/scm/lib/dates';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Save, Trash2, X, ArrowRightLeft } from 'lucide-react';
import { AddLineButton } from '../../vendor/scm/components/AddLineButton';
import { Button } from '@2990s/design-system';
import { formatPhone } from '@2990s/shared/phone';
import {
  type NewPoItem,
  type OutstandingSoItem,
} from '../../vendor/scm/lib/production-order-queries';
import {
  useCreateProductionOrder,
} from '../../vendor/scm/lib/production-order-queries';
import {
  useSuppliers,
  useSupplierDetail,
  useSuppliersForMaterial,
  type BindingRow,
  type MaterialKind,
} from '../../vendor/scm/lib/suppliers-queries';
import { contentKeyFor, outcomeOfError, unansweredSaveQuestion, useContentBoundIdempotencyKey } from '../../lib/idempotency';
import { serviceConfirm } from '../../vendor/scm/lib/dialog-service';
import { readScmHandoff, removeScmHandoff, writeScmHandoff } from '../../lib/scmHandoffStorage';
import { useMfgProducts, useMaintenanceConfig, useSpecialAddons, mfgCategoryLabel } from '../../vendor/scm/lib/mfg-products-queries';
import { activeOptions, maintPickerValues, fmtMoneySen } from '@2990s/shared';
import { useFabricTrackings, fabricOptionLabel } from '../../vendor/scm/lib/fabric-queries';
import { poMissingOptionLabels } from '../../conts/flowRules';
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
import { specialOrderSurface } from '../../vendor/scm/lib/special-order-surface';
import { ActionResultDialog } from '../../vendor/scm/components/ActionResultDialog';
import { useNotify } from '../../vendor/scm/components/NotifyDialog';
import { useFormDraft } from '../../lib/formDraft';
import { FormDraftBar } from '../../components/FormDraftBar';
import { notifyAcNotSent } from '../../vendor/scm/lib/ac-not-sent';
import styles from './SalesOrderDetail.module.css';
import { PageHeader } from '../../components/Layout';
import { computeTotalHeight, isTotalHeightCategory, isTotalHeightPart } from '../../vendor/shared/total-height';
import { DateField } from "../../vendor/scm/components/DateField";
import { showsVariantEditor } from '../../vendor/scm/lib/variant-editor-groups';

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

export const ProductionOrderNew = () => {
  const navigate = useNavigate();
  const create   = useCreateProductionOrder();
  /* One key per Production Order CONTENT (lib/idempotency.ts createContentBoundKey), as New Purchase Order does:
     the same form re-pressed after a stall replays (a duplicate orders and pays for the same goods twice), while a
     save the server refused releases the key, so the corrected order is a new request instead of a replay of the
     refusal (audit 20 Nov 2026, items 19-24). */
  const pdKeys   = useContentBoundIdempotencyKey();
  const notify   = useNotify();

  const [supplierId, setSupplierId]   = useState<string>('');
  const [poDate, setPoDate]           = useState<string>(() => todayMyt());
  const [expectedAt, setExpectedAt]   = useState<string>('');
  const [supplierDeliveryDate2, setSupplierDeliveryDate2] = useState<string>('');
  const [supplierDeliveryDate3, setSupplierDeliveryDate3] = useState<string>('');
  const [supplierDeliveryDate4, setSupplierDeliveryDate4] = useState<string>('');
  const [purchaseLocationId, setPurchaseLocationId] = useState<string>('');
  const [notes, setNotes]             = useState<string>('');
  const [planStart, setPlanStart] = useState<string>("");
  const [productionTimeHours, setProductionTimeHours] = useState<string>('');

  const [lines, setLines] = useState<DraftLine[]>([newLine()]);

  const [dialog, setDialog] = useState<{ title: string; body: string } | null>(null);


  const suppliers       = useSuppliers({ status: 'ACTIVE' });
  const supplierDetail  = useSupplierDetail(supplierId || null);
  const warehouses      = useWarehouses();
  const supplier        = supplierDetail.data?.supplier ?? null;
  const bindings        = useMemo(() => supplierDetail.data?.bindings ?? [], [supplierDetail.data?.bindings]);
  const currency        = supplier?.currency ?? 'MYR';

  const allSkus = useMfgProducts();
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

  const draftValue = {
    supplierId, poDate, expectedAt, supplierDeliveryDate2, supplierDeliveryDate3, supplierDeliveryDate4,
    purchaseLocationId, notes, planStart, productionTimeHours, lines,
  };
  const draft = useFormDraft('production-order-new', 'new', draftValue, {
    enabled: !suppliers.isLoading,
    meaningful: !!supplierId || lines.some((l) => l.itemCode.trim() !== ''),
    keys: pdKeys,
  });
  const restoredLines = useRef<DraftLine[] | null>(null);
  const [restoreTick, setRestoreTick] = useState(0);
  useEffect(() => {
    if (!restoredLines.current) return;
    setLines(restoredLines.current);
    restoredLines.current = null;
  }, [restoreTick]);
  const restoreDraft = (v: typeof draftValue) => {
    setSupplierId(v.supplierId); setPoDate(v.poDate); setExpectedAt(v.expectedAt);
    setSupplierDeliveryDate2(v.supplierDeliveryDate2); setSupplierDeliveryDate3(v.supplierDeliveryDate3); setSupplierDeliveryDate4(v.supplierDeliveryDate4);
    setPurchaseLocationId(v.purchaseLocationId); setNotes(v.notes); setPlanStart(v.planStart); setProductionTimeHours(v.productionTimeHours);
    if (Array.isArray(v.lines) && v.lines.length > 0) {
      setLines(v.lines);
      restoredLines.current = v.lines;
      setRestoreTick((n) => n + 1);
    }
  };

  const applyFromSo = (picks: Array<OutstandingSoItem & { _pickQty?: number }>) => {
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
        title: 'One supplier per Production Order',
        body: `These Sales Order lines belong to supplier ${picksSupplierCode}, but this Production Order is already bound to ${formSupplierCode}. Clear this Production Order first, or start a new Production Order to convert them.`,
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
        title: 'One supplier per Production Order',
        body: `No lines match supplier ${formSupplierCode}. Lines from other suppliers were skipped — clear this Production Order or start a new one.`,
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
      soItemId: p.soItemId,
      soVariants: p.soItemId ? ((p.variants ?? {}) as Record<string, unknown>) : undefined,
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
        body: `Added ${keep.length} line(s) for supplier ${formSupplierCode}. The other ${dropped} line(s) belong to different suppliers and were skipped — one supplier per Production Order.`,
      });
    }
  };

  const appliedFromSoRef = useRef(false);
  useEffect(() => {
    if (appliedFromSoRef.current || suppliers.isLoading) return;
    const pickedRows = readScmHandoff<Array<OutstandingSoItem & { _pickQty?: number }>>('proFromSoPicks');
    const draft = readScmHandoff<{
      supplierId?: string; poDate?: string; expectedAt?: string;
      purchaseLocationId?: string; notes?: string; lines?: DraftLine[];
    }>('proNewDraft');
    removeScmHandoff('proNewDraft');

    appliedFromSoRef.current = true;
    try {
      if (draft) {
        if (draft.supplierId)         setSupplierId(draft.supplierId);
        if (draft.poDate)             setPoDate(draft.poDate);
        if (draft.expectedAt)         setExpectedAt(draft.expectedAt);
        if (draft.purchaseLocationId) setPurchaseLocationId(draft.purchaseLocationId);
        if (draft.notes)              setNotes(draft.notes);
        if (Array.isArray(draft.lines) && draft.lines.length) setLines(draft.lines);
      }
      if (pickedRows) {
        removeScmHandoff('proFromSoPicks');
        if (Array.isArray(pickedRows) && pickedRows.length) applyFromSo(pickedRows);
      }
    } catch { /* malformed — ignore */ }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [suppliers.isLoading]);

  const goToFromSo = () => {
    if (!writeScmHandoff('proNewDraft', {
      supplierId, poDate, expectedAt, purchaseLocationId, notes, lines,
    })) {
      notify({ title: 'Unable to continue', body: 'This browser could not safely store the current Production Order draft. Nothing was discarded; free some browser storage and try again.', tone: 'error' });
      return;
    }
    navigate('/scm/production-orders/from-so');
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
  const addLine  = () => setLines((prev) => [...prev, { ...newLine(), warehouseId: purchaseLocationId || undefined, deliveryDate: expectedAt || undefined }]);
  const dropLine = (rid: string) => setLines((prev) =>
    prev.length === 1 ? [newLine()] : prev.filter((l) => l.rid !== rid),
  );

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
          title: 'Complete the product options before confirming this Production Order:',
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
    }));

    const basePayload = {
      supplierId,
      currency,
      poDate,
      expectedAt,
      supplierDeliveryDate2: supplierDeliveryDate2 || undefined,
      supplierDeliveryDate3: supplierDeliveryDate3 || undefined,
      supplierDeliveryDate4: supplierDeliveryDate4 || undefined,
      notes: notes || undefined,
      productionTimeHours: productionTimeHours || undefined,
      planStart: planStart || undefined,
      purchaseLocationId,
      items,
      asDraft,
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
            pdKeys.settle('succeeded');
            draft.clear();
            await notifyAcNotSent(notify, res, 'Production order');
            navigate(`/scm/production-orders/${res.id}`);
          },
          onError: async (err) => {
            pdKeys.settle(outcomeOfError(err));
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
                body: `${detail}\n\nCreate the Production Order anyway? The extra quantity will be ordered beyond what the Sales Order requires.`,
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
      const key = await contentKeyFor(pdKeys, basePayload, () => serviceConfirm(unansweredSaveQuestion('production order', 'Production > Production Orders')));
      if (key) runCreate(key);
    })();
  };

  return (
    <div className="space-y-4">
      <PageHeader back
        eyebrow="Production"
        title="New production order"
        actions={
          <div className={styles.actions}>
            <Button variant="ghost" size="md" onClick={goToFromSo}>
              <ArrowRightLeft {...ICON} /> From Sales Order
            </Button>
            <Button variant="ghost" size="md" onClick={() => navigate('/scm/production-orders')}>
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
              {create.isPending ? 'Saving…' : 'Create Production Order'}
            </Button>
          </div>
        }
      />

      <FormDraftBar draft={draft} onRestore={restoreDraft} />

      <section className={styles.card}>
        <div className={styles.cardHeader}>
          <h2 className={styles.cardTitle}>Header</h2>
        </div>
        <div className={styles.cardBody}>
          <div className={styles.formGrid2}>
            <label className={styles.field}>
              <span className={`${styles.fieldLabel} ${styles.fieldLabelReq}`}>Done by <span className={styles.req}>*</span></span>
              <select
                value={supplierId}
                onChange={(e) => setSupplierId(e.target.value)}
                className={styles.fieldInput}
              >
                <option value="">— Pick a supplier —</option>
                {sortByText(suppliers.data ?? []).map((s) => (
                  <option key={s.id} value={s.id}>{s.code} · {s.name}</option>
                ))}
              </select>
            </label>

            <label className={styles.field}>
              <span className={styles.fieldLabel}>Production Order No</span>
              <input
                type="text"
                readOnly
                value="(assigned on Save)"
                className={styles.fieldInput}
                style={{ background: 'var(--c-cream)', color: 'var(--fg-muted)' }}
              />
            </label>

            <label className={styles.field}>
              <span className={styles.fieldLabel}>Name</span>
              <input
                type="text"
                readOnly
                value={supplier?.name ?? ''}
                placeholder=""
                className={styles.fieldInput}
                style={{ background: 'var(--c-cream)', color: 'var(--fg-muted)' }}
              />
            </label>
            <label className={styles.field}>
              <span className={`${styles.fieldLabel} ${styles.fieldLabelReq}`}>Date <span className={styles.req}>*</span></span>
              <DateField fullWidth value={poDate} onChange={(iso) => setPoDate(iso)} className={styles.fieldInput}/>
            </label>

            <label className={styles.field}>
              <span className={styles.fieldLabel}>Address</span>
              <textarea
                readOnly
                value={[supplier?.address, supplier?.area, supplier?.postcode, supplier?.state, supplier?.country]
                  .filter(Boolean).join(', ')}
                placeholder=""
                className={styles.fieldInput}
                style={{ background: 'var(--c-cream)', color: 'var(--fg-muted)', minHeight: 52, resize: 'vertical' }}
                rows={3}
              />
            </label>
            <label className={styles.field}>
              <span className={styles.fieldLabel}>Completion date</span>
              <DateField fullWidth value={expectedAt} onChange={(iso) => setExpectedAt(iso)} className={styles.fieldInput}/>
            </label>

            <label className={styles.field}>
              <span className={styles.fieldLabel}>Production Time (hours)</span>
              <input type="number" min="0" step="0.5" value={productionTimeHours} onChange={(e) => setProductionTimeHours(e.target.value)} className={styles.fieldInput} aria-label="Production Time in hours" />
            </label>

            <label className={styles.field}>
              <span className={styles.fieldLabel}>Plan start</span>
              <DateField fullWidth value={planStart} onChange={(iso) => setPlanStart(iso)} className={styles.fieldInput}/>
            </label>

            <label className={styles.field}>
              <span className={`${styles.fieldLabel} ${styles.fieldLabelReq}`}>Ship-to warehouse <span className={styles.req}>*</span></span>
              <select
                value={purchaseLocationId}
                onChange={(e) => setPurchaseLocationId(e.target.value)}
                className={styles.fieldInput}
                required
              >
                <option value="">— Pick a warehouse —</option>
                {sortByText(warehouses.data ?? []).map((w) => (
                  <option key={w.id} value={w.id}>{w.code}</option>
                ))}
              </select>
              <span style={{ fontSize: 'var(--fs-11)', color: 'var(--fg-muted)' }}>
                Default ship-to warehouse for every line; each line can override below.
              </span>
            </label>
            <label className={styles.field}>
              <span className={styles.fieldLabel}>Notes</span>
              <textarea
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Free text: notes for the team"
                className={styles.fieldInput}
                rows={3}
                style={{ minHeight: 52, resize: 'vertical' }}
              />
            </label>
          </div>

          {supplier && (
            <div style={{
              marginTop: 'var(--space-3)',
              background: 'var(--c-cream)',
              border: '1px solid var(--line)',
              borderRadius: 'var(--radius-md)',
              padding: 'var(--space-2) var(--space-3)',
              fontSize: 'var(--fs-12)',
              color: 'var(--fg-muted)',
              display: 'flex',
              gap: 'var(--space-4)',
              flexWrap: 'wrap',
            }}>
              {supplier.contact_person && <span>Contact: <strong>{supplier.contact_person}</strong></span>}
              {supplier.phone          && <span>Phone: <strong>{formatPhone(supplier.phone)}</strong></span>}
              {supplier.email          && <span>Email: <strong>{supplier.email}</strong></span>}
              {supplier.payment_terms  && <span>Terms: <strong>{supplier.payment_terms}</strong></span>}
              <span>Currency: <strong>{currency}</strong></span>
            </div>
          )}
        </div>
      </section>

      {pendingItemPick && !supplierId && !itemSuppliersQuery.isLoading && (() => {
        const matches = itemSuppliersQuery.data?.bindings ?? [];
        if (matches.length === 0) {
          return (
            <div style={{
              padding: 'var(--space-3) var(--space-4)',
              background: 'var(--c-cream)',
              border: '1px solid var(--line)',
              borderLeft: '3px solid var(--fg-muted)',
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
          <h2 className={styles.cardTitle}>Items</h2>
          <span style={{ fontSize: 'var(--fs-12)', color: 'var(--fg-muted)' }}>
            {supplierId
              ? (bindings.length > 0
                  ? `${bindings.length} item(s) bound to this supplier — picker filters to these`
                  : `No SKUs bound to this supplier yet — picker shows all ${(allSkus.data ?? []).length} SKUs (one-off purchase)`)
              : `Pick any item from ${(allSkus.data ?? []).length} SKUs — supplier auto-narrows`}
          </span>
        </div>
        <div className={styles.cardBody} style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-3)' }}>
          {lines.map((l, idx) => {
            const lineTotalSen = Math.max(0, l.qty * l.unitPriceSen - (l.discountSen ?? 0));
            const categoryLabel = l.category?.toUpperCase() ?? 'UNSET';
            const showVariants  = showsVariantEditor(l.category) && maint;
            const specialSurface = specialOrderSurface({
              category: l.category ?? '',
              hasItemCode: Boolean(l.itemCode),
              pickedSpecialCount: 0,
            });

            return (
              <div
                key={l.rid}
                style={{
                  background: 'var(--c-paper)',
                  border: '1px solid var(--line)',
                  borderRadius: 'var(--radius-lg)',
                  padding: 'var(--space-4)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 'var(--space-3)',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 'var(--space-3)' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)' }}>
                    <span style={{
                      fontFamily: 'var(--font-button)',
                      fontSize: 'var(--fs-12)',
                      fontWeight: 700,
                      letterSpacing: '0.10em',
                      color: 'var(--fg-muted)',
                    }}>
                      LINE {idx + 1}
                    </span>
                    {l.category && (
                      <span style={{
                        fontFamily: 'var(--font-button)',
                        fontSize: 'var(--fs-11)',
                        fontWeight: 700,
                        letterSpacing: '0.10em',
                        padding: '2px 8px',
                        borderRadius: 'var(--radius-pill)',
                        background: 'rgba(166, 71, 30, 0.12)',
                        color: 'var(--c-burnt)',
                      }}>
                        {categoryLabel}
                      </span>
                    )}
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-3)' }}>
                    <span className={styles.previewPrice}>{fmtRm(lineTotalSen, currency)}</span>
                    <button
                      type="button"
                      onClick={() => dropLine(l.rid)}
                      title="Remove line"
                      style={{
                        background: 'transparent',
                        border: 'none',
                        cursor: 'pointer',
                        color: 'var(--c-festive-b, var(--c-festive-b))',
                        padding: 4,
                        display: 'inline-flex',
                      }}
                    >
                      <Trash2 {...ICON} />
                    </button>
                  </div>
                </div>

                <div className={styles.formGrid2}>
                  <label className={styles.field}>
                    <span className={styles.fieldLabel}>Item Code (Internal)</span>
                    <input
                      type="text"
                      list={`bindings-${l.rid}`}
                      value={l.itemCode}
                      onChange={(e) => {
                        const code = e.target.value;
                        const match = supplierId
                          ? bindings.find((b) => b.item_code === code)
                          : undefined;
                        if (match) { pickBinding(l.rid, match); return; }
                        const sku = (allSkus.data ?? []).find((p) => p.code === code);
                        setLine(l.rid, {
                          itemCode: code,
                          materialName: sku?.name ?? l.materialName,
                          bindingId: undefined,
                          category: sku?.category.toLowerCase() ?? categoryForCode(code),
                        });
                        if (!supplierId) setPendingItemPick(code ? { rid: l.rid, code } : null);
                      }}
                      placeholder="Type or pick our internal SKU…"
                      className={styles.fieldInput}
                      style={{ fontFamily: 'var(--font-mono)' }}
                    />
                    <datalist id={`bindings-${l.rid}`}>
                      {supplierId && bindings.length > 0
                        ? sortByText(bindings).map((b) => (
                            <option key={b.id} value={b.item_code}>
                              {b.material_name} · {b.supplier_sku} · {fmtRm(b.unit_price_sen, b.currency)}
                            </option>
                          ))
                        : sortByText(allSkus.data ?? []).map((p) => (
                            <option key={p.id} value={p.code}>
                              {p.name} · {mfgCategoryLabel(p.category)}
                            </option>
                          ))
                      }
                    </datalist>
                  </label>
                  <label className={styles.field}>
                    <span className={styles.fieldLabel}>Supplier SKU</span>
                    <input
                      type="text"
                      list={`supplier-skus-${l.rid}`}
                      value={l.supplierSku ?? ''}
                      onChange={(e) => {
                        const sku = e.target.value;
                        if (supplierId) {
                          const match = bindings.find((b) => b.supplier_sku === sku);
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
                      className={styles.fieldInput}
                      style={{ fontFamily: 'var(--font-mono)' }}
                    />
                    <datalist id={`supplier-skus-${l.rid}`}>
                      {supplierId && sortByText(bindings).map((b) => (
                        <option key={b.id} value={b.supplier_sku || ''}>
                          {b.item_code} · {b.material_name} · {fmtRm(b.unit_price_sen, b.currency)}
                        </option>
                      ))}
                    </datalist>
                  </label>
                </div>

                <label className={styles.field}>
                  <span className={styles.fieldLabel}>Description</span>
                  <input
                    type="text"
                    value={l.materialName}
                    onChange={(e) => setLine(l.rid, { materialName: e.target.value })}
                    placeholder="(auto-filled if bound — editable for one-off purchases)"
                    className={styles.fieldInput}
                  />
                </label>

                <label className={styles.field}>
                  <span className={styles.fieldLabel}>Remarks</span>
                  <input
                    type="text"
                    value={l.notes ?? ''}
                    onChange={(e) => setLine(l.rid, { notes: e.target.value })}
                    placeholder="Type remarks…"
                    className={styles.fieldInput}
                  />
                </label>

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
                      {mfgCategoryLabel(l.category)} Variants
                    </div>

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

                <div className={styles.formGrid4} style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(110px, 1fr))' }}>
                  <label className={styles.field}>
                    <span className={styles.fieldLabel}>Qty</span>
                    <NumberInput
                      value={l.qty}
                      sign="unsigned"
                      decimal={false}
                      onValueChange={(n) => setLine(l.rid, { qty: n ?? 0 })}
                      className={styles.fieldInput}
                      style={{ textAlign: 'right' }}
                    />
                  </label>
                  <label className={styles.field}>
                    <span className={styles.fieldLabel}>Unit Price ({currency})</span>
                    {/* MoneyInput — free typing, no mid-keystroke reformat
                        (Commander "500→5" fix). Phase 3 — manual edit wins:
                        flag priceTouched so supplier-price auto-fill stops
                        overwriting this line. */}
                    <MoneyInput
                      bare
                      valueSen={l.unitPriceSen}
                      onCommit={(sen) => setLine(l.rid, { unitPriceSen: sen ?? 0, priceTouched: true })}
                      inputClassName={styles.fieldInput}
                      selectOnFocus
                    />
                  </label>
                  <label className={styles.field}>
                    <span className={styles.fieldLabel}>Discount ({currency})</span>
                    <DiscountInput
                      bare
                      valueSen={l.discountSen ?? 0}
                      baseSen={l.qty * l.unitPriceSen}
                      onCommit={(sen) => setLine(l.rid, { discountSen: sen ?? 0 })}
                      inputClassName={styles.fieldInput}
                      selectOnFocus
                      currency={currency}
                    />
                  </label>
                  <label className={styles.field}>
                    <span className={styles.fieldLabel}>Delivery Date</span>
                    <DateField
                      fullWidth
                      value={l.deliveryDate ?? ''}
                      onChange={(iso) => setLine(l.rid, { deliveryDate: iso })}
                      className={styles.fieldInput}
                    />
                  </label>
                  <label className={styles.field}>
                    <span className={styles.fieldLabel}>Ship-to Location</span>
                    <select
                      value={l.warehouseId ?? ''}
                      onChange={(e) => setLine(l.rid, { warehouseId: e.target.value })}
                      className={styles.fieldInput}
                    >
                      <option value="">— Inherit Purchase Location —</option>
                      {sortByText(warehouses.data ?? []).map((w) => (
                        <option key={w.id} value={w.id}>{w.code}</option>
                      ))}
                    </select>
                  </label>
                </div>
              </div>
            );
          })}

          <AddLineButton variant="block" onClick={addLine} />
        </div>
      </section>

      <div className="lg:pr-32" style={{ display: 'flex', justifyContent: 'flex-end' }}>
        <section className={styles.card} style={{ maxWidth: 360, width: '100%' }}>
          <div className={styles.cardBody}>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 'var(--fs-14)', marginBottom: 'var(--space-2)' }}>
              <span>Subtotal</span>
              <span style={{ fontFamily: 'var(--font-mono)' }}>{fmtRm(subtotalSen, currency)}</span>
            </div>
            <div style={{
              display: 'flex',
              justifyContent: 'space-between',
              fontSize: 'var(--fs-16)',
              fontWeight: 700,
              borderTop: '1px solid var(--line)',
              paddingTop: 'var(--space-2)',
            }}>
              <span>Total</span>
              <span style={{ fontFamily: 'var(--font-mono)' }}>{fmtRm(subtotalSen, currency)}</span>
            </div>
          </div>
        </section>
      </div>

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
