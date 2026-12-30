// ----------------------------------------------------------------------------
// MRP · Stock Status Report (Commander 2026-05-28, redesigned 2026-05-29).
//
// Trading-company finished-goods MRP. Per SKU: how many units the open Sales
// Orders need (Qty Needed) vs what we can supply (Stock + outstanding PO),
// with the leftover = Shortage. Tagged with how each SO line is covered:
//   • stock        → allocated from on-hand
//   • PO-xxxx + ETA → covered by an outstanding PO (expected arrival)
//   • SHORT (orange) → uncovered → this is what you order next
//
// Two tabs (Commander 2026-05-29 — "MRP 分两个地方"):
//   • General — everything except sofa. 3-level hierarchy:
//       Model (e.g. "CODY Bedframe 6\"") → Variant (each fabric/colour) → SO orders.
//       Single-variant models (mattress, accessory) collapse to 2 levels.
//   • Sofa    — same 3-level hierarchy, fed from the per-SO sofa SETS (colour-
//       matched). A sofa is one PO per SO, so selecting any sofa variant selects
//       the whole same-SO set together.
//
// Read-only, recomputed server-side on every load (no persistence — v1).
// Backed by GET /mrp (apps/api/src/routes/mrp.ts).
// ----------------------------------------------------------------------------

import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { ChevronRight, ChevronDown, RefreshCw, Truck, ShoppingCart, CalendarRange, Clock, Download } from 'lucide-react';
import { DataTable, type Column } from '../../components/DataTable';
import {
  useMrp, useRegenerateMrp, useCategoryLeadTimes, useUpdateCategoryLeadTime, GLOBAL_LEAD_KEY,
  type MrpSku, type MrpLine, type MrpResponse, type LeadCategory,
  type MrpWarehouse, type CategoryLeadTimes,
} from '../../vendor/scm/lib/mrp-queries';
import { authedFetch } from '../../vendor/scm/lib/authed-fetch';
import { useAuth, isAdminLevel } from '../../vendor/scm/lib/auth';
import { useCreateBinding, useCreatePosFromSoItems, useSuppliers } from '../../vendor/scm/lib/suppliers-queries';
import { mrpOrderNotice } from '../../vendor/scm/lib/mrp-order-result';
import { createMaterialPos } from '../../vendor/scm/lib/production-order-queries';
import { newIdempotencyKey } from '../../lib/idempotency';
import { mrpViews, mrpCategoryOf, mrpGroupViews, stockChipWord } from './mrp-views';
import { poRequestBatches } from './mrp-po-batches';
import { useRenovationCatalog } from '../../vendor/scm/lib/renovation-catalog-queries';
import {
  type ModelGroup, type MrpFilters, mrpProjectLabel, groupDistinct, suppliersMainFirst, rowKey, computeTabModels, lineInWindow, groupEarliestDate,
} from './mrp-model-pipeline';
import { exportMrpWorkbook } from './mrp-export-workbook';
import { fmtDate, fmtDateTime, fmtQty } from '../../vendor/shared/format';
import { DateField } from '../../vendor/scm/components/DateField';
import { sortByText } from '../../vendor/scm/lib/sort-options';
import { Button } from '../../components/Button';
import { PageHeader } from '../../components/Layout';
import { useIsMobile } from '../../mobile/useIsMobile';
import { todayMyt } from '../../vendor/scm/lib/dates';
import { MrpPhone } from './MrpPhone';
import { mrpFirstTab, mrpPhoneOrder } from './mrp-phone';
import styles from './Mrp.module.css';
import { userErrorText } from '../../lib/error-sentences';

const ICON = { size: 14, strokeWidth: 1.75 } as const;

/* Toolbar utility button — matches the shared <PageHeader> secondaryActions
   button so the MRP toolbar reads as native header chrome (the page's own
   .ghostBtn / .primaryBtn only resolved via the removed .page cascade). */
const TOOLBAR_BTN =
  'inline-flex h-8 items-center gap-1.5 rounded-md border border-border bg-surface px-3 max-sm:h-11 text-[11px] font-semibold uppercase tracking-wider text-ink-secondary transition-colors hover:border-primary/40 hover:bg-primary-soft hover:text-primary disabled:cursor-default disabled:opacity-50';


/* The Delivery cell for an SO line. A missing delivery date is NOT the same
   fact as a missing debtor name or warehouse, and since 2026-08-18 these rows
   sit in the default view alongside dated ones — so it gets a word instead of
   the same em-dash every other empty cell renders. Undated rows sort LAST in
   the allocation (byDateAsc, mrp.ts) and cannot take supply from a dated line;
   the tag is what makes that visible on the row.

   Since the page-level undated summary banner was removed (owner, 2026-08-20 —
   「黄色的也delete掉」) this tag is the ONLY place an undated line announces
   itself, so it is load-bearing rather than decorative. Do not fold it back into
   fmtDate's em-dash.

   Not orderable yet is the POINT: the operator should see the demand exists and
   see, in the same glance, that it has no promised date behind it. */
function DeliveryCell({ iso }: { iso: string | null }) {
  if (iso) return <td>{fmtDate(iso)}</td>;
  return (
    <td>
      <span
        className="inline-flex items-center rounded border border-warning-text/30 bg-warning-bg px-1.5 py-0.5 text-[10.5px] font-semibold uppercase tracking-wide text-warning-text"
        title="No delivery date on this line or its Sales Order — planned last, not ready to order">
        No date
      </span>
    </td>
  );
}

/* A tab id — the lower-cased product category it shows. NOT a closed union:
   the tab list is derived from the catalogue the server reports, so a category
   added to mfg_product_category tomorrow gets a tab without a code change here.
   See mrp-views.ts for why a hard-coded list stranded 181 SKUs. */
type View = string;

// Lead-time maintenance shows the four orderable categories (Service excluded,
// mirroring the MRP tabs). Commander 2026-06-18 — moved here from SO Maintenance.
const MRP_LEAD_CATEGORIES: LeadCategory[] = ['sofa', 'bedframe', 'mattress', 'accessory'];

/* LeadTimesDialog (Commander 2026-06-18, moved from SO Maintenance) — per-
   category "order N days early". When you Proceed PO, the PO delivery date is
   set this many days BEFORE the customer delivery date (see mfg-purchase-orders
   /from-sos). Self-contained: owns its query + per-category draft + save.
   Commander 2026-06-22 (migration 0184 / SCM mig 0036) — also per-WAREHOUSE: a
   Warehouse selector at the top switches which bucket the rows edit. "Global
   Defaults" (warehouseId null) is the fallback; a warehouse with no override yet
   shows the global values until you Save an override. */
function LeadTimesDialog({ onClose, warehouses }: { onClose: () => void; warehouses: MrpWarehouse[] }) {
  const q = useCategoryLeadTimes();
  const update = useUpdateCategoryLeadTime();
  const map = q.data?.leadTimes;
  /* Selected bucket: GLOBAL_LEAD_KEY = the global defaults; else a warehouse id.
     The PUT body warehouseId is null for the global bucket. */
  const [whKey, setWhKey] = useState<string>(GLOBAL_LEAD_KEY);
  const warehouseId = whKey === GLOBAL_LEAD_KEY ? null : whKey;
  const [draft, setDraft] = useState<Partial<Record<LeadCategory, string>>>({});

  const globalBucket: CategoryLeadTimes | undefined = map?.[GLOBAL_LEAD_KEY];
  const whBucket: CategoryLeadTimes | undefined = map?.[whKey];
  /* Stored value for the selected bucket: its own override if present, else fall
     back to the global default (so a warehouse with no override displays the
     global instead of a misleading 0). */
  const storedFor = (cat: LeadCategory): number =>
    whBucket?.[cat] ?? globalBucket?.[cat] ?? 0;
  const valueFor = (cat: LeadCategory) => draft[cat] ?? String(storedFor(cat));
  const dirty = (cat: LeadCategory) =>
    draft[cat] !== undefined && draft[cat] !== String(storedFor(cat));
  const save = (cat: LeadCategory) => {
    const n = Math.max(0, Math.floor(Number(valueFor(cat)) || 0));
    update.mutate(
      { warehouseId, category: cat, leadDays: n },
      { onSuccess: () => setDraft((s) => { const x = { ...s }; delete x[cat]; return x; }) },
    );
  };
  // Switching warehouse clears any half-typed draft so rows reflect the new bucket.
  const switchWh = (key: string) => { setWhKey(key); setDraft({}); };

  return (
    <div className={styles.dialogBackdrop} onClick={onClose}>
      <div className={styles.dialog} onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
        <h2 className={styles.dialogTitle}>Lead times</h2>
        <p className={styles.dialogBody}>
          How many days <strong>before</strong> the customer delivery date each category&rsquo;s PO is
          ordered. When you Proceed PO, the PO delivery date is set this many days earlier so the
          supplier delivers ahead of the customer date. Set a per-<strong>warehouse</strong> override
          (e.g. Sabah / Sarawak ship longer); a warehouse with no override falls back to the Global
          Defaults shown here.
        </p>
        <label className={styles.dialogField}>
          <span className={styles.filterLabel}>Warehouse</span>
          <select
            className={styles.filterSelect}
            style={{ minWidth: 200 }}
            value={whKey}
            onChange={(e) => switchWh(e.target.value)}
          >
            <option value={GLOBAL_LEAD_KEY}>Global Defaults</option>
            {warehouses.map((w) => (
              <option key={w.id} value={w.id}>{w.code}</option>
            ))}
          </select>
        </label>
        {q.isLoading && <p className={styles.dialogBody}>Loading…</p>}
        {!q.isLoading && MRP_LEAD_CATEGORIES.map((cat) => (
          <label key={cat} className={styles.dialogField}>
            <span className={styles.filterLabel} style={{ textTransform: 'capitalize' }}>{cat}</span>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
              <input
                type="number" min={0} className={styles.filterSelect}
                style={{ width: 110, textAlign: 'right' }}
                value={valueFor(cat)}
                onChange={(e) => setDraft((s) => ({ ...s, [cat]: e.target.value }))}
              />
              <span className="whitespace-nowrap text-ink-muted">days early</span>
              <Button
                type="button" variant="primary"
                disabled={update.isPending || !dirty(cat)}
                onClick={() => save(cat)}
              >Save</Button>
            </span>
          </label>
        ))}
        <div className={styles.dialogActions}>
          <Button type="button" variant="secondary" onClick={onClose}>Close</Button>
        </div>
      </div>
    </div>
  );
}

/* MRP is split into one tab per product category (Commander 2026-06-15); the
   list itself lives in mrp-views.ts and is derived from the catalogue the
   server reports, because a hard-coded four stranded every DINING / BEDLINES /
   DIFFUSER / CARPET line. Service is excluded (not an orderable stock item). */

/* The Model / Sofa-set / colour-variant grouping + funnel that both this page
   and the workbook export run lives in ./mrp-model-pipeline (computeTabModels).
   Only the two ordering helpers this page uses directly stay here. */

/* The SKU's default supplier id for a freshly-shown shortage line — its main
   supplier (suppliers is main-first), else the first bound supplier, else null
   (unbound SKU: no PO can be raised until a supplier is assigned). */
const skuDefaultSupplierId = (s: MrpSku): string | null =>
  (s.suppliers.find((x) => x.isMain) ?? s.suppliers[0])?.supplierId ?? null;

/* Only SHORTAGE lines are selectable / orderable. */
const shortageLinesOf = (s: MrpSku) => s.lines.filter((l) => l.source === 'shortage' && l.shortageQty > 0 && l.soItemId);


