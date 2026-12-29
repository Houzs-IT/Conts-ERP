// ----------------------------------------------------------------------------
// PurchaseOrderNew — full-page Create PO at /scm/purchase-orders/new (PR #97).
//
// Commander 2026-05-26 (AutoCount parity): "Create PO 也要像这样子啊". The
// old side-drawer is gone — replaced with a single full-page form that
// mirrors AutoCount's "New Purchase Order" window: 2-col header above an
// inline-editable items table.
//
// PR #103 — Layout fix: original landed using class names that don't exist
// on SalesOrderDetail.module.css (header / titleRow / cardHeadRow / itemsTable).
// CSS modules silently return undefined for missing keys, so half the page
// fell back to default block layout. Switched to the real class names
// (headerRow / titleBlock / cardHeader / cardBody / table / formGrid2) and
// dropped the inline `grid-template-columns` in favour of formGrid2 + a
// dedicated `.itemsGrid` table column setup.
// ----------------------------------------------------------------------------

import { pickableBindings } from '../../vendor/scm/lib/pickable-bindings';
import { todayMyt } from '../../vendor/scm/lib/dates';
import { memo, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
// HOUZS VENDOR — Link lives on 'react-router-dom' in react-router v6 (the
// version Houzs ships). Only the import specifier changed.
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Save, X, ArrowRightLeft, Plus, ChevronsDownUp, ChevronsUpDown, Package } from 'lucide-react';
import { PackagePickerDialog } from '../renovation/renovationPackagePick';
import { expandPackage, type ExpandedPackage, type PackageHit } from '../../lib/renovation/renovationPackagesApi';
import { describePackageItems, groupPackageLinesByMainSupplier, packageLinesForSupplier, type PackageSupplierGroup } from './poPackageLines';
import { PoPackageSupplierDialog } from './PoPackageSupplierDialog';
import { AddLineButton } from '../../vendor/scm/components/AddLineButton';
import { ItemPickerDialog, type ItemPickerRow } from '../../vendor/scm/components/ItemPickerDialog';
import { SkuSearchPickerDialog } from '../../vendor/scm/components/SkuSearchPickerDialog';
import { useDebouncedValue } from '../../vendor/scm/lib/hooks';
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
import {
  useMfgProducts, useMfgProductsByCodes, useMfgProductCount, useSupplierSkus, useFetchSupplierSkus, useMaintenanceConfig, useSpecialAddons, mfgCategoryLabel,
  type MfgProductRow,
} from '../../vendor/scm/lib/mfg-products-queries';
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
import { PO_LINE_CONTROL, PO_LINE_IDENTITY_GRID, PO_LINE_PRICING_GRID, PO_LINE_REMARK_CONTROL, PoLineCardBody, PoLineCardFrame, PoLineCategoryBadge, PoLineField, PoLineFieldLabel, PoLineHeader, PoLineRemoveButton } from '../../vendor/scm/components/PoLineCardShell';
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
import { GrowingTextarea } from '../../vendor/scm/components/GrowingTextarea';
import { userErrorText } from '../../lib/error-sentences';

const ICON    = { size: 16, strokeWidth: 1.75 } as const;
const SM_ICON = { size: 14, strokeWidth: 1.75 } as const;

const fmtRm = (centi: number | null | undefined, currency = 'MYR'): string => {
  const v = centi ?? 0;
  return fmtMoneySen(v, currency);
};

/** Per-line draft row. PR #97 — materialKind uses the schema's lowercase
    enum ('mfg_product' | 'fabric' | 'raw') so the POST body lines up with
    apps/api/src/routes/mfg-purchase-orders.ts §VALID_KINDS.
    PR #126 — Commander 2026-05-26: "Item Code 需要显示两行（internal +
    supplier code）+ description 也要显示两行 + 根据 category 带出变体属性".
    `category` is set when an SKU is picked; drives which variant editor
    unfolds beneath the line. `variants` JSON ships to API as part of
    NewPoItem.variants — already supported by the API §POST handler. */
type DraftLine = {
  rid: string;
  bindingId?: string;
  materialKind: MaterialKind;
  itemCode: string;
  materialName: string;
  /** Per-line free text — scm.purchase_order_items.notes, the PO twin of the
      SO line's `remark` (owner 2026-09-04: 「SO line 和 PO line 的 remarks」).
      NOT on the AutoCount write-back path, unlike description2. */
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
  /* Mig 0026 — supplier-revised per-line delivery dates (optional). The
     supplier pushes the date back; effective = MAX over non-null of
     [deliveryDate, date2, date3, date4]. */
  supplierDeliveryDate2?: string;
  supplierDeliveryDate3?: string;
  supplierDeliveryDate4?: string;
  warehouseId?: string;
  /* PR #126 — set when itemCode matches an mfg_product so the row knows
     which variant editor to render (sofa / bedframe / mattress). Lowercase
     to match SoLineCard's itemGroup convention. */
  category?: string;
  /** PR #126 — variant payload (fabric / color / design / total height /
      seat / leg / size depending on category). Shipped to API as
      NewPoItem.variants. */
  variants: Record<string, unknown>;
  /** Phase 3 (2026-05-29) — true once the operator types into Unit Price.
      A manual override always wins: auto-pricing from the supplier price
      table + maintenance surcharges stops touching this line's cost. */
  priceTouched?: boolean;
  /** Commander 2026-05-29 (BUG 1) — the source SO line this PO line came from
      (set only when added via "From SO"). Threaded through the create payload
      so the API increments mfg_sales_order_items.po_qty_picked, which drops the
      line from the From-SO picker. NULL for manual / one-off PO lines. */
  soItemId?: string | null;
  /** Conts — the options the source SO line carried, so the confirm gate asks for no more (conts/flowRules.ts). */
  soVariants?: Record<string, unknown>;
  soSourceLabel?: string;
  /** Conts — the project of the sales order or production order this line was picked from (conts/poProject.ts). */
  project?: LineProject | null;
  /** Conts — the project chosen on the line; null follows the PO's. A line whose order brings one keeps that. */
  projectId?: number | null;
  /** Conts — the production order raw material this line buys (Transfer from Production Order). Saved on the PO line. */
  productionMaterialId?: string | null;
  /** Conts — the material's main supplier code when it came from Transfer from Production Order; such a line follows it. */
  mainSupplierCode?: string | null;
};

/* One picked line handed over by a From-SO or From-Production picker (renovation-po-from-production.ts). */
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

const NO_FABRICS: FabricTrackingRow[] = [];

/* One line card, drawn again only when a value in `deps` changes (typing in one line of a long PO drew every line).
   `deps` must name everything the card reads from the form besides its setters; a value left out shows stale there. */
const PoLineMemo = memo(
  ({ render }: { deps: readonly unknown[]; render: () => ReactNode }) => render(),
  (before, after) => before.deps.length === after.deps.length && before.deps.every((dep, i) => Object.is(dep, after.deps[i])),
);