/** Which warehouses hold these goods, largest first: BLK 3 · TRI 2. */
const stockWhereText = (skus: ReadonlyArray<{ stockWhere?: Array<{ code: string; qty: number }> }>): string => {
  const at = new Map<string, number>();
  for (const s of skus) for (const w of s.stockWhere ?? []) at.set(w.code, (at.get(w.code) ?? 0) + w.qty);
  return [...at].sort((a, b) => b[1] - a[1]).map(([code, qty]) => `${code} ${qty}`).join(' · ');
};

const DRAFT_NOTE = '\n\nOpen each draft under Purchase Orders to check it and Confirm. Until then MRP still shows these lines as short.';

export const Mrp = () => {
  const navigate = useNavigate();
  const { staff, canWriteScmConfig } = useAuth();
  const isAdmin = isAdminLevel(staff?.role);
  const [backfilling, setBackfilling] = useState(false);
  const [showLeadTimes, setShowLeadTimes] = useState(false);
  const [view, setView] = useState<View>('sofa');
  const [warehouseId, setWarehouseId] = useState<string>('all');
  /* Two expand levels: models (itemCode) and variants (rowKey). The sofa flat
     view reuses expandedVariants (each sofa row is variant-level). */
  const [expandedModels, setExpandedModels] = useState<Set<string>>(new Set());
  const [expandedVariants, setExpandedVariants] = useState<Set<string>>(new Set());
  /* Commander 2026-05-31 — selection lives at the SO ORDER-LINE level: each
     individual shortage line (soItemId) has its own checkbox. The Model/Variant
     checkboxes are parent "select all shortage lines beneath me" toggles. */
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [poMode, setPoMode] = useState<'combined' | 'per-so'>('combined');
  /* Commander 2026-05-29 — turnover control: order by delivery-date window.
     Single date window with a switchable basis (like the convert page): filter
     by Delivery / Processing / SO date. Delivery basis = the turnover window. */
  const [dateBasis, setDateBasis] = useState<'delivery' | 'processing' | 'soDate' | 'orderBy'>('delivery');
  const [dateFrom, setDateFrom] = useState<string>('');
  const [dateTo, setDateTo] = useState<string>('');
  /* HIDDEN by default (owner, 2026-08-18, ruling on a build that had it shown):
     "这个应该是要把没有日期的藏起来的,不过我点 show no date 它才会出来." This is
     the ordering worklist and undated demand is not orderable yet, so it stays
     off the list until asked for. The "Show no-date" checkbox in the filter row
     is the ONLY affordance that flips this — it is always rendered, so the state
     is never stranded. Ticking shows the rows, tagged "No date" and sorted last.
     See parseIncludeUndated in mrp.ts.

     There used to be a yellow summary banner above the filters carrying the
     withheld count in both directions with a one-click Show/Hide. The owner
     removed it on 2026-08-20 (「黄色的也delete掉」) after being told it carried
     data rather than instruction — a deliberate deletion, not a slip. The count
     itself is still computed and tested server-side (MrpResult.undated,
     backend/src/scm/routes/mrp.test.ts); nothing on this page reads it now. */
  const [showUndated, setShowUndated] = useState<boolean>(false);
  /* Commander 2026-05-29 — focus view: hide everything that's fully covered and
     show ONLY the rows that still need ordering (shortage > 0), so the operator
     can go straight to Proceed PO without wading past the Ready ones. */
  /* null = not chosen yet: a phone then opens on the rows to order, a computer on everything. */
  const [onlyShortChoice, setOnlyShort] = useState<boolean | null>(null);
  const isPhone = useIsMobile();
  const [tableOnPhone, setTableOnPhone] = useState(false);
  const [openCards, setOpenCards] = useState<Set<string>>(new Set());
  /* Owner 2026-09-11 — "我的 MRP 也要有 search 的功能，要不然我都找不出 MRP 的
     list,那版太长了". A find box over the rows already in view: matches item
     code, description, variant/module label, and each SO line's doc no +
     customer. It never changes what the server returns — purely a client-side
     narrowing of the current tab — and a non-empty query force-expands the
     matches so the hit is visible without a manual drill. */
  const [search, setSearch] = useState<string>('');
  /* Commander 2026-05-31 — supplier is chosen PER SHORTAGE SO LINE (different
     lines of the same SKU may pick different suppliers). { soItemId: supplierId };
     defaults to the SKU's main supplier when no entry. Covered / already-PO'd
     lines never appear here — they show the PO's supplier read-only. */
  const [lineSupplier, setLineSupplier] = useState<Record<string, string>>({});
  const setLineSupplierId = (soItemId: string, supplierId: string) =>
    setLineSupplier((prev) => ({ ...prev, [soItemId]: supplierId }));
  /* In-app result dialog (Commander 2026-05-29: confirm INSIDE the page, not a
     browser window.confirm/alert). null = closed.
     'confirm' (Commander 2026-05-29) — Proceed PO first opens a confirm step so
     the operator can OPTIONALLY pick one Expected Delivery date for the whole
     batch; blank = keep each SO's own dates (today's behaviour). */
  const [dialog, setDialog] = useState<
    | { kind: 'info'; title: string; body: string }
    | { kind: 'created'; title: string; body: string }
    | { kind: 'confirm'; picks: Array<{ soItemId: string; qty: number; supplierId: string | null }>; orderedCodes: Set<string>; count: number; units: number }
    | null
  >(null);
  /* The Expected Delivery date the operator typed into the confirm dialog
     (YYYY-MM-DD). Blank = send no override → server uses each SO's own date. */
  const [proceedExpectedAt, setProceedExpectedAt] = useState<string>('');

  /* Each tab is locked to its own category (Commander 2026-06-15) — EXCEPT the
     Sofa tab, which asks for the full plan (no category filter).

     WHY THE SOFA TAB IS DIFFERENT. A sofa order's cover (皮套) / pillow is an
     ACCESSORY line, and the owner's standing rule is that it must ride on the
     SAME PO as the sofa. The page pulls those accessory lines into the sofa's
     convert batch off `data.skus` (gatherSofa below). But `?category=SOFA`
     makes the engine drop every non-SOFA row (mrp.ts section 6), so `data.skus`
     held only sofa and the accessory pull matched NOTHING — the cover never
     joined the sofa PO from this page. Requesting no filter puts the accessory
     lines back in `data.skus`; the sofa TABLE is unaffected (it renders from
     `data.sofaSets`, which ignores the filter either way). It is also the
     DEFAULT view, so this serves the stored snapshot instantly instead of
     recomputing the plan live on every open (mrp-snapshot.ts isDefaultMrpView).
     See docs/bugs/ — the sofa-cover pull-in was dead since the per-category
     tab split. */
  /* Conts (owner, 1 Nov 2026): the tabs are the product catalog's groups, not Houzs's Sofa / Bedframe / Mattress. */
  const catalog = useRenovationCatalog();
  const serverGroups = catalog.query.data?.groups;
  const catalogLoading = catalog.query.isLoading;
  const groupViews = useMemo(() => (serverGroups && serverGroups.length > 0 ? mrpGroupViews(serverGroups) : null), [serverGroups]);
  useEffect(() => {
    if (groupViews && !groupViews.some((v) => v.value === view)) setView(groupViews[0]!.value);
  }, [groupViews, view]);
  const apiCategory = view === 'sofa' ? null : mrpCategoryOf(view);
  const q = useMrp({ category: apiCategory, warehouseId, includeUndated: showUndated });
  const data = q.data;
  /* THE TAB LIST IS THE SERVER'S, not a constant here. `categories` is every
     category in this company's product catalogue (mrp.ts section 2 — paged,
     company-scoped, and independent of the category filter, so every tab's
     response carries the same list). Four tabs were typed here while the enum
     had nine members, and the four that had no tab were dropped by the server
     before render and again by the filter below: planned, quantified, shown
     nowhere. See mrp-views.ts. */
  const views = groupViews ?? mrpViews(data?.categories);
  /* Stored planning snapshot (option B, 2026-08-19). `data.stored` is true when
     this came from the saved snapshot (the default view opens instantly from it);
     `regenerate` recomputes it server-side. See mrp-snapshot.ts. */
  const regenerate = useRegenerateMrp();
  const lineWarehouse = useMemo(() => ({
    warehouses: q.data?.warehouses ?? [],
    change: (ln: MrpLine, warehouseId: string) => {
      void authedFetch('/mrp/line-warehouse', { method: 'POST', body: JSON.stringify({ lineId: ln.soItemId, warehouseId, productionMaterial: Boolean(ln.productionMaterialId) }) })
        .then(() => regenerate.mutate(undefined, { onSettled: () => { void q.refetch(); } }))
        .catch((err: unknown) => setDialog({ kind: 'info', title: 'Warehouse not changed', body: userErrorText(err, 'Refresh to check, then try again.') }));
    },
  // eslint-disable-next-line react-hooks/exhaustive-deps -- rebuilt only when the list of warehouses changes
  }), [q.data?.warehouses]);
  /* `data.undated` (the tab-appropriate count of withheld demand) is no longer
     read here — the banner that displayed it was removed on the owner's
     instruction, 2026-08-20. The response still carries it and the backend still
     tests it; if it is ever surfaced again, read `sofaSets` on the sofa view and
     `lines` everywhere else (section 8 is SOFA-only and ignores the category
     filter, section 7 honours it — blending them reports the whole sofa book on
     the Mattress tab), and take `hidden` from the RESPONSE rather than from
     `showUndated`, so a request the server did not honour is not described as
     the state the operator asked for. */
  const createPos = useCreatePosFromSoItems();

  /* One key per convert RUN — the intent this page DOES have, and the reason
     fix/doc-idempotency's "no bindable intent here" was half right. The MOUNT is
     not the intent (this page stays open and runs convert after convert; a
     per-mount key would make runs 2..N replay run 1 and silently raise NOTHING
     while reporting POs created) and neither is the PAYLOAD (fromMrp converts
     are reference-only and infinite BY DESIGN, so identical picks twice are two
     legitimate POs). The RUN is: it begins when the operator commits a pick
     selection through the Proceed → confirm dialog, and it ends when the server
     answers. A ref, not state — nothing renders from it.

     Why the key must be RETIRED ON LANDING, which lib/idempotency.ts normally
     forbids ("retired by the intent ENDING, never by the write succeeding").
     Both 2xx branches force it:
       · total > 0 → the run landed, onSuccess CLEARS the selection and names the
         POs. The selection IS the intent's representation, so clearing it ends
         the intent — the sanctioned "dies with the row on success" shape, not the
         forbidden rotate(). Keeping the key would make the operator's NEXT,
         genuinely different selection replay this run's response.
       · total === 0 → mfg-purchase-orders.ts:1831 answers 201 { created: [], total: 0 }
         when every bucket's line-insert failed and its header was rolled back.
         NOTHING was created, but the 201 IS claimed. Keeping the key would replay
         that empty answer forever and the operator could never order these lines.
     The module's no-rotate reasoning does not bite here: it guards the case where
     a step AFTER a successful post fails and invites a re-press. Nothing here can
     — setDialog runs synchronously after the (unawaited) refetch, so a stalled
     refetch still shows "Successfully created N POs" with the numbers.

     On ERROR the key is deliberately KEPT. A non-2xx already deletes the claim
     server-side (idempotency.ts:103-108), so a genuinely failed run re-claims and
     re-runs; the key only bites when the post COMMITTED and the response was lost
     — the 4G case — where the selection is still on screen, "Order failed" invites
     the re-press, and fromMrp means the server has NO qty backstop to stop it
     duplicate-ordering the whole shortage. That is the bug this exists for. */
  /* Since 4 Nov 2026 one run may be several requests (mrp-po-batches.ts), so the run holds one key per request, found by
     the request's content. A re-press after a failure mid-way replays the requests that landed; after the refresh those
     lines are gone from the selection, which only leaves requests that have not landed. */
  const runKeysRef = useRef(new Map<string, string>());

  /* Four category tabs (Commander 2026-06-15): Sofa is fed from the per-SO sofa
     SETS; the other three filter the SKU payload to their own category so a
     stray category can't leak across tabs. */
  /* THE TAB DECIDES WHAT BELONGS TO IT, and it is the same module that built
     the tab. Comparing to one string here is what stranded four categories
     before (mrp-views.ts), and the Others tab stands for a SET, so equality
     cannot express it — `rowBelongsToView` claims by EXCLUSION, which is the
     only form that cannot leave a row homeless. */
  const activeView = views.find((v) => v.value === view) ?? views[0]!;
  const unfiltered: MrpFilters = { dateFrom, dateTo, dateBasis, onlyShort: false, search: '' };
  const onlyShort = onlyShortChoice ?? (isPhone && computeTabModels(data, activeView, unfiltered).models.some((m) => m.shortage > 0));
  /* The phone's tabs say how many rows each one has to order, so it reads the full plan as well. */
  const allQ = useMrp({ category: null, warehouseId, includeUndated: showUndated, enabled: isPhone });
  const tabPicked = useRef(false);
  useEffect(() => {
    if (!isPhone || tabPicked.current || !allQ.data || catalogLoading) return;
    tabPicked.current = true;
    const first = mrpFirstTab(views.map((v) => ({
      value: v.value,
      toOrder: computeTabModels(allQ.data, v, unfiltered).models.filter((m) => m.shortage > 0).length,
    })), activeView.value);
    if (first !== activeView.value) setView(first);
  }, [isPhone, allQ.data, catalogLoading, views, activeView.value]);
  /* The page's live filters — the ONE object the funnel + grouping and the
     workbook export both read (mrp-model-pipeline.ts). */
  const filters: MrpFilters = { dateFrom, dateTo, dateBasis, onlyShort, search };
  const hasWindow = Boolean(dateFrom || dateTo);
  /* Tab category funnel -> date window -> grouper -> only-shortages -> search,
     as ONE shared function so the screen and the workbook export can never
     disagree ("看到怎么样的 就出来怎么样的"). */
  const { viewSkus, models, displayModels, accessoryBySoDoc, forceOpen } =
    computeTabModels(data, activeView, filters);

  /* Workbook export (v7 layout, owner-approved). Wired to DataTable's own Export
     button via the `onExport` prop. Builds ONE .xlsx with a sheet per category
     tab; each sheet is fetched with that tab's own `?category=` so its coverage
     matches what that tab shows (a category filter changes the allocation inputs,
     so the full plan can't be safely post-filtered), then run through the SAME
     computeTabModels with the page's live warehouse / date / only-shortages /
     search filters. See mrp-export-workbook.ts. */
  const [exporting, setExporting] = useState(false);
  // scope: 'all' keeps the owner-approved v7 workbook (one sheet per category
  // tab) unchanged; 'tab' exports only the tab currently open (owner 2026-09-17:
  // someone still wants the full multi-sheet export, so this is additive, not a
  // replacement).
  const runExportWorkbook = (scope: 'all' | 'tab') => {
    if (exporting) return;
    setExporting(true);
    const warehouseLabel = warehouseId === 'all'
      ? 'All'
      : (data?.warehouses.find((w) => w.id === warehouseId)?.code ?? warehouseId);
    const activeView = views.find((v) => v.value === view) ?? views[0];
    void exportMrpWorkbook({
      views: scope === 'tab' ? [activeView] : views,
      warehouseId, includeUndated: showUndated, filters,
      asOf: data?.asOf ?? null, warehouseLabel,
      onError: (e) => setDialog({
        kind: 'info', title: 'Export failed',
        body: userErrorText(e, 'Try again.'),
      }),
    }).finally(() => setExporting(false));
  };
  const onExportWorkbook = () => runExportWorkbook('all');
  const onExportCurrentTab = () => runExportWorkbook('tab');

  /* Model-row expansion is driven by DataTable via its controlled-expansion API
     (expandable.expandedIds = expandedModels, onExpandedChange = setExpandedModels);
     Collapse/Expand-all and a search hit set that state directly. Variant-level
     expansion stays the page's own (the drilldown is custom content). */
  const toggleVariant = (key: string) =>
    setExpandedVariants((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key); else next.add(key);
      return next;
    });

  const expandAll = () => {
    setExpandedModels(new Set(models.map((m) => m.groupKey)));
    setExpandedVariants(new Set(viewSkus.map(rowKey)));
  };
  const collapseAll = () => { setExpandedModels(new Set()); setExpandedVariants(new Set()); };

  const switchView = (v: View) => {
    setView(v);
    setSelected(new Set());
    setExpandedModels(new Set());
    setExpandedVariants(new Set());
    setSearch(''); // a query narrowing one tab would otherwise hide the next
  };

  /* Fire the (mode-aware) convert-from-SO endpoint for the given picks. Shared
     by the General (per-variant shortage) and Sofa (per-set) order paths.
     `expectedAt` (Commander 2026-05-29) — when set, the server applies it as the
     PO header expected_at AND every PO line's delivery date for the whole batch;
     when blank we send nothing so it keeps using each SO's own dates. */
  const runCreatePos = (
    picks: Array<{ soItemId: string; qty: number; supplierId: string | null }>,
    _orderedCodes: Set<string>,
    expectedAt?: string,
    asDraft = false,
  ) => {
    if (picks.length === 0) {
      setDialog({ kind: 'info', title: 'Nothing to order', body: 'No uncovered (shortage) lines in the current selection / window.' });
      return;
    }
    /* A production order's raw materials have no SO line, so they go to their own convert. It shares the run key rule. */
    const materialIds = new Set((q.data?.skus ?? []).flatMap((s) => s.lines).filter((l) => l.productionMaterialId).map((l) => l.soItemId));
    const materialPicks = picks.filter((p) => materialIds.has(p.soItemId));
    const soPicks = picks.filter((p) => !materialIds.has(p.soItemId));
    /* Safe to re-key on a retry: the server orders only what a material has no PO for yet. */
    const orderMaterials = () => createMaterialPos({
      idempotencyKey: newIdempotencyKey(), mode: poMode, ...(expectedAt ? { expectedAt } : {}), ...(asDraft ? { asDraft: true } : {}),
      picks: materialPicks.map((p) => ({ materialId: p.soItemId, qty: p.qty, supplierId: p.supplierId })),
    });
    if (soPicks.length === 0) {
      void orderMaterials().then((res) => {
        setSelected(new Set());
        /* The page reads a stored plan: regenerate it, or the lines just ordered still read short. */
        regenerate.mutate(undefined, { onSettled: () => { void q.refetch(); } });
        setDialog(res.total > 0
          ? { kind: 'created', title: `${asDraft ? 'Saved' : 'Successfully created'} ${res.total} ${asDraft ? 'draft ' : ''}PO${res.total === 1 ? '' : 's'}`, body: res.created.map((p) => p.poNumber).join(', ') + (asDraft ? DRAFT_NOTE : '') }
          : { kind: 'info', title: 'Already ordered', body: 'These materials are already on a PO. The list has been refreshed.' });
      }).catch((err: unknown) => {
        const raw = err instanceof Error ? err.message : 'Something went wrong.';
        setDialog(raw.includes('missing_bindings')
          ? { kind: 'info', title: 'SKUs not bound to a supplier', body: 'Assign these raw materials a supplier first, then proceed.' }
          : { kind: 'info', title: 'Order failed', body: userErrorText(raw, 'Refresh to check, then try again.') });
      });
      return;
    }
    /* Commander 2026-05-31 — supplier now travels PER PICK (the per-line
       dropdown), so we no longer send supplierByCode from MRP. We DO send the
       Combined/Per-SO `mode` so the toggle works: 'combined' groups by
       (warehouse, supplier); 'per-so' splits further by source SO doc so each
       SO gets its own PO. fromMrp tags every PO line as reference-only so it
       never locks the source SO line (infinite-convert). */
    const soDocOf = new Map([...(data?.skus ?? []), ...viewSkus].flatMap((s) => s.lines.map((l) => [l.soItemId, l.soDocNo] as const)));
    const batches = poRequestBatches(soPicks, (id) => soDocOf.get(id), poMode);
    /* A draft PO is saved for review and sent later (owner, 27 Nov 2026); it is not supply, so MRP keeps the line short. */
    const body = { mode: poMode, fromMrp: true, ...(data?.computedAt ? { planAsOf: data.computedAt } : {}), ...(expectedAt ? { expectedAt } : {}), ...(asDraft ? { asDraft: true } : {}) };
    const created: Array<{ poNumber: string }> = [];
    const dropped: Array<{ lineCount: number }> = [];
    void (async () => {
      try {
        // Raw materials ticked together with order lines: both are ordered, the materials first.
        if (materialPicks.length > 0) created.push(...(await orderMaterials()).created);
        for (const batch of batches) {
          const contentKey = JSON.stringify([batch, body]);
          const runKey = runKeysRef.current.get(contentKey) ?? newIdempotencyKey();
          runKeysRef.current.set(contentKey, runKey);
          const res = await createPos.mutateAsync({ ...body, picks: batch, idempotencyKey: runKey });
          created.push(...(res.created ?? []));
          dropped.push(...(res.dropped ?? []));
        }
        // The run landed (either branch below) — end it, so the next Proceed is a
        // new run with new keys. See runKeysRef for why this is mandatory.
        runKeysRef.current.clear();
        const notice = mrpOrderNotice({ created, dropped }, asDraft);
        if (notice.kind === 'info') {
          setDialog(notice);
          return;
        }
        // Refresh so coverage updates immediately; keep the result in an in-app
        // dialog (not a browser alert) per commander.
        setSelected(new Set());
        /* The page reads a stored plan: regenerate it, or the lines just ordered stay on the list and can be picked again. */
        regenerate.mutate(undefined, { onSettled: () => { void q.refetch(); } });
        setDialog(asDraft ? { ...notice, body: notice.body + DRAFT_NOTE } : notice);
      } catch (err) {
        const raw = err instanceof Error ? err.message : 'Something went wrong.';
        const refusal = (err as { body?: unknown } | null)?.body;
        const partly = created.length > 0
          ? `\n\nAlready created before this stopped: ${created.map((p) => p.poNumber).join(', ')}. Proceed again for the rest.`
          : '';
        if (created.length > 0) void q.refetch();
        let codes: string[] = [];
        let errCode = '';
        try {
          const m = (typeof refusal === 'string' ? refusal : raw).match(/\{.*\}/s);
          if (m) {
            const j = JSON.parse(m[0]);
            errCode = typeof j.error === 'string' ? j.error : '';
            if (j.error === 'missing_bindings' && Array.isArray(j.itemCodes)) codes = j.itemCodes;
          }
        } catch { /* generic */ }
        // A stale view can still try to order a line that was already PO'd in
        // another session/tab (server: qty_exceeds_remaining). Refresh so the
        // ordered line drops off, and tell the operator plainly instead of
        // showing the raw error (Commander 2026-05-29).
        if (errCode === 'qty_exceeds_remaining' || errCode === 'mrp_plan_stale') {
          regenerate.mutate(undefined, { onSettled: () => { void q.refetch(); } });
          setDialog({
            kind: 'info',
            title: 'Already ordered',
            body: `Some of these lines were already put on a PO. The list has been refreshed — review what still needs ordering and proceed again.${partly}`,
          });
          return;
        }
        setDialog(codes.length > 0
          ? { kind: 'info', title: "SKUs not bound to a supplier", body: 'Assign these to a supplier first, then proceed:\n' + codes.map((c) => `• ${c}`).join('\n') + partly }
          : { kind: 'info', title: 'Order failed', body: userErrorText(raw, 'Refresh to check, then try again.') + partly });
      }
    })();
  };

  /* General — picks (+ codes + unit count) from SHORTAGE order-lines. When a
     line-level selection exists, only the selected soItemIds are gathered;
     otherwise every visible shortage line. Each pick carries its per-line
     chosen supplier (defaulting to the SKU's main supplier). */
  const gatherShortages = (skus: MrpResponse['skus'], onlySelected: boolean) => {
    const picks: Array<{ soItemId: string; qty: number; supplierId: string | null }> = [];
    const orderedCodes = new Set<string>();
    let units = 0;
    for (const s of skus) {
      const def = skuDefaultSupplierId(s);
      for (const l of shortageLinesOf(s)) {
        if (onlySelected && !selected.has(l.soItemId)) continue;
        picks.push({ soItemId: l.soItemId, qty: l.shortageQty, supplierId: lineSupplier[l.soItemId] ?? l.plannedSupplier?.supplierId ?? def });
        orderedCodes.add(s.itemCode);
        units += l.shortageQty;
      }
    }
    return { picks, orderedCodes, units };
  };

  /* Sofa — same per-SO-line shortage picks as General (the adapter already
     unified the sets into MrpSku lines), PLUS the pillow pull-in. */
  const gatherSofa = (skus: MrpResponse['skus'], onlySelected: boolean) => {
    const base = gatherShortages(skus, onlySelected);
    const picks = [...base.picks];
    const orderedCodes = new Set(base.orderedCodes);
    let units = base.units;

    /* Commander 2026-05-29 — "pillow 开在 sofa 里面就要跟 sofa 的 PO 一起". For
       every SO we're proceeding a sofa set on, ALSO pull that SO's accessory
       (pillow / 皮套) shortage lines into the same /from-sos batch. The server
       groups by the per-category rule (po-grouping.ts): in Combined a same-
       supplier cover lands on the sofa's PO, in Per-SO it splits to its own —
       either way the whole order is proceeded in one action. Accessories live
       in the General tab's SKU list; they reach `data.skus` here only because
       the Sofa tab requests the FULL plan (apiCategory). Respect the active date
       window so we don't drag in out-of-window pillows.

       setDocs is the SO docs we are ACTUALLY ordering a sofa set on — derived
       from the sofa picks so selecting ONE order pulls only THAT order's cover,
       not every sofa order's. (It keyed off all sofa docs with shortage before;
       that was harmless only while the pull-in was dead — bug ledger.) */
    const soDocByItem = new Map<string, string>();
    for (const s of skus) for (const l of s.lines) soDocByItem.set(l.soItemId, l.soDocNo);
    const setDocs = new Set(
      base.picks.map((p) => soDocByItem.get(p.soItemId)).filter((d): d is string => Boolean(d)),
    );
    const already = new Set(picks.map((p) => p.soItemId));
    const accessoryLines = (data?.skus ?? [])
      .filter((s) => (s.category ?? '').toUpperCase() === 'ACCESSORY')
      .flatMap((s) => s.lines.map((l) => ({ line: l, itemCode: s.itemCode, supplierId: lineSupplier[l.soItemId] ?? l.plannedSupplier?.supplierId ?? skuDefaultSupplierId(s) })))
      .filter(({ line }) =>
        line.source === 'shortage' && line.shortageQty > 0 && line.soItemId
        && setDocs.has(line.soDocNo) && (!hasWindow || lineInWindow(line, filters)));
    for (const { line, itemCode, supplierId } of accessoryLines) {
      if (already.has(line.soItemId)) continue;
      already.add(line.soItemId);
      picks.push({ soItemId: line.soItemId, qty: line.shortageQty, supplierId });
      orderedCodes.add(itemCode);
      units += line.shortageQty;
    }
    return { picks, orderedCodes, units };
  };

  /* Commander 2026-05-31 — selection is now per SO ORDER-LINE (soItemId). Every
     shortage line in view is one selectable unit. */
  const shortageSkus = viewSkus.filter((s) => s.shortage > 0);
  // All selectable shortage line ids currently in view (header select-all set).
  const allShortageLineIds = shortageSkus.flatMap((s) => shortageLinesOf(s).map((l) => l.soItemId));

  /* Sofa set-selection (Commander 2026-05-30 — "选1 就整套一起选 同个SO"): a sofa
     is colour-matched and proceeded as ONE PO per SO, so selecting any sofa
     shortage line must also select every sofa shortage line on the SAME SO. Now
     that selection is per soItemId, index SO doc ↔ the shortage line ids that
     share it. (General selection stays strictly per line.) */
  const docToLineIds = new Map<string, Set<string>>();
  const lineIdToDocs = new Map<string, Set<string>>();
  if (view === 'sofa') {
    for (const s of shortageSkus) {
      for (const l of shortageLinesOf(s)) {
        let dk = docToLineIds.get(l.soDocNo);
        if (!dk) { dk = new Set(); docToLineIds.set(l.soDocNo, dk); }
        dk.add(l.soItemId);
        let kd = lineIdToDocs.get(l.soItemId);
        if (!kd) { kd = new Set(); lineIdToDocs.set(l.soItemId, kd); }
        kd.add(l.soDocNo);
      }
    }
  }
  /* Expand a set of line ids to include every same-SO sibling line (sofa only;
     in General the input set is returned unchanged). */
  const expandSofaSiblings = (ids: Iterable<string>): Set<string> => {
    const out = new Set<string>();
    for (const id of ids) {
      out.add(id);
      if (view === 'sofa') {
        for (const d of lineIdToDocs.get(id) ?? []) for (const sib of docToLineIds.get(d) ?? []) out.add(sib);
      }
    }
    return out;
  };

  /* Toggle one SO order-line (General = just that line; Sofa = its whole set). */
  const toggleSelectLine = (soItemId: string) => {
    const group = expandSofaSiblings([soItemId]);
    setSelected((prev) => {
      const next = new Set(prev);
      const allOn = [...group].every((k) => next.has(k));
      for (const k of group) { if (allOn) next.delete(k); else next.add(k); }
      return next;
    });
  };
  /* Parent toggle: select / deselect every shortage line beneath the given
     line ids (used by the Model + Variant parent checkboxes). */
  const setLinesSelected = (ids: string[], on: boolean) => {
    const group = expandSofaSiblings(ids);
    setSelected((prev) => {
      const next = new Set(prev);
      for (const k of group) { if (on) next.add(k); else next.delete(k); }
      return next;
    });
  };

  // View-agnostic counts the header / select-all / summary read from — now
  // line-based (each shortage SO order-line is one unit).
  const shortCount = allShortageLineIds.length;
  const selectedShortCount = allShortageLineIds.filter((id) => selected.has(id)).length;

  const allShortSelected = shortCount > 0 && selectedShortCount === shortCount;
  const someShortSelected = selectedShortCount > 0 && !allShortSelected;
  const toggleSelectAll = () => {
    if (allShortSelected) { setSelected(new Set()); return; }
    setSelected(new Set(allShortageLineIds));
  };

  /* One-click backfill of warehouses onto older SOs that have none (derived
     from each SO's State). Fixes the "—" warehouse on SOs placed before per-line
     warehouse routing / via paths that sent no address. Admin-only. */
  const onBackfillWarehouses = async () => {
    if (backfilling) return;
    setBackfilling(true);
    try {
      const res = await authedFetch<{ filled: number; skipped: number; orders: number }>(
        '/mfg-sales-orders/backfill-warehouses', { method: 'POST' },
      );
      setDialog({
        kind: 'info',
        title: 'Warehouses re-bound',
        body: `Filled ${res.filled} order${res.filled === 1 ? '' : 's'} from their State.${res.skipped > 0 ? ` ${res.skipped} skipped — no / unmapped State (set a location on those SOs, or add the State to State→Warehouse mappings).` : ''}`,
      });
      void q.refetch();
    } catch (e) {
      setDialog({ kind: 'info', title: 'Backfill failed', body: userErrorText(e, 'Refresh to check, then try again.') });
    } finally {
      setBackfilling(false);
    }
  };

  /* Proceed PO — gather the selected shortage lines and open the confirm dialog
     so the operator can OPTIONALLY pick one Expected Delivery date for the whole
     batch. Nothing ticked orders nothing (owner, 4 Nov 2026). */
  const onProceed = () => {
    const { picks, orderedCodes, units } = view === 'sofa'
      ? gatherSofa(shortageSkus, true)
      : gatherShortages(shortageSkus, true);
    if (picks.length === 0) {
      setDialog({ kind: 'info', title: 'Nothing to order', body: 'No uncovered (shortage) lines in the current selection / window.' });
      return;
    }
    setProceedExpectedAt('');
    setDialog({ kind: 'confirm', picks, orderedCodes, count: picks.length, units });
  };

  const basisLabel = dateBasis === 'processing' ? 'Processing Date' : dateBasis === 'soDate' ? 'SO Date' : dateBasis === 'orderBy' ? 'Order-by' : 'Delivery';
  const windowLabel = hasWindow ? `${basisLabel} ${dateFrom || '…'} → ${dateTo || '…'}` : '';

  /* The report table is now the shared <DataTable> (owner 2026-09-11 — "MRP
     table 也要有其他 table 那些功能": freeze row title, per-column filter, sort,
     column show/hide, export, Reset layout). MRP was the last list keeping a
     hand-built Model -> Variant -> SO <table>, which is exactly why the frozen
     header never worked here (docs/bugs/0753, 0768 — the standalone hook fought
     this page's no-page-scroll layout twice). Migrating onto DataTable inherits
     its proven freeze + funnel filters at once and retires the odd-table-out.

     The TOP-LEVEL row (one per Model / SO / colour variant) is a DataTable row
     described by `columns` below; the Model -> Variant -> SO drilldown renders
     inside `expandable.render` (ModelDrilldown), unchanged. Selection stays at
     the SO-LINE level (soItemId) exactly as before — the leading `select` column
     is a custom cell + header so it keeps the parent indeterminate state and the
     select-all; the fine per-line checkboxes live in the drilldown. Nothing in
     the Proceed-PO / idempotency path changed. */
  const isSofa = view === 'sofa';
  const columns: Column<ModelGroup>[] = [
    {
      key: 'select', label: '', width: '38px', align: 'center',
      alwaysVisible: true, disableSort: true, disableFilter: true,
      renderHeader: () => (
        <input
          type="checkbox"
          aria-label="Select all shortage rows"
          title="Select all shortage rows"
          disabled={shortCount === 0}
          checked={allShortSelected}
          ref={(el) => { if (el) el.indeterminate = someShortSelected; }}
          onChange={toggleSelectAll}
          onClick={(e) => e.stopPropagation()}
        />
      ),
      render: (g) => {
        const ids = g.variants.flatMap(shortageLineIdsOf);
        /* An empty element, not null: DataTable prints a dash for null, which read as a blank warehouse beside the
           Warehouse column on every covered row. */
        if (ids.length === 0) return <span />;
        const sel = ids.filter((id) => selected.has(id));
        const all = sel.length === ids.length;
        const some = sel.length > 0 && !all;
        return (
          <input
            type="checkbox"
            checked={all}
            ref={(el) => { if (el) el.indeterminate = some; }}
            onChange={(e) => setLinesSelected(ids, e.target.checked)}
            onClick={(e) => e.stopPropagation()}
            aria-label={`Select all shortage lines under ${g.itemCode}`}
          />
        );
      },
    },
    {
      /* Where the goods are, not where the order sits: an order is not tied to a warehouse (owner, 5 Nov 2026). */
      key: 'warehouse', label: 'In stock at', width: '170px',
      getValue: (g) => stockWhereText(g.variants),
      render: (g) => {
        const text = stockWhereText(g.variants);
        return text ? <span className={styles.whTag}>{text}</span> : <span className={styles.whNone}>—</span>;
      },
    },
    /* Shown by default since the table opens in this order (owner, 4 Nov 2026). */
    {
      key: 'deliveryDate', label: 'Delivery Date', group: 'Logistics',
      width: '140px', exportFormat: 'date',
      getValue: (g) => groupEarliestDate(g, 'delivery') ?? '',
      render: (g) => fmtDate(groupEarliestDate(g, 'delivery')),
    },
    {
      key: 'itemCode', label: isSofa ? 'Sales Order' : 'Item Code', width: '160px',
      getValue: (g) => g.itemCode,
      render: (g) => <span className={styles.codeCell}>{g.itemCode}</span>,
    },
    /* Every non-sofa tab shows the SO no beside the item code (owner 2026-09-11:
       "bedframe 需要和 sofa 一样显示 SO no", then "mattress, accessories, other 也要
       加上 sales order"). Sofa's lead column already IS the SO (groupBySo). The
       other tabs group by item/variant and a row can serve MORE THAN ONE order
       (bedframe pools by colour; mattress/accessory pool by model), so this shows
       the first SO doc no + "+N" when shared, with the full list in the drilldown. */
    ...(!isSofa
      ? [{
          key: 'soNo', label: 'Sales Order', width: '150px',
          getValue: (g: ModelGroup) =>
            [...new Set(g.variants.flatMap((v) => v.lines.map((l) => l.soDocNo)))].join(', '),
          render: (g: ModelGroup) => {
            const docs = [...new Set(g.variants.flatMap((v) => v.lines.map((l) => l.soDocNo)))];
            return docs.length === 0
              ? '—'
              : <span className={styles.codeCell}>{docs[0]}{docs.length > 1 ? ` +${docs.length - 1}` : ''}</span>;
          },
        }] satisfies Column<ModelGroup>[]
      : []),
    /* Owner, 3 Nov 2026: every row names its project and customer, searchable (the toolbar search) and filterable
       (the column funnel). A row serving several orders shows the first and "+N"; the drilldown lists each. */
    {
      key: 'project', label: 'Project', width: '230px', className: 'whitespace-normal break-words align-top',
      getValue: (g) => groupDistinct(g, mrpProjectLabel).join(', '),
      render: (g) => {
        const ps = groupDistinct(g, mrpProjectLabel);
        return ps.length === 0 ? <span className={styles.whNone}>—</span> : <span>{ps[0]}{ps.length > 1 ? ` +${ps.length - 1}` : ''}</span>;
      },
    },
    {
      key: 'customer', label: 'Customer', width: '180px', className: 'whitespace-normal break-words align-top',
      getValue: (g) => groupDistinct(g, (l) => l.debtorName ?? '').join(', '),
      render: (g) => {
        const cs = groupDistinct(g, (l) => l.debtorName ?? '');
        return cs.length === 0 ? <span className={styles.whNone}>—</span> : <span>{cs[0]}{cs.length > 1 ? ` +${cs.length - 1}` : ''}</span>;
      },
    },
    {
      key: 'description', label: 'Description',
      // Bounded + wrapping: bedframe variant specs (fabric / divan / gap / seat
      // heights / special notes) are long, and DataTable cells default to
      // nowrap+ellipsis (2026-05-08). Without a width Description was the elastic
      // column — it stretched to the longest line and absorbed every other
      // column's resize. A fixed width + `whitespace-normal` wraps the text and
      // stops the row from running off the right edge (owner 2026-09-11).
      width: '360px', className: 'whitespace-normal break-words align-top',
      getValue: (g) => g.description ?? '',
      render: (g) => {
        const named = g.variants.some((v) => v.variantKey !== '');
        const count = g.variants.length;
        return (
          <span className={styles.descCell}>
            {g.description ?? '—'}
            {view === 'bedframe'
              ? (g.variants[0]?.variantLabel ? <span className={styles.variantTag}>{g.variants[0]!.variantLabel}</span> : null)
              : (named ? <span className={styles.countTag}>{count} variant{count === 1 ? '' : 's'}</span> : null)}
          </span>
        );
      },
    },
    /* A row whose every line is done needs nothing: a dash, not 0 (walk W3-16). */
    { key: 'qtyNeeded', label: 'Qty Needed', width: '120px', align: 'right', className: styles.num, getValue: (g) => g.qtyNeeded, render: (g) => (g.qtyNeeded > 0 ? fmtQty(g.qtyNeeded) : '—') },
    { key: 'stock', label: 'Stock', width: '110px', align: 'right', className: styles.num, getValue: (g) => g.stock, render: (g) => fmtQty(g.stock) },
    { key: 'poOutstanding', label: 'PO Outstanding', width: '150px', align: 'right', className: styles.num, getValue: (g) => g.poOutstanding, render: (g) => g.poOutstanding || '—' },
    {
      key: 'shortage', label: 'Shortage', width: '120px', align: 'right', className: styles.num,
      getValue: (g) => g.shortage,
      render: (g) => (g.shortage > 0 ? <span className={styles.shortNum}>{g.shortage}</span> : '—'),
    },
    /* Planning dates (owner 2026-09-17) — default-hidden, opt-in from the Columns
       drawer. A Model row can span several SO lines, so each shows the EARLIEST of
       the group's lines on that basis (the leading edge the plan sorts by, the per-
       line dates stay in the drilldown). Grouped under Logistics so the three sit
       together beside Warehouse; "—" when no line carries that date. */
    {
      key: 'processingDate', label: 'Processing Date', group: 'Logistics',
      width: '150px', defaultHidden: true, exportFormat: 'date',
      getValue: (g) => groupEarliestDate(g, 'processing') ?? '',
      render: (g) => fmtDate(groupEarliestDate(g, 'processing')),
    },
    {
      key: 'soDate', label: 'SO Date', group: 'Logistics',
      width: '130px', defaultHidden: true, exportFormat: 'date',
      getValue: (g) => groupEarliestDate(g, 'soDate') ?? '',
      render: (g) => fmtDate(groupEarliestDate(g, 'soDate')),
    },
  ];

  /* A non-empty search force-opens every shown model so the match is visible
     without a manual drill (the drilldown searches child lines too). Otherwise
     the page's own expand/collapse state (Collapse/Expand-all, chevrons) drives
     DataTable through its controlled-expansion API. */
  const modelExpandedIds = forceOpen
    ? new Set(displayModels.map((m) => m.groupKey))
    : expandedModels;

  const phonePage = () => {
    const rows = mrpPhoneOrder(displayModels);
    const controls = {
      selected, lineSupplier, onToggleLine: toggleSelectLine, onSetLinesSelected: setLinesSelected,
      renderSupplier: (sku: MrpSku, ln: MrpLine) => (
        <LineSupplierCell suppliers={sku.suppliers} planned={ln.plannedSupplier} itemCode={sku.itemCode} description={sku.description}
          chosenSupplierId={lineSupplier[ln.soItemId] ?? null} onSupplierChange={(sid) => setLineSupplierId(ln.soItemId, sid)} />
      ),
      warehouses: lineWarehouse.warehouses, onWarehouse: lineWarehouse.change,
    };
    const toOrder = models.filter((m) => m.shortage > 0).length;
    const tabLabel = activeView.label;
    return (
      <MrpPhone
        tabs={views.map((v) => ({
          value: v.value,
          label: v.label,
          toOrder: v.value === view ? toOrder : computeTabModels(allQ.data, v, unfiltered).models.filter((m) => m.shortage > 0).length,
        }))}
        view={view}
        onView={(v) => { tabPicked.current = true; switchView(v); }}
        computedAt={data?.computedAt ?? null}
        refreshing={regenerate.isPending || q.isFetching}
        onRefresh={() => regenerate.mutate(undefined, { onSettled: () => { void q.refetch(); } })}
        search={search}
        onSearch={setSearch}
        filters={{
          dateBasis, dateFrom, dateTo, onDateBasis: setDateBasis, onFrom: setDateFrom, onTo: setDateTo,
          warehouses: data?.warehouses ?? [], warehouseId, onWarehouse: setWarehouseId,
          showUndated, onShowUndated: setShowUndated, poMode, onPoMode: setPoMode,
        }}
        onlyShort={onlyShort}
        onOnlyShort={setOnlyShort}
        counts={{ toOrder, all: models.length }}
        loading={q.isLoading}
        error={q.isError ? (userErrorText(q.error, 'Failed to load')) : null}
        emptyText={search.trim() ? `No rows match "${search.trim()}" on this tab.`
          : onlyShort ? 'Nothing needs ordering on this tab.'
          : hasWindow ? 'No demand delivering in this window.'
          : 'No open Sales-Order demand for this filter.'}
        cards={rows.map((g) => ({
          group: g,
          isSofa,
          today: todayMyt(),
          controls,
          open: openCards.has(g.groupKey),
          onToggleOpen: () => setOpenCards((prev) => { const next = new Set(prev); if (next.has(g.groupKey)) next.delete(g.groupKey); else next.add(g.groupKey); return next; }),
          riders: isSofa ? (accessoryBySoDoc.get(g.itemCode) ?? []) : [],
        }))}
        menu={[
          { label: `Export ${tabLabel} tab`, onSelect: onExportCurrentTab, disabled: exporting },
          { label: 'Export all tabs', onSelect: onExportWorkbook, disabled: exporting },
          { label: 'Show all details on every card', onSelect: () => setOpenCards(new Set(rows.map((g) => g.groupKey))), disabled: rows.length === 0 },
          { label: 'Hide all details', onSelect: () => setOpenCards(new Set()), disabled: openCards.size === 0 },
          { label: 'Table view', onSelect: () => setTableOnPhone(true), disabled: false },
          ...(canWriteScmConfig ? [{ label: 'Lead times', onSelect: () => setShowLeadTimes(true), disabled: false }] : []),
          ...(isAdmin ? [{ label: 'Re-bind warehouses on old orders', onSelect: () => void onBackfillWarehouses(), disabled: backfilling }] : []),
        ]}
        tickableCount={shortCount}
        pickedCount={selectedShortCount}
        onTickAll={toggleSelectAll}
        proceeding={createPos.isPending}
        onProceed={onProceed}
      />
    );
  };

  const dialogs = (
    <>
      {/* In-app result dialog — Commander 2026-05-29: confirm/result inside the
          page, not a browser alert. The 'confirm' kind is the Proceed-PO step
          that lets the operator OPTIONALLY pick one Expected Delivery date. */}
      {dialog && dialog.kind === 'confirm' && (
        <div className={styles.dialogBackdrop} onClick={() => setDialog(null)}>
          <div className={styles.dialog} onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
            <h2 className={styles.dialogTitle}>Make PO</h2>
            <p className={styles.dialogBody}>
              Generate purchase orders for {dialog.count} {dialog.count === 1 ? 'line' : 'lines'}
              {' '}({dialog.units} {dialog.units === 1 ? 'unit' : 'units'}) in{' '}
              {poMode === 'combined' ? 'Combined (one PO per supplier)' : 'Per SO (one PO per SO, for each supplier)'} mode.
            </p>
            <label className={styles.dialogField}>
              <span className={styles.filterLabel}>Expected Delivery (optional — leave blank to use each SO's own date)</span>
              <DateField
                fullWidth
                value={proceedExpectedAt}
                onChange={setProceedExpectedAt}
                aria-label="Expected delivery date"
                title="Apply one delivery date to the whole batch (PO header + every line). Leave blank to keep each SO's own date."
              />
            </label>
            <div className={styles.dialogActions}>
              <Button type="button" variant="secondary" onClick={() => setDialog(null)}>Cancel</Button>
              <Button
                type="button"
                variant="secondary"
                disabled={createPos.isPending}
                title="Save the POs as drafts to check before they are sent"
                onClick={() => {
                  const { picks, orderedCodes } = dialog;
                  setDialog(null);
                  runCreatePos(picks, orderedCodes, proceedExpectedAt || undefined, true);
                }}
              >
                Save as Draft
              </Button>
              <Button
                type="button"
                variant="primary"
                disabled={createPos.isPending}
                onClick={() => {
                  const { picks, orderedCodes } = dialog;
                  setDialog(null);
                  runCreatePos(picks, orderedCodes, proceedExpectedAt || undefined);
                }}
              >
                {createPos.isPending ? 'Processing…' : 'Confirm'}
              </Button>
            </div>
          </div>
        </div>
      )}
      {dialog && dialog.kind !== 'confirm' && (
        <div className={styles.dialogBackdrop} onClick={() => setDialog(null)}>
          <div className={styles.dialog} onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
            <h2 className={styles.dialogTitle}>{dialog.title}</h2>
            <p className={styles.dialogBody}>{dialog.body}</p>
            <div className={styles.dialogActions}>
              {dialog.kind === 'created' ? (
                <>
                  <Button type="button" variant="secondary" onClick={() => setDialog(null)}>Stay here</Button>
                  <Button type="button" variant="primary" onClick={() => { setDialog(null); navigate('/scm/purchase-orders'); }}>
                    Open Purchase Orders
                  </Button>
                </>
              ) : (
                <Button type="button" variant="primary" onClick={() => setDialog(null)}>OK</Button>
              )}
            </div>
          </div>
        </div>
      )}

      {showLeadTimes && (
        <LeadTimesDialog
          onClose={() => setShowLeadTimes(false)}
          warehouses={data?.warehouses ?? []}
        />
      )}
    </>
  );

  if (isPhone && !tableOnPhone) return <>{phonePage()}{dialogs}</>;

  return (
    <div className="space-y-4">
      {isPhone && <button type="button" className={TOOLBAR_BTN} onClick={() => setTableOnPhone(false)}>Card view</button>}
      <PageHeader
        eyebrow="Planning"
        title="MRP · stock status"
        actions={
          <>
            {/* Group 1 — VIEW SWITCH: segmented toggle, one connected control with
                the active option highlighted (same semantics as Create-PO-from-SO).
                Reskinned to the reference FilterPills slab. */}
            <div
              className="inline-flex items-center gap-0.5 rounded-md border border-border bg-surface p-1 shadow-stone"
              role="group"
              aria-label="PO generation mode"
            >
              {([
                { mode: 'combined' as const, label: 'Combined', title: 'One PO per supplier' },
                { mode: 'per-so' as const, label: 'Per SO', title: 'One PO per SO, for each supplier' },
              ]).map(({ mode, label, title }) => (
                <button
                  key={mode}
                  type="button"
                  data-active={poMode === mode}
                  onClick={() => setPoMode(mode)}
                  title={title}
                  className={
                    poMode === mode
                      ? 'whitespace-nowrap rounded bg-primary px-3.5 py-1.5 max-sm:min-h-11 text-[11px] font-semibold uppercase tracking-wider text-white shadow-sm transition-all duration-150'
                      : 'whitespace-nowrap rounded px-3.5 py-1.5 max-sm:min-h-11 text-[11px] font-semibold uppercase tracking-wider text-ink-secondary transition-all duration-150 hover:bg-primary-soft hover:text-primary'
                  }
                >
                  {label}
                </button>
              ))}
            </div>

            <span className="hidden h-5 w-px self-center bg-border sm:block" aria-hidden="true" />

            {/* Group 2 — UTILITIES: lighter, secondary buttons grouped together. */}
            <div className="inline-flex items-center gap-1.5" role="group" aria-label="Table utilities">
              <button type="button" className={TOOLBAR_BTN} onClick={collapseAll}>Collapse</button>
              <button type="button" className={TOOLBAR_BTN} onClick={expandAll}>Expand</button>
              <button type="button" className={TOOLBAR_BTN} onClick={() => void q.refetch()} disabled={q.isFetching}>
                <RefreshCw {...ICON} className={q.isFetching ? 'animate-spin' : undefined} /> Refresh
              </button>
              {/* The report's Export button (the shared DataTable's own, wired via
                  `onExport` below) downloads the v7 workbook — one sheet per
                  category tab, in the owner-approved layout. The per-tab variant
                  sits in the DataTable's own toolbar (`toolbarExtra` below),
                  beside Export/Columns rather than up here. */}
              {/* Server-side Regenerate — recompute + save the stored planning
                  snapshot (option B). Distinct from Refresh, which only re-reads. */}
              <button type="button" className={TOOLBAR_BTN} onClick={() => regenerate.mutate()} disabled={regenerate.isPending}
                title="Recompute the MRP plan from current stock, orders and deliveries, and save it">
                <RefreshCw {...ICON} className={regenerate.isPending ? 'animate-spin' : undefined} /> {regenerate.isPending ? 'Recalculating…' : 'Recalculate'}
              </button>
              {data?.stored && data.computedAt && (
                <span className="inline-flex items-center gap-1 text-xs opacity-70" title="When this plan was last calculated">
                  <Clock {...ICON} /> as of {fmtDateTime(data.computedAt)}
                </span>
              )}
              {isAdmin && (
                <button type="button" className={TOOLBAR_BTN} onClick={onBackfillWarehouses} disabled={backfilling}
                  title="Give older sales orders without a warehouse one, from each order's state">
                  {backfilling ? 'Reassigning…' : 'Reassign warehouse'}
                </button>
              )}
              {/* Lead Times is SCM master-data config (order-N-days-early per
                  category), so it gates on canWriteScmConfig — the same
                  position-driven "may write SCM config" answer SO Maintenance
                  uses — NOT isAdmin, which only Owner/IT-Admin ('*') pass. That
                  left Procurement/Operation unable to set the lead times their
                  own Proceed PO consumes. */}
              {canWriteScmConfig && (
                <button type="button" className={TOOLBAR_BTN} onClick={() => setShowLeadTimes(true)}
                  title="Set how many days early each category's PO is ordered (applied when you press Make PO)">
                  <Clock {...ICON} /> Lead Times
                </button>
              )}
            </div>
          </>
        }
        primaryAction={
          /* Group 3 — PRIMARY CTA: the strongest action, far right. */
          <Button
            type="button"
            variant="primary"
            icon={<ShoppingCart {...ICON} />}
            disabled={createPos.isPending || selectedShortCount === 0}
            onClick={onProceed}
            title={
              selectedShortCount > 0 ? 'Order the selected SKUs' : 'Tick the lines to order first'
            }
          >
            {createPos.isPending
              ? 'Processing…'
              : `Make PO (${selectedShortCount})`}
          </Button>
        }
      />

      {/* Tabs — Commander 2026-06-15: one tab per category (Service excluded).
          The LIST comes from the response's own `categories` (mrp-views.ts), so
          a category the catalogue holds can never be one this page cannot show.
          Underline strip matching the shared <TabStrip>; hand-rolled so the
          tablist/tab/aria-selected semantics this page already had survive. */}
      <div className="no-scrollbar flex items-center gap-1 overflow-x-auto w-fit max-w-full rounded-lg border border-border bg-surface px-1 [&>*]:shrink-0" role="tablist">
        {views.map((t) => (
          <button key={t.value} type="button" role="tab" aria-selected={view === t.value}
            data-active={view === t.value} onClick={() => switchView(t.value)}
            className={
              view === t.value
                ? 'relative -mb-px flex items-center gap-2 whitespace-nowrap border-b-2 border-primary px-4 py-2.5 text-[12px] font-semibold text-primary transition-colors'
                : 'relative -mb-px flex items-center gap-2 whitespace-nowrap border-b-2 border-transparent px-4 py-2.5 text-[12px] font-semibold text-ink-secondary transition-colors hover:text-ink'
            }>
            {t.label}
          </button>
        ))}
      </div>

      {/* Summary pills removed (Commander 2026-06-15 — "那个不需要,删掉"); the
          active date-window chip stays since it reflects the live filter. */}
      {data && hasWindow && (
        <div className="flex flex-wrap gap-3">
          <span className="inline-flex max-w-full items-center gap-1.5 rounded-md border border-border bg-surface px-3 py-2 text-[13px] font-semibold text-ink shadow-stone">
            <CalendarRange {...ICON} /> Window {windowLabel}
          </span>
        </div>
      )}

      {/* Filters — switchable date basis drives the window; Warehouse over
          Category on the right. Category sub-filter only on the General tab. */}
      <div className={styles.filterRow}>
        {/* Search (owner 2026-09-11) moved into the DataTable toolbar (its
            `search` slot) so it sits with the column funnels / Reset, like every
            other list. Still client-side narrowing of the current tab — the
            matching still runs through matchModel over code / description /
            module label / each SO line's doc no + customer, and a hit force-opens
            the row (modelExpandedIds). */}
        <label className={styles.filterField}>
          <span className={styles.filterLabel}>Date</span>
          <select className={styles.filterSelect} value={dateBasis}
            onChange={(e) => setDateBasis(e.target.value as typeof dateBasis)}
            title="Which date the From–To window filters on">
            <option value="delivery">Delivery date</option>
            <option value="orderBy">Order-by date</option>
            <option value="processing">Processing date</option>
            <option value="soDate">SO date</option>
          </select>
        </label>
        <label className={styles.filterField}>
          <span className={styles.filterLabel}>from</span>
          <DateField value={dateFrom} onChange={setDateFrom} aria-label="From date" />
        </label>
        <label className={styles.filterField}>
          <span className={styles.filterLabel}>to</span>
          <DateField value={dateTo} onChange={setDateTo} aria-label="To date" />
        </label>
        {hasWindow && (
          <button type="button" className={TOOLBAR_BTN}
            onClick={() => { setDateFrom(''); setDateTo(''); }}>Clear window</button>
        )}
        <label className={styles.filterField} title="Show SO lines that have no delivery date (not ready to order)">
          <input type="checkbox" checked={showUndated} onChange={(e) => setShowUndated(e.target.checked)} />
          <span className={styles.filterLabel}>Show no-date</span>
        </label>
        <label className={styles.filterField} title="Hide fully-covered rows — show only what still needs ordering">
          <input type="checkbox" checked={onlyShort} onChange={(e) => setOnlyShort(e.target.checked)} />
          <span className={styles.filterLabel}>Only shortages</span>
        </label>
        {/* Commander 2026-05-29 — "排版整理一下": Warehouse + Category used to sit
            in a right-aligned vertical stack (pushed by a spacer), which read as
            mis-indented. Flattened into the same left-aligned wrapping row as the
            date/checkbox filters so everything lines up on one consistent grid. */}
        <label className={styles.filterField}>
          <span className={styles.filterLabel}>Warehouse</span>
          <select className={styles.filterSelect} value={warehouseId} onChange={(e) => setWarehouseId(e.target.value)}>
            <option value="all">All warehouses</option>
            {sortByText(data?.warehouses ?? []).map((w) => (
              <option key={w.id} value={w.id}>{w.code}</option>
            ))}
          </select>
        </label>
        {/* Category sub-filter removed — each tab IS its own category now (M1). */}
      </div>

      {/* Report table — the shared DataTable. Top-level rows are Models / SOs /
          colour variants (the `columns` above); the Model -> Variant -> SO
          drilldown renders inside expandable.render (ModelDrilldown). Frozen
          header, per-column funnel filters, sort, column show/hide, CSV export
          and Reset layout all come from DataTable — the parity the owner asked
          for, and the freeze that never worked on the hand-built table. */}
      <LineWarehouseContext.Provider value={lineWarehouse}>
      <DataTable<ModelGroup>
        tableId="mrp"
        documentLabel="MRP · Stock Status"
        /* Fixed column widths (owner 2026-09-11): resizing a column grows only
           that column and scrolls horizontally, instead of squeezing the others. */
        fixedColumnWidths
        columns={columns}
        rows={data ? displayModels : null}
        loading={q.isLoading}
        error={q.isError ? (userErrorText(q.error, 'Failed to load')) : null}
        getRowKey={(g) => g.groupKey}
        getRowClassName={(g) => (g.shortage > 0 ? styles.rowShort : g.poOutstanding > 0 ? styles.rowOrdered : undefined)}
        exportName={`mrp-${view}`}
        /* The Export button downloads the v7 workbook (a sheet per category tab),
           not this tab's grid CSV — see onExportWorkbook. */
        exportLabel="Export all"
        onExport={onExportWorkbook}
        toolbarExtra={
          <button type="button" className={TOOLBAR_BTN} onClick={onExportCurrentTab} disabled={exporting}
            title={`Download only the ${views.find((v) => v.value === view)?.label ?? view} tab as a workbook`}>
            <Download {...ICON} /> Export current tab ({displayModels.length})
          </button>
        }
        search={{
          value: search,
          onChange: setSearch,
          placeholder: isSofa ? 'SO no, customer, model…' : 'Code, description, SO no, customer…',
          debounceMs: 0,
          scope: 'loaded',
        }}
        expandable={{
          rowKey: (g) => g.groupKey,
          expandedIds: modelExpandedIds,
          onExpandedChange: setExpandedModels,
          render: (g) => (
            <ModelDrilldown
              group={g}
              expandedVariants={expandedVariants}
              onToggleVariant={toggleVariant}
              forceOpen={forceOpen}
              selected={selected}
              onToggleLine={toggleSelectLine}
              onSetLinesSelected={setLinesSelected}
              lineSupplier={lineSupplier}
              onLineSupplierChange={setLineSupplierId}
              flatModules={isSofa}
              variantAtL1={view === 'bedframe'}
              accessoryRiders={isSofa ? (accessoryBySoDoc.get(g.itemCode) ?? []) : []}
            />
          ),
        }}
        emptyLabel={
          search.trim() ? `No rows match "${search.trim()}" on this tab.`
          : onlyShort ? 'Nothing needs ordering — everything in view is covered.'
          : hasWindow ? 'No demand delivering in this window.'
          : 'No open Sales-Order demand for this filter.'
        }
      />
      </LineWarehouseContext.Provider>

      {dialogs}
    </div>
  );
};

/* Per-shortage-line supplier dropdown (Commander 2026-05-31). Each shortage SO
   line picks its own supplier, defaulting to the SKU's main supplier; different
   lines of the same SKU MAY differ. Every other active supplier follows; picking
   one binds it to the SKU, so the PO can be raised (owner, 4 Nov 2026). */
const LineSupplierCell = ({ suppliers, planned, chosenSupplierId, onSupplierChange, itemCode, description }: {
  suppliers: MrpSku['suppliers']; chosenSupplierId: string | null;
  /* The supplier picked on the project's SO tab: the line starts on it, bound to the SKU or not. */
  planned?: MrpSku['lines'][number]['plannedSupplier'];
  onSupplierChange: (supplierId: string) => void;
  itemCode: string; description: string | null;
}) => {
  const all = useSuppliers({ status: 'ACTIVE' }).data ?? [];
  const bind = useCreateBinding();
  const [refusal, setRefusal] = useState<string | null>(null);
  const defaultSupplierId = planned?.supplierId ?? suppliers.find((s) => s.isMain)?.supplierId ?? suppliers[0]?.supplierId ?? '';
  const others = all.filter((s) => !suppliers.some((b) => b.supplierId === s.id));
  const pick = async (id: string): Promise<void> => {
    setRefusal(null);
    try {
      if (others.some((s) => s.id === id)) {
        await bind.mutateAsync({ supplierId: id, materialKind: 'mfg_product', itemCode, materialName: description || itemCode, supplierSku: itemCode, isMainSupplier: suppliers.length === 0 });
      }
      onSupplierChange(id);
    } catch (e) {
      setRefusal(userErrorText(e, 'The supplier could not be bound.'));
    }
  };
  return (
    <>
      <select
        className={styles.supplierSelect}
        value={chosenSupplierId ?? defaultSupplierId}
        disabled={bind.isPending}
        onChange={(e) => void pick(e.target.value)}
        onClick={(e) => e.stopPropagation()}
        title="Supplier for this SO line — defaults to the SKU's main supplier"
      >
        {!defaultSupplierId && !chosenSupplierId && <option value="">Pick a supplier</option>}
        {suppliersMainFirst(suppliers).map((s) => (
          <option key={s.supplierId} value={s.supplierId}>
            {s.name}{s.isMain ? ' ★' : ''} · {s.code}
          </option>
        ))}
        {others.length > 0 && <optgroup label="Other suppliers">{others.map((s) => <option key={s.id} value={s.id}>{s.name} · {s.code}</option>)}</optgroup>}
      </select>
      {refusal && <span role="alert" className={styles.noSupplier}>{refusal}</span>}
    </>
  );
};