type ItemPickerTarget = { mode: 'add' } | { mode: 'replace'; rid: string };
type PackageLineOf = ExpandedPackage['sections'][number]['lines'][number];

export const PurchaseOrderNew = () => {
  const navigate = useNavigate();
  const create   = useCreatePurchaseOrder();
  /* One key for the one PO this page is open to raise (lib/idempotency.ts).
     Route-level form, navigates to the PO detail on success, so the MOUNT is
     exactly one PO: stable across re-renders (lazy init) and across a re-press
     after a stalled submit — which is the point, since a duplicate PO orders and
     pays for the same goods twice from a real supplier — and fresh on remount. */
  /* Bound to the form's CONTENT as well (lib/idempotency.ts, createContentBoundKey): the same form re-pressed replays,
     a form corrected after a refusal is a new request (owner, 19 Nov 2026: a refused save followed by an edit answered
     "an earlier submission with different details already finished"). */
  const poKeys   = useContentBoundIdempotencyKey();
  const bindSupplier = useCreateBinding();
  const fetchSupplierDetail = useFetchSupplierDetail();
  const notify   = useNotify();

  // ── Header state ────────────────────────────────────────────────────
  const [supplierId, setSupplierId]   = useState<string>('');
  const [poDate, setPoDate]           = useState<string>(() => todayMyt());
  const [expectedAt, setExpectedAt]   = useState<string>('');
  // CONTS-0138: the delivery date is not known yet. Saved as ASAP, with no date.
  const [expectedAsap, setExpectedAsap] = useState(false);
  /* Mig 0026 — supplier-revised header delivery dates. Fan down to lines that
     don't carry their own revised date. */
  const [supplierDeliveryDate2, setSupplierDeliveryDate2] = useState<string>('');
  const [supplierDeliveryDate3, setSupplierDeliveryDate3] = useState<string>('');
  const [supplierDeliveryDate4, setSupplierDeliveryDate4] = useState<string>('');
  const [purchaseLocationId, setPurchaseLocationId] = useState<string>('');
  const [notes, setNotes]             = useState<string>('');
  /* Conts — the project this PO is for, unless its lines bring one (chew, 16 Dec 2026: a manual PO can be linked to a
     project; before, only one issued from a petty cash receipt could). */
  const [projectId, setProjectId]     = useState<number | null>(null);

  // ── Items state ─────────────────────────────────────────────────────
  const [lines, setLines] = useState<DraftLine[]>([]);
  const linesProject = projectFromLines(lines);
  const [collapsedRids, setCollapsedRids] = useState<ReadonlySet<string>>(() => new Set());

  /* Commander 2026-05-29 (BUG 2) — in-app result dialog. Used to surface the
     "一张 PO 只能一个 supplier" guard when From-SO picks belong to a different
     supplier than the one this PO is already bound to. */
  const [dialog, setDialog] = useState<{ title: string; body: string } | null>(null);


  // ── Data ────────────────────────────────────────────────────────────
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

  // PR #114 — Commander 2026-05-26: "逻辑上应该可以让我选 Item，选好之后
  // Supplier 的范围再缩小到目前供货这个 Item 的几个供应商". Item-first
  // picking — item input is enabled even when supplier is unset; the
  // datalist falls back to the full mfg_products list when no supplier is
  // picked. Picking an item triggers a reverse lookup against the
  // existing GET /suppliers/material/:kind/:code endpoint. Outcome:
  //   1 binding   → auto-set supplier + pull the binding's price/SKU
  //   N bindings  → show a hint banner so commander picks above
  //   0 bindings  → one-off purchase, commander enters everything manually
  /* This screen used to hold the whole SKU list for all of that (27 Dec 2026: 18,000 SKUs read 1,000 at a time kept
     "Add items" greyed out). It now asks for three small things: the chosen supplier's own SKUs, the SKUs already on
     the lines, and, in the item window, what matches the typed text. Only ACTIVE SKUs answer, as in the whole list. */
  const supplierSkus = useSupplierSkus(supplierId || null);
  const fetchSupplierSkus = useFetchSupplierSkus();
  const supplierSkuRows = supplierId ? supplierSkus.data : undefined;
  const pickable = useMemo(() => pickableBindings(bindings, supplierSkuRows ?? []), [bindings, supplierSkuRows]);
  const supplierSkuByCode = useMemo(() => new Map((supplierSkuRows ?? []).map((p) => [p.code, p])), [supplierSkuRows]);
  const lineCodesNow = [...new Set(lines.map((l) => l.itemCode.trim()).filter(Boolean))].sort().join('\n');
  const lineCodesAsked = useDebouncedValue(lineCodesNow, 250);
  const lineSkus = useMfgProductsByCodes(useMemo(() => (lineCodesAsked ? lineCodesAsked.split('\n') : []), [lineCodesAsked]));
  // A SKU picked in the item window is known at once, before the lines' own read answers.
  const [pickedSkus, setPickedSkus] = useState<ReadonlyMap<string, MfgProductRow>>(() => new Map());
  const skuOf = (code: string): MfgProductRow | undefined => lineSkus.byCode.get(code) ?? supplierSkuByCode.get(code) ?? pickedSkus.get(code);
  const isReadingLineSkus = lineCodesNow !== lineCodesAsked || lineSkus.isFetching;
  // One list for every line's Supplier SKU box: a copy sorted and drawn per line made each keystroke cost lines x SKUs.
  const supplierSkuOptions = useMemo(() => sortByText(pickable).map((b) => (
    <option key={b.id} value={b.supplier_sku || ''}>
      {b.item_code} · {b.material_name} · {fmtRm(b.unit_price_sen, b.currency)}
    </option>
  )), [pickable]);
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
  const fabrics = useFabricTrackings().data ?? NO_FABRICS;
  const curtainFabricOptions = (selectedCode: string): FabricTrackingRow[] =>
    fabrics.filter((fabric) => fabric.is_active !== false || fabric.fabric_code === selectedCode)
      .sort((a, b) => byText(fabricOptionLabel(a), fabricOptionLabel(b)));

  // Special Orders pool from special_addons (Backend↔POS parity, Loo
  // 2026-06-08), filtered by category. The FULL rows feed the shared
  // SpecialOrders block (owner 2026-07-20 unification) so the PO renders the
  // SAME checkbox + choices + Custom/other editor as the SO and shows the human
  // label, not the raw code.
  const specialAddonsQ = useSpecialAddons();
  const specialsPools = useMemo(() => {
    const rows = (specialAddonsQ.data ?? [])
      .filter((r) => r.active)
      .slice()
      .sort((a, b) => a.sortOrder - b.sortOrder || (a.code ?? '').localeCompare(b.code ?? ''));
    const pick = (cat: string) => rows.filter((r) => r.categories.includes(cat));
    return { bedframe: pick('BEDFRAME'), sofa: pick('SOFA') };
  }, [specialAddonsQ.data]);

  /* PR #126 — Helper: look up an mfg_product by code → returns its category
     (lowercased). Used by both supplier-first and item-first flows to tag
     the line with which variant editor to show. */
  const categoryForCode = (code: string): string | undefined => skuOf(code)?.category.toLowerCase();
  /* A line whose SKU had not been read when it arrived takes the SKU's category once it is: the category decides the
     options shown and, at receipt, which stock the goods land in. */
  useEffect(() => {
    setLines((prev) => {
      const next = prev.map((l) => {
        if (l.category || !l.itemCode) return l;
        const category = categoryForCode(l.itemCode);
        return category ? { ...l, category } : l;
      });
      return next.some((l, i) => l !== prev[i]) ? next : prev;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- categoryForCode reads the three maps below
  }, [lineSkus.byCode, supplierSkuByCode, pickedSkus]);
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
    // Conts (owner, 22 Oct 2026): picking a SKU must fill its supplier and cost, so with several suppliers the one
    // marked main supplier is adopted; the banner stays only when none (or more than one) is main.
    const mains = matches.filter((m) => m.is_main_supplier);
    const b = matches.length === 1 ? matches[0] : mains.length === 1 ? mains[0] : undefined;
    if (b) {
      // One supplier (or one main supplier) binds this — adopt it + autofill the line.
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

  // Item-first companion effect — once supplier resolves (commander clicked a
  // hint banner link, or picked manually after typing an item), backfill any
  // line whose itemCode matches a binding but lacks a bindingId. Mirrors
  // pickBinding without forcing commander to re-type the code.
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
    // Banner has done its job once a supplier is chosen.
    setPendingItemPick(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- categoryForCode is a stable code→category lookup, not a reactive trigger
  }, [supplierId, bindings]);

  // PR #115 — Commander 2026-05-26: "Purchase Location 已经换了，可是下面的
  // Warehouse 还没换". Header values fan out to all lines whenever they
  // change — commander can still override any single line afterwards, but
  // a fresh header change will overwrite again (matches AutoCount: header
  // is the source of truth, lines inherit until explicitly diverged).
  // Same pattern for Expected Delivery → per-line Delivery Date.
  useEffect(() => {
    if (!purchaseLocationId) return;
    setLines((prev) => prev.map((l) => ({ ...l, warehouseId: purchaseLocationId })));
  }, [purchaseLocationId]);
  useEffect(() => {
    if (!expectedAt) return;
    setLines((prev) => prev.map((l) => ({ ...l, deliveryDate: expectedAt })));
  }, [expectedAt]);

  /* "From SO" → add the picked SO lines into THIS form (Commander 2026-05-29).
     A PO is one supplier, so adopt the picks' main supplier; the binding /
     price backfill effects above then fill each line's supplier SKU + cost.

     Commander 2026-05-29 (BUG 2) — a PO is ONE supplier. The picker greys out
     other suppliers within a session, but the form may already be bound to a
     supplier (a creditor was chosen, or earlier From-SO picks set one) before a
     SECOND From-SO trip brings back a DIFFERENT supplier's lines. Guard here:
     resolve the form's current supplier, and only append picks that match it.
     If the form has no supplier yet, adopt the picks' supplier (old behaviour).
     Mismatched picks are dropped and surfaced via the result dialog. */
  const applyFromSo = (picks: FormPick[]) => {
    if (picks.length === 0) return;

    // The supplier CODE the form is already bound to (if any): explicit creditor
    // wins; else fall back to the first existing non-empty line's resolved
    // binding supplier code.
    const formSupplierCode = (() => {
      if (supplierId) {
        return (suppliers.data ?? []).find((s) => s.id === supplierId)?.code ?? null;
      }
      const existing = lines.find((l) => l.itemCode.trim());
      if (!existing) return null;
      const b = existing.bindingId
        ? bindings.find((x) => x.id === existing.bindingId)
        : bindings.find((x) => x.item_code === existing.itemCode);
      // bindings only resolve once a supplierId is set, so this is mostly a
      // no-op when supplierId is empty — the explicit-creditor branch above is
      // the real guard. Returned for completeness.
      return b ? (suppliers.data ?? []).find((s) => s.id === b.supplier_id)?.code ?? null : null;
    })();

    // The picks' bound supplier — first pick that HAS a main supplier.
    const picksSupplierCode = picks.find((p) => p.mainSupplierCode)?.mainSupplierCode ?? null;

    if (formSupplierCode && picksSupplierCode && picksSupplierCode !== formSupplierCode) {
      // Whole batch belongs to a different supplier — reject all, tell the user.
      setDialog({
        title: 'One supplier per PO',
        body: `These Sales Order lines belong to supplier ${picksSupplierCode}, but this PO is already bound to ${formSupplierCode}. Clear this PO first, or start a new PO to convert them.`,
      });
      return;
    }

    // When the form is already bound, only keep picks that match (or are unbound
    // — they ride as one-off lines under the current creditor). Drop the rest.
    const keep = formSupplierCode
      ? picks.filter((p) => !p.mainSupplierCode || p.mainSupplierCode === formSupplierCode)
      : picks;
    const dropped = picks.length - keep.length;

    // No supplier yet → adopt the picks' supplier (old behaviour); the binding /
    // price backfill effects then fill each line's supplier SKU + cost.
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
      /* THE PICK'S OWN CATEGORY, not a re-derivation of it. `OutstandingSoItem
         .itemGroup` is the SO LINE's stored item_group, served by
         /mfg-purchase-orders/outstanding-so-items — the picker even renders it
         as the Category chip on the row the operator just ticked.

         This line used to throw that away and ask `categoryForCode`, which
         searches the LOADED SKU list; a code that list does not hold answers
         `undefined`, and the whole chain then runs on a category the system
         already knew:

           PO line item_group = null
             -> GRN inherits null (grns.ts:1897 copies the PO line)
               -> computeVariantKey(null, {fabric, seat}) = ''   <- sofa attrs
                  are only composed for a sofa/bedframe group
                 -> the receipt's stock lands in the UNCLASSIFIED bucket

         The goods are then in the warehouse, at the right value, and NO sofa
         order can ever see them: the DO looks for
         `fabriccode=…|seatheight=…|legheight=…` and finds the empty bucket.
         Owner 2026-08-22, on a receipt made minutes earlier: "我不是收货了吗？
         为什么是show PO outstanding？". Reproduced end-to-end on HC-SO-2608-004
         -> HC-PO-2608-003 -> HC-GRN-2608-003: stock 2, available 0, the
         Inventory row reading "Standard".

         Every OTHER conversion picker in this repo already carries the group
         through — the mobile wizard has a test that says so by name. This hop
         was the only one that guessed. */
      category: p.itemGroup || categoryForCode(p.itemCode),
      deliveryDate: p.lineDeliveryDate ?? p.deliveryDate ?? undefined,
      // The SO line remark rides onto the PO line, which the PO PDF prints as "Remark:".
      notes: p.remark ?? '',
      // Commander 2026-05-29 (BUG 1) — remember the source SO line so the
      // create call can increment its po_qty_picked (drops it from the picker).
      soItemId: p.soItemId,
      soVariants: p.soItemId ? ((p.variants ?? {}) as Record<string, unknown>) : undefined,
      soSourceLabel: p.soItemId ? [p.soDocNo, p.projectName?.trim() || p.projectCode?.trim()].filter(Boolean).join(' · ') : undefined,
      project: lineProjectOf(p),
      productionMaterialId: p.productionMaterialId ?? null,
      mainSupplierCode: p.productionMaterialId ? p.mainSupplierCode ?? null : null,
    }));
    // Replace the initial blank line if the form is still empty; else append.
    setLines((prev) => (prev.some((l) => l.itemCode.trim()) ? [...prev, ...mapped] : mapped));

    /* Commander 2026-05-29 — carry the SO's header context onto the PO so the
       buyer doesn't re-key it: "为什么 convert 进来不会把 SO 的 Purchase
       Location 跟 Delivery Date 带过来呢？SO 的 Delivery Date 就等于我们的
       Expected Delivery Date". Use functional setState with `cur ||` so an
       already-set value (e.g. restored draft) wins; otherwise adopt the SO's.
         · Expected Delivery ← SO line delivery date (else SO header date)
         · Purchase Location ← SO sales_location (a warehouse CODE) resolved to
           the matching warehouse id in the Purchase Location dropdown. */
    const firstDelivery = keep.map((p) => p.lineDeliveryDate ?? p.deliveryDate).find(Boolean) ?? null;
    if (firstDelivery) setExpectedAt((cur) => cur || firstDelivery);
    const firstLoc = keep.map((p) => p.salesLocation).find(Boolean) ?? null;
    if (firstLoc) {
      const wh = (warehouses.data ?? []).find((w) => w.code === firstLoc || w.name === firstLoc);
      if (wh) setPurchaseLocationId((cur) => cur || wh.id);
    }

    // If some (but not all) picks were a supplier mismatch, tell the user what
    // was skipped so the omission isn't silent.
    if (dropped > 0) {
      setDialog({
        title: 'Some lines skipped',
        body: `Added ${keep.length} line(s) for supplier ${formSupplierCode}. The other ${dropped} line(s) belong to different suppliers and were skipped — one supplier per PO.`,
      });
    }
  };

  /* Commander 2026-05-29 — when the From-SO grid hands back a selection, it
     stashes the picked rows in sessionStorage and returns here. Apply them once
     suppliers have loaded (so the creditor can resolve), then clear.

     Commander 2026-05-29 (fix) — clicking "From SO" NAVIGATES away, which
     unmounts this form and wipes the lines you already added. So before
     leaving we stash the whole draft (header + lines) under `poNewDraft`; on
     return we RESTORE that draft first, then applyFromSo APPENDS the new picks
     to it (instead of the old behaviour where the remounted form started blank
     and the picks replaced everything). The draft is only consumed when picks
     are actually present; a stale draft (user cancelled the picker) is dropped
     on the next New-PO mount. */
  const appliedFromSoRef = useRef(false);
  useEffect(() => {
    if (appliedFromSoRef.current || suppliers.isLoading) return;
    const pickedRows = readScmHandoff<Array<OutstandingSoItem & { _pickQty?: number }>>('poFromSoPicks');
    /* Commander 2026-05-30 — restore the stashed draft REGARDLESS of whether
       picks came back. If the operator hit Cancel on the picker, picks are
       absent but they STILL want their in-progress lines/header back — losing
       the draft on Cancel was the original complaint. The draft is cleared
       once it's been read so a fresh /new visit (no draft) starts blank. */
    const draft = readScmHandoff<{
      supplierId?: string; poDate?: string; expectedAt?: string; expectedAsap?: boolean;
      purchaseLocationId?: string; projectId?: number | null; notes?: string; lines?: DraftLine[];
    }>('poNewDraft');
    removeScmHandoff('poNewDraft');

    appliedFromSoRef.current = true;
    try {
      // Restore the prior draft (header + lines) FIRST so any picks append.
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
  /* Issue PO from a petty cash receipt (finance, 11 Dec 2026): the float page hands the receipt over; its supplier (when
     it named one), a note, and a line per receipt line with its description and amount. Finance picks each line's
     product. Once saved, the receipt names the PO. */
  const fromReceipt = searchParams.get('fromReceipt');
  const receiptApplied = useRef(false);
  /* Auto-fill (finance, 11 Dec 2026): the PO date and delivery date are the receipt's date (the goods are already
     bought), the purchase location is the one last used for this float, the creditor is matched by the shop's name,
     and each line's product by its description (receiptPoAutofill: only a clear match, else left blank). */
  const receiptFloatId = useRef<string | null>(null);
  const [receiptVendor, setReceiptVendor] = useState<string | null>(null);
  const [creditorChecked, setCreditorChecked] = useState(false);
  /* A shop not yet in the creditor list (finance, 11 Dec 2026: "if the supplier is not added in supplier list, can
     help add automatically?"): one click adds it under its own name, coded and filed like any new creditor (the next
     code, trade creditors control), and picks it. Not on arrival, so a PO opened and then cancelled leaves no
     creditor behind. */
  const [newShop, setNewShop] = useState<{ name: string; receiptNo: string } | null>(null);
  /* The receipt's project (finance, 14 Dec 2026: "the purchase order is not linked to projects"): the PO's when every line
     names the same one, else each line has its own (chew, 16 Dec 2026). */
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
  /* Two ways (finance, 11 Dec 2026: "can also search for the item codes like 2 way? cause i doubt the creditors from
     the petty cash are existing creditors"): first the creditor's own products (with its price link), then the whole
     SKU Master, since item codes are company-wide and a petty cash shop often has no products linked. Waits until the
     creditor is settled, so a creditor's own product is preferred over a look-alike in the master. */
  const creditorSettled = creditorChecked && (!supplierId || (!supplierDetail.isLoading && !supplierSkus.isLoading));
  /* Matching a receipt line to a product reads every name, so this one flow still loads the whole list. */
  const receiptSkus = useMfgProducts({ enabled: Boolean(fromReceipt) });
  useEffect(() => {
    if (!fromReceipt || !creditorSettled || !receiptSkus.data) return;
    const skus = receiptSkus.data;
    setLines((prev) => prev.map((l) => {
      if (l.itemCode || !l.notes) return l;
      const b = matchBinding(l.notes, pickable);
      if (b) return { ...l, bindingId: b.id, materialKind: b.material_kind, itemCode: b.item_code, materialName: b.material_name, supplierSku: b.supplier_sku, category: categoryForCode(b.item_code) ?? l.category };
      const p = matchProduct(l.notes, skus);
      if (p) return { ...l, materialKind: 'mfg_product', itemCode: p.code, materialName: p.name, category: p.category.toLowerCase() };
      return l;
    }));
  // eslint-disable-next-line react-hooks/exhaustive-deps -- categoryForCode is a stable code→category lookup, not a reactive trigger
  }, [fromReceipt, creditorSettled, pickable, receiptSkus.data]);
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

  /* Persist the in-progress draft, then go to the full-page From-SO picker.
     Restored on return (see the effect above) so the picked lines APPEND to
     what's already here instead of resetting the form. */
  const goToFromSo = () => {
    if (!writeScmHandoff('poNewDraft', {
      supplierId, poDate, expectedAt, expectedAsap, purchaseLocationId, projectId, notes, lines,
    })) {
      notify({ title: 'Unable to continue', body: 'This browser could not safely store the current Purchase Order draft. Nothing was discarded; free some browser storage and try again.', tone: 'error' });
      return;
    }
    navigate('/scm/purchase-orders/from-so');
  };

  /* Phase 3 (2026-05-29) — Resolve the fabric tier for a line from the
     `fabrics` list by the line's `variants.fabricCode`, split per category
     (sofa → sofa_price_tier, bedframe → bedframe_price_tier), mirroring
     SoLineCard. Returns null for non-tiered categories or when no fabric /
     tier is set → the cost engine then defaults to P2. */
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

  /* Phase 3 (2026-05-29) — Auto-fill a PO line's unit COST from the SUPPLIER's
     own price table (binding.price_matrix) + that supplier's maintenance
     surcharges, instead of the flat binding.unit_price_sen. Falls back to
     the flat binding price when there's no binding / matrix / maint, and is a
     no-op (returns the line's current cost) when the operator has manually
     overridden the price (priceTouched). Combos are OUT OF SCOPE this phase —
     PO lines are per-SKU, so there's no combo override here. */
  const recomputeLineCost = (line: DraftLine): number => {
    // Find the line's binding: by id when known, else by item_code.
    const binding = line.bindingId
      ? bindings.find((b) => b.id === line.bindingId)
      : bindings.find((b) => b.item_code === line.itemCode);
    if (!binding) return line.unitPriceSen;
    // No maint config loaded yet (or none seeded) → don't crash / zero out;
    // computeMfgPoUnitCost still returns the matrix/flat base with no
    // surcharges, which is the right fallback.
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
        // Sofa seat SIZE lives on variants.seatHeight; sofa leg height is the
        // same variants.legHeight field (the editor only renders one leg input).
        seatSize:       category === 'SOFA' ? (v.seatHeight as string | undefined) ?? null : null,
        divanHeight:    (v.divanHeight as string | undefined) ?? null,
        legHeight:      category === 'BEDFRAME' ? (v.legHeight as string | undefined) ?? null : null,
        sofaLegHeight:  category === 'SOFA' ? (v.legHeight as string | undefined) ?? null : null,
        // Bedframe Total Heights surcharge — Commander 2026-05-29: picking a
        // total height now re-prices the line (engine reads totalHeights).
        totalHeight:    (v.totalHeight as string | undefined) ?? null,
        specials,
      },
      maint,
    );
    return breakdown.unitPriceSen;
  };

  // ── Helpers ─────────────────────────────────────────────────────────
  const setLine  = (rid: string, patch: Partial<DraftLine>) =>
    setLines((prev) => prev.map((l) => (l.rid === rid ? { ...l, ...patch } : l)));
  /* Conts — the qty, price, discount and Total boxes: a typed total works the price out (conts/poLineTotal.ts). */
  const priceLine = (rid: string, patch: Partial<DraftLine>) =>
    setLines((prev) => prev.map((l) => (l.rid === rid ? { ...l, ...withTotal(l, patch) } : l)));
  const addLine  = () => setLines((prev) => [...prev, { ...newLine(), warehouseId: purchaseLocationId || undefined, deliveryDate: expectedAt || undefined }]);
  const dropLine = (rid: string) => setLines((prev) =>
    prev.filter((l) => l.rid !== rid),
  );

  // Lines carry the old creditor's supplier SKU and price: a different creditor keeps only the SKUs it also sells.
  const changeCreditor = async (nextSupplierId: string) => {
    if (nextSupplierId === supplierId) return;
    /* Lines from Transfer from Production Order stay: they are raw materials still to buy, so moving them to another
       creditor binds each one to it (as MRP's supplier pick does) and starts their price over. */
    const filled = lines.filter((l) => l.itemCode.trim());
    if (nextSupplierId && filled.length > 0 && filled.every((l) => l.productionMaterialId)) {
      const nextCode = (suppliers.data ?? []).find((s) => s.id === nextSupplierId)?.code ?? null;
      const followed = mainSupplierHolding(filled, nextCode);
      if (followed) {
        setDialog({
          title: 'Main supplier stays',
          body: 'These raw materials follow their main supplier ' + followed + '. Only materials with no main supplier can be bought from another supplier; change the main supplier on the item first.',
        });
        return;
      }
      const name = (suppliers.data ?? []).find((s) => s.id === nextSupplierId)?.name ?? 'this supplier';
      const proceed = await serviceConfirm({
        title: 'Change supplier?',
        body: `The ${filled.length} raw material line${filled.length === 1 ? '' : 's'} move to ${name}. Each material is bound to ${name} and its price starts over from that supplier.`,
        confirmLabel: 'Change supplier',
      });
      if (!proceed) return;
      try {
        await bindMaterialsTo(nextSupplierId, filled, (b) => bindSupplier.mutateAsync(b));
      } catch (e) {
        void notify({ title: 'Could not bind the materials', body: userErrorText(e, 'Refresh to check, then try again.'), tone: 'error' });
        return;
      }
      setLines((prev) => prev.map((l) => (l.productionMaterialId ? { ...l, bindingId: undefined, supplierSku: undefined, unitPriceSen: 0, priceTouched: false } : l)));
      setPendingItemPick(null);
      setSupplierId(nextSupplierId);
      return;
    }
    if (nextSupplierId && filled.length > 0) {
      let next: SupplierDetail;
      let nextSkus: MfgProductRow[];
      try {
        [next, nextSkus] = await Promise.all([fetchSupplierDetail(nextSupplierId), fetchSupplierSkus(nextSupplierId)]);
      } catch (e) {
        void notify({ title: 'Could not load the supplier’s items', body: userErrorText(e, 'Try again.'), tone: 'error' });
        return;
      }
      const { supplier: nextSupplier, bindings: nextBindings } = next;
      const { kept, removed } = rematchLinesToCreditor(
        lines, nextBindings, pickableBindings(nextBindings, nextSkus), nextSupplier.code,
      );
      const proceed = await serviceConfirm({
        title: 'Change supplier?',
        body: <CreditorRematchSummary creditorName={nextSupplier.name} kept={kept} removed={removed} />,
        confirmLabel: removed.length > 0 ? `Change and remove ${removed.length}` : 'Change supplier',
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
        title: nextSupplierId ? 'Change supplier?' : 'Remove supplier?',
        body: `The ${lines.length} item line${lines.length === 1 ? '' : 's'} below will be removed, because their supplier SKU and price belong to the current supplier.`,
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
  // The supplier's SKUs decide which window opens (theirs, or the whole list), so the buttons wait for them.
  const isReadingSupplierSkus = Boolean(supplierId) && (supplierDetail.isLoading || supplierSkus.isLoading);
  const skuCount = useMfgProductCount({ enabled: isItemPickerOpen && !isSupplierScoped });
  const itemPickerRows = useMemo<ItemPickerRow[]>(() => (isSupplierScoped ? sortByText(pickable).map((b) => {
    const sku = supplierSkuByCode.get(b.item_code);
    return {
      key: b.id, code: b.item_code, name: b.material_name, supplierSku: b.supplier_sku,
      categoryLabel: sku ? mfgCategoryLabel(sku.category) : 'Other',
      priceLabel: fmtRm(b.unit_price_sen, b.currency), uom: sku?.uom ?? undefined,
      itemKey: sku?.itemKey, parentCode: sku?.parentCode, parentName: sku?.parentName, size: sku?.size_label,
    };
  }) : []), [isSupplierScoped, pickable, supplierSkuByCode]);
  // No supplier chosen yet: the server searches the whole list, every supplier's SKU shown and searched.
  const catalogueRow = (p: MfgProductRow): ItemPickerRow => ({
    key: p.id, code: p.code, name: p.name, supplierSku: p.supplierSkus?.join(' · ') || undefined,
    categoryLabel: mfgCategoryLabel(p.category), uom: p.uom ?? undefined,
    priceLabel: p.mainCostSen == null ? undefined : fmtRm(p.mainCostSen, 'MYR'),
  });

  const pickedItemFields = ({ key, code }: ItemPickerRow, picked?: MfgProductRow): Partial<DraftLine> => {
    const binding = isSupplierScoped ? pickable.find((b) => b.id === key) : undefined;
    const sku = picked ?? skuOf(code);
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

  const addPickedItem = (row: ItemPickerRow, picked?: MfgProductRow) => {
    const line: DraftLine = {
      ...newLine(),
      warehouseId: purchaseLocationId || undefined,
      deliveryDate: expectedAt || undefined,
      ...pickedItemFields(row, picked),
    };
    setLines((prev) => (prev.length === 1 && !prev[0].itemCode && !prev[0].materialName ? [line] : [...prev, line]));
    // No supplier yet: the reverse lookup adopts the item's supplier, then the backfill effect fills the other lines.
    if (!supplierId) setPendingItemPick({ rid: line.rid, code: row.code });
  };

  // Qty, discount, delivery date and remarks stay; the old item's options belong to the old item.
  const replacePickedItem = (rid: string, row: ItemPickerRow, picked?: MfgProductRow) => {
    setLine(rid, { ...pickedItemFields(row, picked), variants: {} });
    if (!supplierId) setPendingItemPick({ rid, code: row.code });
  };
  const pickFromCatalogue = (p: MfgProductRow): void => {
    setPickedSkus((prev) => new Map(prev).set(p.code, p));
    const row = catalogueRow(p);
    if (itemPicker?.mode === 'replace') replacePickedItem(itemPicker.rid, row, p);
    else addPickedItem(row, p);
  };
  const [isPackagePickerOpen, setIsPackagePickerOpen] = useState(false);
  const [packageAwaitingSupplier, setPackageAwaitingSupplier] = useState<{ code: string; lines: PackageLineOf[]; groups: PackageSupplierGroup[] } | null>(null);
  const hasItemLines = lines.some((l) => l.itemCode.trim());
  const canAddPackage = isSupplierScoped || (!supplierId && !hasItemLines);
  const addPackageLinesFrom = (packageCode: string, packageLines: PackageLineOf[], supplierBindings: BindingRow[], supplierSkuList: readonly MfgProductRow[], expectedItemCodes?: ReadonlySet<string>) => {
    const { picks, skipped } = packageLinesForSupplier(packageLines, supplierBindings);
    const unexpectedSkips = expectedItemCodes ? skipped.filter((packageItem) => expectedItemCodes.has(packageItem.itemCode)) : skipped;
    const skuByCode = new Map(supplierSkuList.map((sku) => [sku.code, sku]));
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
      if (supplierId) addPackageLinesFrom(hit.code, packageLines, pickable, supplierSkuRows ?? []);
      else setPackageAwaitingSupplier({ code: hit.code, lines: packageLines, groups: groupPackageLinesByMainSupplier(packageLines) });
    } catch (e) {
      void notify({ title: `Could not add ${hit.code}`, body: userErrorText(e, 'Refresh to check, then try again.'), tone: 'error' });
    }
  };
  const addPackageForSupplier = async (chosenSupplierId: string) => {
    if (!packageAwaitingSupplier) return;
    const { code, lines: packageLines, groups } = packageAwaitingSupplier;
    const chosenItemCodes = new Set(groups.find((group) => group.supplierId === chosenSupplierId)?.items.map((packageItem) => packageItem.itemCode) ?? []);
    setPackageAwaitingSupplier(null);
    try {
      const [chosen, chosenSkus] = await Promise.all([fetchSupplierDetail(chosenSupplierId), fetchSupplierSkus(chosenSupplierId)]);
      setPendingItemPick(null);
      setSupplierId(chosenSupplierId);
      addPackageLinesFrom(code, packageLines, pickableBindings(chosen.bindings, chosenSkus), chosenSkus, chosenItemCodes);
    } catch (e) {
      void notify({ title: `Could not add ${code}`, body: userErrorText(e, 'Refresh to check, then try again.'), tone: 'error' });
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
      // Phase 3 — picking a (new) SKU re-arms supplier-price auto-fill; the
      // auto-pricing effect below then overwrites the flat seed with the
      // matrix + maintenance cost (mirrors SoLineCard re-enabling on re-pick).
      priceTouched:   false,
    });
  };

  /* PR #126 — Patch only the variants bag for a line. Used by per-category
     editors so other line fields (qty, price, supplier SKU) stay untouched.
     Commander 2026-05-29: bedframe Total Height is NOT a manual pick — it's
     AUTO-COMPUTED = Divan + Leg + Gap, recomputed whenever one of those three
     changes. The arithmetic AND the "what if all three are blank" answer live
     in vendor/shared/total-height.ts — this screen used to carry its own copy,
     one of sixteen. */
  const setVariant = (rid: string, k: string, v: unknown) =>
    setLines((prev) => prev.map((l) => {
      if (l.rid !== rid) return l;
      const variants: Record<string, unknown> = { ...l.variants, [k]: v };
      if (isTotalHeightCategory(l.category) && isTotalHeightPart(k)) {
        variants.totalHeight = computeTotalHeight(l.category, variants);
      }
      return { ...l, variants };
    }));

  /* Phase 3 (2026-05-29) — Auto-fill each line's unit COST from the supplier
     price table + maintenance surcharges whenever a binding is picked
     (pickBinding / the two item-first effects) or variants change (setVariant).
     Centralised here so all those paths share one recompute. A manually
     overridden line (priceTouched) is left alone — the manual value wins.
     Updates only lines whose computed cost differs from the current value, so
     this doesn't loop. */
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

  // Draft/Confirmed — asDraft saves the PO as DRAFT (review queue; no MRP
  // supply, no SO-quota lock) instead of a live SUBMITTED PO. Omitted/false
  // keeps the original "Create Purchase Order" -> SUBMITTED behaviour.
  const onSave = (asDraft = false) => {
    if (!supplierId) {
      notify({ title: 'Pick a supplier first.', tone: 'error' });
      return;
    }
    // Owner 2026-08-20 ("越松越好"): Expected Delivery must NOT block opening a PO.
    // A blank is accepted and the API defaults it to today (it still fans out to
    // per-line delivery date). Purchase Location stays required (per-line warehouse
    // = stock location, an integrity field).
    if (!purchaseLocationId) {
      notify({ title: 'Purchase Location is required.', tone: 'error' });
      return;
    }
    const validLines = lines.filter((l) => l.itemCode.trim() && l.qty > 0);
    /* A line added a moment ago may not have its SKU's category yet; it is saved on the line and decides which stock
       the goods land in at receipt, so the save waits for the read. */
    if (isReadingLineSkus && validLines.some((l) => !l.category)) {
      void notify({ title: 'Still reading the item details. Try again in a moment.', tone: 'info' });
      return;
    }
    /* PO variant gate (owner 2026-08-20). A supplier cannot make a sofa/bedframe
       without the spec, so CONFIRMING a PO requires the core variant axes
       (fabric / gaps / divan+leg+seat height) on every such line; Special Orders
       stays OPTIONAL. Reuses the SAME missingRequiredVariants rule as the SO
       proceed-gate so the two surfaces can never drift. A DRAFT skips it. All
       gaps are collected and shown together (owner: never one-at-a-time). */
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
      /* Mig 0026 — per-line supplier-revised delivery dates. */
      supplierDeliveryDate2: l.supplierDeliveryDate2 || undefined,
      supplierDeliveryDate3: l.supplierDeliveryDate3 || undefined,
      supplierDeliveryDate4: l.supplierDeliveryDate4 || undefined,
      warehouseId:    l.warehouseId  || undefined,
      /* PR #126 — Per-line variants + itemGroup. NewPoItem already supports
         these (PR #41 schema). The API §POST handler persists them onto
         purchase_order_items.variants JSONB / item_group. */
      itemGroup:      l.category,
      variants:       Object.keys(l.variants).length ? l.variants : undefined,
      // Commander 2026-05-29 (BUG 1) — pass the source SO line id (when this
      // line came from "From SO") so the API rolls po_qty_picked forward and
      // the line disappears from the From-SO picker.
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
      /* Mig 0026 — supplier-revised header delivery dates. */
      supplierDeliveryDate2: supplierDeliveryDate2 || undefined,
      supplierDeliveryDate3: supplierDeliveryDate3 || undefined,
      supplierDeliveryDate4: supplierDeliveryDate4 || undefined,
      notes: notes || undefined,
      purchaseLocationId,
      items,
      asDraft,
      /* Lines from a sales order or a production order bring their own; the server saves the PO with it. */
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
            /* THE ACCOUNTS MAY HAVE REFUSED IT, and nothing said so before
               2026-08-19: the reason went into a queue behind a permission key
               buyers do not hold. BEFORE the navigation, so the page change
               cannot swallow it. Never blocks — the order exists and the remedy
               (a creditor code, a duplicate item to retire) is master data this
               buyer does not own. */
            await notifyAcNotSent(notify, res, 'Purchase order');
            if (fromReceipt) {
              try {
                await authedFetch(`/accounting/petty-cash/receipts/${fromReceipt}/purchase-order`, { method: 'PUT', body: JSON.stringify({ purchaseOrderId: res.id }) });
                removeScmHandoff('poFromReceipt');
                rememberLocation(receiptFloatId.current, purchaseLocationId);
              } catch (e) {
                void notify({ title: 'The receipt does not name this PO yet', body: `The purchase order is saved. ${userErrorText(e, 'Refresh to check, then try again.')}`.trim(), tone: 'error' });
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
            notify({ title: 'Save failed', body: `${userErrorText(err, 'Refresh to check, then try again.')}`, tone: 'error' });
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
            {/* PR — Commander 2026-05-27: parity with PO list — quick swap into
                the SO-driven flow without bouncing back to the list page. */}
            <Button variant="ghost" size="md" onClick={goToFromSo}>
              <ArrowRightLeft {...ICON} /> From Sales Order
            </Button>
            <Button variant="ghost" size="md" onClick={() => navigate('/scm/purchase-orders')}>
              <X {...ICON} /> Cancel
            </Button>
            {/* Draft/Confirmed — opt-in DRAFT save. Lands the PO in the Draft
                review queue (no MRP supply, no SO-quota lock) until Confirmed. */}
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
          // ASAP has no date, so the header date and every line's date go blank.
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
          <span style={{ flex: 1, minWidth: 240 }}>The receipt's shop <strong>{newShop.name}</strong> is not in the supplier list. Pick it above if it is there under another name, or add it.</span>
          <Button variant="secondary" disabled={createSupplier.isPending} onClick={addShopAsCreditor}>
            {createSupplier.isPending ? 'Adding…' : `Add ${newShop.name} as a new supplier`}
          </Button>
        </div>
      )}

      {/* Item-first lookup hint — only renders when commander picked an item
          before a supplier and the reverse lookup found >1 bound suppliers
          (or 0). The 1-supplier case is handled silently by the useEffect
          above. */}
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
              <strong style={{ fontFamily: 'var(--font-mono)' }}>{pendingItemPick.code}</strong> isn't bound to any supplier yet. Pick any supplier above for a one-off purchase, or add a binding from the supplier detail page first.
            </div>
          );
        }
        // N > 1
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

      {/* Items card */}
      <section className={styles.card}>
        <div className={styles.cardHeader}>
          <h2 className={styles.cardTitle} style={{ whiteSpace: 'nowrap' }}>Items ({lines.length})</h2>
          {/* "Pick any item from 0 SKUs" was printed while the catalogue was still loading or had failed (owner,
              19 Nov 2026), which reads as an empty catalogue. */}
          <div className="flex flex-wrap items-center justify-end gap-2">
            {lines.length > 0 && (
              <Button variant="ghost" size="md" onClick={toggleAllLinesCollapsed} style={{ minHeight: 44 }}>
                {areAllLinesCollapsed ? <ChevronsUpDown {...ICON} /> : <ChevronsDownUp {...ICON} />}
                {areAllLinesCollapsed ? 'Expand all' : 'Collapse all'}
              </Button>
            )}
            {supplierId && supplierSkus.isError ? (
              <span style={{ fontSize: 'var(--fs-12)', color: 'var(--fg-muted)' }}>
                The item list couldn't be loaded — refresh the page to try again.
              </span>
            ) : (
              <Button variant="secondary" size="md" onClick={() => setItemPicker({ mode: 'add' })} disabled={isReadingSupplierSkus} style={{ minHeight: 44 }}>
                <Plus {...ICON} /> {isReadingSupplierSkus ? 'Loading items…' : isSupplierScoped ? 'Add items from supplier' : 'Add items'}
              </Button>
            )}
            <Button variant="secondary" size="md" onClick={() => setIsPackagePickerOpen(true)} disabled={!canAddPackage} title={canAddPackage ? undefined : 'Choose the supplier first'} style={{ minHeight: 44 }}>
              <Package {...ICON} /> From package
            </Button>
            <PackagePickerDialog open={isPackagePickerOpen} onClose={() => setIsPackagePickerOpen(false)} onPick={(hit) => { void addPackageLines(hit); }} />
            <PoPackageSupplierDialog packageCode={packageAwaitingSupplier?.code ?? null} groups={packageAwaitingSupplier?.groups ?? []}
              supplierNameOf={(id) => (suppliers.data ?? []).find((supplier) => supplier.id === id)?.name ?? 'Unknown supplier'}
              onPick={(id) => { void addPackageForSupplier(id); }} onClose={() => setPackageAwaitingSupplier(null)} />
          </div>
        </div>
        <div className={styles.cardBody} style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-3)' }}>
          {/* PR #129 — Card-per-line layout. Commander 2026-05-26: "其实有很
              多字都塞在了一个小小的格子里，你可能 UI 整个要再整理过一下".
              Replaces the 9-column cramped grid with breathing-room cards
              (same shape as SoLineCard from PR #125). Each card has 4
              sections: identity (item + supplier code), description,
              variants (per category), pricing. */}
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
          {lines.map((l, idx) => (
            <PoLineMemo key={l.rid} deps={[l, idx, supplierId, pickable, currency, maint, fabrics, specialsPools, purchaseLineVariantCategory(l.category, skuOf(l.itemCode)), isReadingSupplierSkus, warehouses.data, collapsedRids.has(l.rid)]} render={() => {
            const lineTotalSen = Math.max(0, l.qty * l.unitPriceSen - (l.discountSen ?? 0));
            const categoryLabel = l.category?.toUpperCase() ?? 'UNSET';
            // PR #135 — drop mattress from the variant editor list.
            // Commander 2026-05-26: "mattress variant 还有 branding 为什么要带
            // 出来呢？不需要带出来啊". For mattress SKUs the size + branding
            // are already encoded in the SKU code itself (e.g. "HAPPI.S
            // DEWCOOL MATT (S)"), so the editor was just visual noise.
            const variantCategory = purchaseLineVariantCategory(l.category, skuOf(l.itemCode));
            const showVariants  = showsVariantEditor(variantCategory) && maint;
            /* THE SPECIAL ORDER IS A SEPARATE QUESTION FROM THE VARIANT GRID,
               and the comment directly above is why this had to be said out
               loud: the owner removed the MATTRESS VARIANT editor in 2026-05
               because size and branding are already in the SKU code. That
               ruling stands and nothing below reintroduces it.
               What he asked for on 2026-09-10 is the SPECIAL ORDER text — an SP
               mattress's size, a custom pillow's colour, a dining款式 — 「POGR
               是不是也是要能看得到这些数据？」 It reaches the supplier's PDF
               already (description2 carries the SPECIAL segment for every
               category); it was only invisible on screen.
               One rule, shared with the Sales Order and mobile:
               vendor/scm/lib/special-order-surface.ts. Empty pool on purpose —
               choosing WHAT to build belongs to the sales order. */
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
                      disabled={isReadingSupplierSkus}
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
                      list="po-new-supplier-skus"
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

                {/* Per-category variant editor (PR #126 logic, PR #129 card layout) */}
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

                    {/* BEDFRAME — Commander 2026-05-28: mirror the Sales Order
                        variant editor exactly — Fabrics · Gaps · Divan · Leg
                        (dropdowns) + Special Orders. Dropped the free-text
                        Color + Design fields. */}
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
                          {/* Total Heights — Commander 2026-05-29: removed the
                              manual picker. Total Height is AUTO-COMPUTED from
                              Divan + Leg + Gap (see setVariant), so there's
                              nothing to choose here. */}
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

                    {/* SOFA ACCESSORY (owner 2026-09-14): colour only. */}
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
                    {/* SOFA — Commander 2026-05-28: mirror the SO editor —
                        Fabrics · Seat · Leg + Special Orders. Dropped free-text
                        Color. */}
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

                    {/* PR #135 — mattress block removed: size + branding are
                        already encoded in the mattress SKU code itself, no
                        need for a separate editor. */}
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
                    <GrowingTextarea
                      value={l.notes ?? ''}
                      onChange={(changeEvent) => setLine(l.rid, { notes: changeEvent.target.value })}
                      placeholder="Type remarks…"
                      className={`${styles.fieldInput} ${PO_LINE_REMARK_CONTROL}`}
                    />
                  </PoLineField>
                </div>
                </PoLineCardBody>
                )}
              </PoLineCardFrame>
            );
          }} />
          ))}

          <datalist id="po-new-supplier-skus">{supplierId && supplierSkuOptions}</datalist>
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
      {itemPicker && isSupplierScoped && (
        <ItemPickerDialog
          mode={itemPicker.mode}
          title={replacingLineIndex >= 0 ? `Change item · Line ${replacingLineIndex + 1}` : 'Select items'}
          currentCode={lines[replacingLineIndex]?.itemCode}
          subtitle={`${supplier?.code ?? ''} · ${supplier?.name ?? ''} · ${pickable.length} items offered`}
          rows={itemPickerRows}
          onPick={(row) => (itemPicker.mode === 'replace' ? replacePickedItem(itemPicker.rid, row) : addPickedItem(row))}
          onClose={() => setItemPicker(null)}
        />
      )}
      {itemPicker && !isSupplierScoped && (
        <SkuSearchPickerDialog
          mode={itemPicker.mode}
          title={replacingLineIndex >= 0 ? `Change item · Line ${replacingLineIndex + 1}` : 'Select items'}
          currentCode={lines[replacingLineIndex]?.itemCode}
          subtitle={`${skuCount.data == null ? 'All' : `All ${skuCount.data}`} SKUs · pick a supplier first to see only theirs with prices`}
          withSuppliers
          toRow={catalogueRow}
          onPick={pickFromCatalogue}
          onClose={() => setItemPicker(null)}
        />
      )}

      {/* BUG 2 — one-supplier-per-PO guard surfaced in-app (no window.alert). */}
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