/* All shortage line ids beneath a variant (sku). */
const shortageLineIdsOf = (s: MrpSku): string[] =>
  s.lines.filter((l) => l.source === 'shortage' && l.shortageQty > 0 && l.soItemId).map((l) => l.soItemId);

/* One sofa-cover rider: an ACCESSORY shortage line on a sofa SO, carried with
   its owning SKU so the row can show the supplier + code alongside the SO line. */
type AccessoryRider = { sku: MrpSku; line: MrpLine };

/* The drilldown body under a Model / SO / colour-variant row — rendered inside
   DataTable's full-width expanded cell (the top-level row itself is a DataTable
   row now, drawn by `columns`). Sofa = one SofaSoTable; single-variant model =
   its SO orders directly; multi-variant model = variant sub-rows, each
   expandable to its SO orders. Selection + supplier stay on each SO ORDER LINE;
   the Variant checkboxes are parent toggles, exactly as before. */
const ModelDrilldown = ({
  group, expandedVariants, onToggleVariant, forceOpen,
  selected, onToggleLine, onSetLinesSelected, lineSupplier, onLineSupplierChange,
  flatModules, variantAtL1, accessoryRiders,
}: {
  group: ModelGroup;
  expandedVariants: Set<string>;
  onToggleVariant: (key: string) => void;
  /* A search hit force-opens every variant so the match is visible without a
     second drill (the Model row itself is opened via modelExpandedIds). */
  forceOpen?: boolean;
  selected: Set<string>;
  onToggleLine: (soItemId: string) => void;
  onSetLinesSelected: (ids: string[], on: boolean) => void;
  lineSupplier: Record<string, string>;
  onLineSupplierChange: (soItemId: string, supplierId: string) => void;
  flatModules?: boolean;
  /* BF-FLAT — bedframe groups are single-variant (one colour each); its colour
     already shows on the Model row, so skip the redundant spec label here. */
  variantAtL1?: boolean;
  /* Sofa only — the cover / pillow shortage lines on this SO, shown under the
     sofa modules so the operator sees them ride onto the order (empty otherwise). */
  accessoryRiders?: AccessoryRider[];
}) => {
  // Sofa (M-S1): one table per SO, module + its order-line detail on one row.
  if (flatModules) {
    return (
      <div className={styles.drilldown}>
        <SofaSoTable group={group} selected={selected} onToggleLine={onToggleLine}
          lineSupplier={lineSupplier} onLineSupplierChange={onLineSupplierChange}
          accessoryRiders={accessoryRiders ?? []} />
      </div>
    );
  }
  const single = group.variants.length === 1;
  const onlyVariant = group.variants[0]!;
  // Single-variant model (mattress / accessory / one bedframe colour) → its SO
  // orders directly (2-level). The variant spec shows as a label above them.
  if (single) {
    return (
      <div className={styles.drilldown}>
        {!variantAtL1 && onlyVariant.variantLabel && (
          <div className={styles.singleSpec}>
            <span className={styles.variantBranch}>↳</span>
            <span className={styles.variantTag}>{onlyVariant.variantLabel}</span>
          </div>
        )}
        <OrderLines sku={onlyVariant} selected={selected} onToggleLine={onToggleLine}
          lineSupplier={lineSupplier} onLineSupplierChange={onLineSupplierChange} />
      </div>
    );
  }
  // Multi-variant model → variant sub-rows, each expandable to its SO orders.
  // Its own labelled sub-table (the Model row's numbers live one level up now).
  return (
    <div className={styles.drilldown}>
      <table className={styles.childTable}>
        <thead>
          <tr>
            <th className={styles.colSelect} />
            <th className={styles.colCaret} />
            <th>Variant</th>
            <th className={styles.num}>Qty Needed</th>
            <th className={styles.num}>Stock</th>
            <th className={styles.num}>PO Outstanding</th>
            <th className={styles.num}>Shortage</th>
          </tr>
        </thead>
        <tbody>
          {group.variants.map((v) => {
            const k = rowKey(v);
            const vShort = v.shortage > 0;
            const vOpen = forceOpen || expandedVariants.has(k);
            // Variant parent checkbox — over this variant's shortage lines.
            const vLineIds = shortageLineIdsOf(v);
            const vSel = vLineIds.filter((id) => selected.has(id));
            const vAllSel = vLineIds.length > 0 && vSel.length === vLineIds.length;
            const vSomeSel = vSel.length > 0 && !vAllSel;
            return (
              <FragmentRow key={k}>
                <tr className={`${styles.variantRow} ${vShort ? styles.variantRowShort : ''}`} onClick={() => onToggleVariant(k)}>
                  <td className={styles.colSelect} onClick={(e) => e.stopPropagation()}>
                    {vLineIds.length > 0 && (
                      <input
                        type="checkbox"
                        checked={vAllSel}
                        ref={(el) => { if (el) el.indeterminate = vSomeSel; }}
                        onChange={(e) => onSetLinesSelected(vLineIds, e.target.checked)}
                        aria-label={`Select all shortage lines under ${v.variantLabel ?? v.itemCode}`}
                      />
                    )}
                  </td>
                  <td className={styles.colCaret}>
                    {vOpen ? <ChevronDown {...ICON} /> : <ChevronRight {...ICON} />}
                  </td>
                  <td className={styles.variantDescCell}>
                    <span className={styles.variantBranch}>↳</span>
                    <span className={styles.variantTag}>{v.variantLabel ?? '(no variant)'}</span>
                  </td>
                  <td className={styles.num}>{v.qtyNeeded}</td>
                  <td className={styles.num}>{v.stock}</td>
                  <td className={styles.num}>{v.poOutstanding || '—'}</td>
                  <td className={`${styles.num} ${vShort ? styles.shortNum : ''}`}>{vShort ? v.shortage : '—'}</td>
                </tr>
                {vOpen && (
                  <tr className={styles.detailRow}>
                    <td /><td />
                    <td colSpan={5}>
                      <OrderLines sku={v} selected={selected} onToggleLine={onToggleLine}
                        lineSupplier={lineSupplier} onLineSupplierChange={onLineSupplierChange} />
                    </td>
                  </tr>
                )}
              </FragmentRow>
            );
          })}
        </tbody>
      </table>
    </div>
  );
};

/* Tiny helper so multi-element returns inside .map keep a single key. */
const FragmentRow = ({ children }: { children: ReactNode }) => <>{children}</>;

/* The SO-order child table — shared by every leaf level. Each shortage line has
   its own select checkbox + supplier dropdown; covered lines show the covering
   PO's supplier read-only (Commander 2026-05-31). */
/* The choices each order line offers; a context because the line sits several tables down. */
const LineWarehouseContext = createContext<{ warehouses: MrpWarehouse[]; change: (ln: MrpLine, warehouseId: string) => void }>({ warehouses: [], change: () => {} });

const OrderLines = ({ sku, selected, onToggleLine, lineSupplier, onLineSupplierChange }: {
  sku: MrpSku;
  selected: Set<string>;
  onToggleLine: (soItemId: string) => void;
  lineSupplier: Record<string, string>;
  onLineSupplierChange: (soItemId: string, supplierId: string) => void;
}) => (
  <table className={styles.childTable}>
    <thead>
      <tr>
        <th className={styles.colSelect} />
        <th>SO No</th>
        <th>Project</th>
        <th>Warehouse</th>
        <th>Customer</th>
        <th>State</th>
        <th>Processing Date</th>
        <th>Delivery Date</th>
        <th className={styles.num}>Qty</th>
        <th>Coverage</th>
        <th>Supplier</th>
      </tr>
    </thead>
    <tbody>
      {sku.lines.map((ln, i) => (
        <ChildLine
          key={`${ln.soDocNo}-${i}`}
          ln={ln}
          suppliers={sku.suppliers}
          itemCode={sku.itemCode}
          description={sku.description}
          whId={sku.warehouseId}
          whCode={sku.warehouseCode}
          whName={sku.warehouseName}
          selected={selected.has(ln.soItemId)}
          onToggleLine={() => onToggleLine(ln.soItemId)}
          chosenSupplierId={lineSupplier[ln.soItemId] ?? null}
          onSupplierChange={(sid) => onLineSupplierChange(ln.soItemId, sid)}
        />
      ))}
    </tbody>
  </table>
);

const ChildLine = ({ ln, suppliers, itemCode, description, whId, whCode, whName, selected, onToggleLine, chosenSupplierId, onSupplierChange }: {
  ln: MrpLine;
  suppliers: MrpSku['suppliers'];
  itemCode: string;
  description: string | null;
  whId: string | null;
  whCode: string | null;
  whName: string | null;
  selected: boolean;
  onToggleLine: () => void;
  chosenSupplierId: string | null;
  onSupplierChange: (supplierId: string) => void;
}) => {
  const short = ln.source === 'shortage' && ln.shortageQty > 0 && Boolean(ln.soItemId);
  const lineWarehouse = useContext(LineWarehouseContext);
  return (
    <tr className={short ? styles.childShort : undefined}>
      <td className={styles.colSelect}>
        {short && (
          <input
            type="checkbox"
            checked={selected}
            onChange={onToggleLine}
            aria-label={`Select ${ln.soDocNo} to order`}
          />
        )}
      </td>
      <td className={styles.codeCell}>{ln.soDocNo}</td>
      <td>{mrpProjectLabel(ln) || '—'}</td>
      <td className={styles.whCell}>
        {short && lineWarehouse.warehouses.length > 0
          ? (
            <select className={styles.whSelect} aria-label={`Warehouse for ${ln.soDocNo}`} value={whId ?? ''} onChange={(e) => { if (e.target.value) lineWarehouse.change(ln, e.target.value); }}>
              {!whId && <option value="">Choose</option>}
              {lineWarehouse.warehouses.map((w) => <option key={w.id} value={w.id}>{w.code}</option>)}
            </select>
          )
          : whCode
            ? <span className={styles.whTag} title={whName ?? undefined}>{whCode}</span>
            : <span className={styles.whNone}>—</span>}
      </td>
      <td>{ln.debtorName ?? '—'}</td>
      <td>{ln.customerState ?? '—'}</td>
      <td>{fmtDate(ln.processingDate)}</td>
      <DeliveryCell iso={ln.deliveryDate} />
      <td className={styles.num}>{ln.qty}</td>
      <td>
        {stockChipWord(ln) && <span className={`${styles.tag} ${styles.tagStock}`}>{stockChipWord(ln)}</span>}
        {/* `source === 'po'` now GUARANTEES a number — allocSourceOf returns
            'stock' when there is none — so the old `: 'ordered'` fallback is
            gone. It was never a state the system computed: it was the word the
            chip printed when it had been told "po" and could not find a PO, and
            it is what put "ordered" over sofa sets already in the warehouse. */}
        {ln.source === 'po' && ln.poNumber && (
          <span className={`${styles.tag} ${styles.tagPo}`}>
            {ln.poNumber}{ln.poEta ? ` · ETA ${fmtDate(ln.poEta)}` : ''}
          </span>
        )}
        {short && (
          <span className={`${styles.tag} ${styles.tagShort}`}>
            SHORT{ln.shortageQty > 1 ? ` ×${ln.shortageQty}` : ''}
          </span>
        )}
      </td>
      <td className={styles.supplierCell}>
        {short
          /* Shortage line → editable per-line supplier dropdown. */
          ? <LineSupplierCell suppliers={suppliers} planned={ln.plannedSupplier} itemCode={itemCode} description={description} chosenSupplierId={chosenSupplierId} onSupplierChange={onSupplierChange} />
          /* Covered / already-PO'd line → the PO's supplier, READ-ONLY (a raised
             PO's supplier can't change). Stock lines show a dash. */
          : ln.source === 'po'
            ? <span className={styles.poSupplierRO} title="This PO covers the line in the current allocation. Supplier is read-only because the PO is already raised.">
                <Truck {...ICON} /> {ln.poSupplierName ?? '—'}
              </span>
            : <span className={styles.whNone}>—</span>}
      </td>
    </tr>
  );
};

/* Sofa-only flat view (M-S1, Wei Siang 2026-06-16): ONE table per SO, one row
   per module, with the order-line detail (coverage / supplier / delivery) on the
   SAME row — instead of the module → order-line two-level drill. Each sofa module
   has exactly one SO line; selection + supplier reuse the per-line handlers, so
   ordering (Proceed PO) is unchanged. */
const SofaSoTable = ({ group, selected, onToggleLine, lineSupplier, onLineSupplierChange, accessoryRiders }: {
  group: ModelGroup;
  selected: Set<string>;
  onToggleLine: (soItemId: string) => void;
  lineSupplier: Record<string, string>;
  onLineSupplierChange: (soItemId: string, supplierId: string) => void;
  /* The cover / pillow shortage lines on THIS SO (owner 2026-09-11). Shown as
     read-along rows under the sofa modules: they ride onto the order whenever
     the sofa set is proceeded (gatherSofa), so they follow the sofa's selection
     rather than carrying their own checkbox. */
  accessoryRiders: AccessoryRider[];
}) => (
  <table className={styles.childTable}>
    <thead>
      <tr>
        <th className={styles.colSelect} />
        <th>SO No</th>
        <th>Project</th>
        <th>Warehouse</th>
        <th>Module</th>
        <th>Customer</th>
        <th>State</th>
        <th>Processing Date</th>
        <th>Delivery Date</th>
        <th className={styles.num}>Qty</th>
        <th>Coverage</th>
        <th>Supplier</th>
      </tr>
    </thead>
    <tbody>
      {group.variants.flatMap((v) => v.lines.map((ln, i) => {
        const short = ln.source === 'shortage' && ln.shortageQty > 0 && Boolean(ln.soItemId);
        return (
          <tr key={`${v.itemCode}-${ln.soDocNo}-${i}`} className={short ? styles.childShort : undefined}>
            <td className={styles.colSelect}>
              {short && (
                <input
                  type="checkbox"
                  checked={selected.has(ln.soItemId)}
                  onChange={() => onToggleLine(ln.soItemId)}
                  aria-label={`Select ${v.variantLabel ?? v.itemCode} to order`}
                />
              )}
            </td>
            <td className={styles.codeCell}>{ln.soDocNo}</td>
            <td>{mrpProjectLabel(ln) || '—'}</td>
            <td className={styles.whCell}>
              {stockWhereText([v])
                ? <span className={styles.whTag}>{stockWhereText([v])}</span>
                : <span className={styles.whNone}>—</span>}
            </td>
            <td><span className={styles.variantTag}>{v.variantLabel ?? v.itemCode}</span></td>
            <td>{ln.debtorName ?? '—'}</td>
            <td>{ln.customerState ?? '—'}</td>
            <td>{fmtDate(ln.processingDate)}</td>
            <DeliveryCell iso={ln.deliveryDate} />
            <td className={styles.num}>{ln.qty}</td>
            <td>
              {stockChipWord(ln) && <span className={`${styles.tag} ${styles.tagStock}`}>{stockChipWord(ln)}</span>}
              {/* Same rule as the desktop table above: no number, no chip. */}
              {ln.source === 'po' && ln.poNumber && (
                <span className={`${styles.tag} ${styles.tagPo}`}>
                  {ln.poNumber}{ln.poEta ? ` · ETA ${fmtDate(ln.poEta)}` : ''}
                </span>
              )}
              {short && (
                <span className={`${styles.tag} ${styles.tagShort}`}>
                  SHORT{ln.shortageQty > 1 ? ` ×${ln.shortageQty}` : ''}
                </span>
              )}
            </td>
            <td className={styles.supplierCell}>
              {short
                ? <LineSupplierCell suppliers={v.suppliers} planned={ln.plannedSupplier} itemCode={v.itemCode} description={v.description} chosenSupplierId={lineSupplier[ln.soItemId] ?? null} onSupplierChange={(sid) => onLineSupplierChange(ln.soItemId, sid)} />
                : ln.source === 'po'
                  ? <span className={styles.poSupplierRO} title="This PO covers the line in the current allocation. Supplier is read-only because the PO is already raised."><Truck {...ICON} /> {ln.poSupplierName ?? '—'}</span>
                  : <span className={styles.whNone}>—</span>}
            </td>
          </tr>
        );
      }))}
      {/* Cover / pillow riders (owner 2026-09-11). These ACCESSORY shortage lines
          belong to this SO and are pulled onto the order when the sofa set is
          proceeded. Read-along: no checkbox, because they follow the sofa's
          selection. */}
      {accessoryRiders.length > 0 && (
        <tr className={styles.detailRow}>
          <td />
          <td colSpan={11} className="py-1 text-[11px] font-semibold uppercase tracking-wide text-ink-muted">
            Accessories on this order (cover / pillow) — ride on the sofa PO when a supplier matches, else their own PO
          </td>
        </tr>
      )}
      {accessoryRiders.map(({ sku, line }, i) => {
        // main-first (suppliers is main-first), guarded on length below — mirrors
        // skuDefaultSupplierId; an unbound accessory shows "— none —".
        const main = sku.suppliers.find((s) => s.isMain) ?? sku.suppliers[0];
        return (
          <tr key={`acc-${sku.itemCode}-${line.soItemId}-${i}`} className={styles.childShort}>
            <td className={styles.colSelect} title="Rides with the sofa — selected together">
              <span className={styles.variantBranch}>↳</span>
            </td>
            <td className={styles.codeCell}>{line.soDocNo}</td>
            <td>{mrpProjectLabel(line) || '—'}</td>
            <td className={styles.whCell}>
              {sku.warehouseCode
                ? <span className={styles.whTag} title={sku.warehouseName ?? undefined}>{sku.warehouseCode}</span>
                : <span className={styles.whNone}>—</span>}
            </td>
            <td>
              <span className={styles.variantTag}>Accessory</span> {sku.itemCode}
              {sku.description ? ` · ${sku.description}` : ''}
            </td>
            <td>{line.debtorName ?? '—'}</td>
            <td>{line.customerState ?? '—'}</td>
            <td>{fmtDate(line.processingDate)}</td>
            <DeliveryCell iso={line.deliveryDate} />
            <td className={styles.num}>{line.qty}</td>
            <td>
              <span className={`${styles.tag} ${styles.tagShort}`}>
                SHORT{line.shortageQty > 1 ? ` ×${line.shortageQty}` : ''}
              </span>
            </td>
            <td className={styles.supplierCell}>
              <span className={styles.poSupplierRO} title="The cover's main supplier. In Combined it joins the sofa PO only when this matches the sofa's supplier.">
                <Truck {...ICON} /> {sku.suppliers.length ? main.name : '— none —'}
              </span>
            </td>
          </tr>
        );
      })}
    </tbody>
  </table>
);
