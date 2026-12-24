import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router';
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
import { createMaterialPos } from '../../vendor/scm/lib/production-order-queries';
import { newIdempotencyKey } from '../../lib/idempotency';
import { mrpViews, mrpCategoryOf, mrpGroupViews } from './mrp-views';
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
import styles from './Mrp.module.css';

const ICON = { size: 14, strokeWidth: 1.75 } as const;

const TOOLBAR_BTN =
  'inline-flex h-8 items-center gap-1.5 rounded-md border border-border bg-surface px-3 max-sm:h-11 text-[11px] font-semibold uppercase tracking-wider text-ink-secondary transition-colors hover:border-primary/40 hover:bg-primary-soft hover:text-primary disabled:cursor-default disabled:opacity-50';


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

type View = string;

const MRP_LEAD_CATEGORIES: LeadCategory[] = ['sofa', 'bedframe', 'mattress', 'accessory'];

function LeadTimesDialog({ onClose, warehouses }: { onClose: () => void; warehouses: MrpWarehouse[] }) {
  const q = useCategoryLeadTimes();
  const update = useUpdateCategoryLeadTime();
  const map = q.data?.leadTimes;
  const [whKey, setWhKey] = useState<string>(GLOBAL_LEAD_KEY);
  const warehouseId = whKey === GLOBAL_LEAD_KEY ? null : whKey;
  const [draft, setDraft] = useState<Partial<Record<LeadCategory, string>>>({});

  const globalBucket: CategoryLeadTimes | undefined = map?.[GLOBAL_LEAD_KEY];
  const whBucket: CategoryLeadTimes | undefined = map?.[whKey];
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

const skuDefaultSupplierId = (s: MrpSku): string | null =>
  (s.suppliers.find((x) => x.isMain) ?? s.suppliers[0])?.supplierId ?? null;

const shortageLinesOf = (s: MrpSku) => s.lines.filter((l) => l.source === 'shortage' && l.shortageQty > 0 && l.soItemId);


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
  const [expandedModels, setExpandedModels] = useState<Set<string>>(new Set());
  const [expandedVariants, setExpandedVariants] = useState<Set<string>>(new Set());
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [poMode, setPoMode] = useState<'combined' | 'per-so'>('combined');
  const [dateBasis, setDateBasis] = useState<'delivery' | 'processing' | 'soDate' | 'orderBy'>('delivery');
  const [dateFrom, setDateFrom] = useState<string>('');
  const [dateTo, setDateTo] = useState<string>('');
  const [showUndated, setShowUndated] = useState<boolean>(false);
  const [onlyShort, setOnlyShort] = useState<boolean>(false);
  const [search, setSearch] = useState<string>('');
  const [lineSupplier, setLineSupplier] = useState<Record<string, string>>({});
  const setLineSupplierId = (soItemId: string, supplierId: string) =>
    setLineSupplier((prev) => ({ ...prev, [soItemId]: supplierId }));
  const [dialog, setDialog] = useState<
    | { kind: 'info'; title: string; body: string }
    | { kind: 'created'; title: string; body: string }
    | { kind: 'confirm'; picks: Array<{ soItemId: string; qty: number; supplierId: string | null }>; orderedCodes: Set<string>; count: number; units: number }
    | null
  >(null);
  const [proceedExpectedAt, setProceedExpectedAt] = useState<string>('');

  const catalog = useRenovationCatalog();
  const serverGroups = catalog.query.data?.groups;
  const groupViews = useMemo(() => (serverGroups && serverGroups.length > 0 ? mrpGroupViews(serverGroups) : null), [serverGroups]);
  useEffect(() => {
    if (groupViews && !groupViews.some((v) => v.value === view)) setView(groupViews[0]!.value);
  }, [groupViews, view]);
  const apiCategory = view === 'sofa' ? null : mrpCategoryOf(view);
  const q = useMrp({ category: apiCategory, warehouseId, includeUndated: showUndated });
  const data = q.data;
  const views = groupViews ?? mrpViews(data?.categories);
  const regenerate = useRegenerateMrp();
  const lineWarehouse = useMemo(() => ({
    warehouses: q.data?.warehouses ?? [],
    change: (ln: MrpLine, warehouseId: string) => {
      void authedFetch('/mrp/line-warehouse', { method: 'POST', body: JSON.stringify({ lineId: ln.soItemId, warehouseId, productionMaterial: Boolean(ln.productionMaterialId) }) })
        .then(() => regenerate.mutate(undefined, { onSettled: () => { void q.refetch(); } }))
        .catch((err: unknown) => setDialog({ kind: 'info', title: 'Warehouse not changed', body: err instanceof Error ? err.message : 'Something went wrong.' }));
    },
  // eslint-disable-next-line react-hooks/exhaustive-deps -- rebuilt only when the list of warehouses changes
  }), [q.data?.warehouses]);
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
  const runKeysRef = useRef(new Map<string, string>());

  const activeView = views.find((v) => v.value === view) ?? views[0]!;
  const filters: MrpFilters = { dateFrom, dateTo, dateBasis, onlyShort, search };
  const hasWindow = Boolean(dateFrom || dateTo);
  const { viewSkus, models, displayModels, accessoryBySoDoc, forceOpen } =
    computeTabModels(data, activeView, filters);

  const [exporting, setExporting] = useState(false);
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
        body: e instanceof Error ? e.message : 'Something went wrong.',
      }),
    }).finally(() => setExporting(false));
  };
  const onExportWorkbook = () => runExportWorkbook('all');
  const onExportCurrentTab = () => runExportWorkbook('tab');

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
    setSearch('');
  };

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
    const materialIds = new Set((q.data?.skus ?? []).flatMap((s) => s.lines).filter((l) => l.productionMaterialId).map((l) => l.soItemId));
    const materialPicks = picks.filter((p) => materialIds.has(p.soItemId));
    if (materialPicks.length > 0) {
      void createMaterialPos({
        idempotencyKey: newIdempotencyKey(), mode: poMode, ...(expectedAt ? { expectedAt } : {}), ...(asDraft ? { asDraft: true } : {}),
        picks: materialPicks.map((p) => ({ materialId: p.soItemId, qty: p.qty, supplierId: p.supplierId })),
      }).then((res) => {
        setSelected(new Set());
        regenerate.mutate(undefined, { onSettled: () => { void q.refetch(); } });
        setDialog(res.total > 0
          ? { kind: 'created', title: `${asDraft ? 'Saved' : 'Successfully created'} ${res.total} ${asDraft ? 'draft ' : ''}PO${res.total === 1 ? '' : 's'}`, body: res.created.map((p) => p.poNumber).join(', ') + (asDraft ? DRAFT_NOTE : '') }
          : { kind: 'info', title: 'Already ordered', body: 'These materials are already on a PO. The list has been refreshed.' });
      }).catch((err: unknown) => {
        const raw = err instanceof Error ? err.message : 'Something went wrong.';
        setDialog(raw.includes('missing_bindings')
          ? { kind: 'info', title: 'SKUs not bound to a supplier', body: 'Assign these raw materials a supplier first, then proceed.' }
          : { kind: 'info', title: 'Order failed', body: raw });
      });
      return;
    }
    const soDocOf = new Map([...(data?.skus ?? []), ...viewSkus].flatMap((s) => s.lines.map((l) => [l.soItemId, l.soDocNo] as const)));
    const batches = poRequestBatches(picks, (id) => soDocOf.get(id), poMode);
    const body = { mode: poMode, fromMrp: true, ...(expectedAt ? { expectedAt } : {}), ...(asDraft ? { asDraft: true } : {}) };
    const created: Array<{ poNumber: string }> = [];
    void (async () => {
      try {
        for (const batch of batches) {
          const contentKey = JSON.stringify([batch, body]);
          const runKey = runKeysRef.current.get(contentKey) ?? newIdempotencyKey();
          runKeysRef.current.set(contentKey, runKey);
          const res = await createPos.mutateAsync({ ...body, picks: batch, idempotencyKey: runKey });
          created.push(...(res.created ?? []));
        }
        runKeysRef.current.clear();
        if (created.length === 0) {
          setDialog({
            kind: 'info',
            title: 'No POs created',
            body: "These SKUs aren't bound to a supplier yet. Assign each shortage SKU a main supplier (the “— none —” rows), then proceed again.",
          });
          return;
        }
        setSelected(new Set());
        regenerate.mutate(undefined, { onSettled: () => { void q.refetch(); } });
        setDialog({
          kind: 'created',
          title: asDraft
            ? `Saved ${created.length} draft PO${created.length === 1 ? '' : 's'}`
            : `Successfully created ${created.length} PO${created.length === 1 ? '' : 's'}`,
          body: created.map((p) => p.poNumber).join(', ')
            + (asDraft ? DRAFT_NOTE : ''),
        });
      } catch (err) {
        const raw = err instanceof Error ? err.message : 'Something went wrong.';
        const partly = created.length > 0
          ? `\n\nAlready created before this stopped: ${created.map((p) => p.poNumber).join(', ')}. Proceed again for the rest.`
          : '';
        if (created.length > 0) void q.refetch();
        let codes: string[] = [];
        let errCode = '';
        try {
          const m = raw.match(/\{.*\}/);
          if (m) {
            const j = JSON.parse(m[0]);
            errCode = typeof j.error === 'string' ? j.error : '';
            if (j.error === 'missing_bindings' && Array.isArray(j.itemCodes)) codes = j.itemCodes;
          }
        } catch { /* generic */ }
        if (errCode === 'qty_exceeds_remaining' || raw.includes('already fully received')) {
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
          : { kind: 'info', title: 'Order failed', body: raw + partly });
      }
    })();
  };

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

  const gatherSofa = (skus: MrpResponse['skus'], onlySelected: boolean) => {
    const base = gatherShortages(skus, onlySelected);
    const picks = [...base.picks];
    const orderedCodes = new Set(base.orderedCodes);
    let units = base.units;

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

  const shortageSkus = viewSkus.filter((s) => s.shortage > 0);
  const allShortageLineIds = shortageSkus.flatMap((s) => shortageLinesOf(s).map((l) => l.soItemId));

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

  const toggleSelectLine = (soItemId: string) => {
    const group = expandSofaSiblings([soItemId]);
    setSelected((prev) => {
      const next = new Set(prev);
      const allOn = [...group].every((k) => next.has(k));
      for (const k of group) { if (allOn) next.delete(k); else next.add(k); }
      return next;
    });
  };
  const setLinesSelected = (ids: string[], on: boolean) => {
    const group = expandSofaSiblings(ids);
    setSelected((prev) => {
      const next = new Set(prev);
      for (const k of group) { if (on) next.add(k); else next.delete(k); }
      return next;
    });
  };

  const shortCount = allShortageLineIds.length;
  const selectedShortCount = allShortageLineIds.filter((id) => selected.has(id)).length;

  const allShortSelected = shortCount > 0 && selectedShortCount === shortCount;
  const someShortSelected = selectedShortCount > 0 && !allShortSelected;
  const toggleSelectAll = () => {
    if (allShortSelected) { setSelected(new Set()); return; }
    setSelected(new Set(allShortageLineIds));
  };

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
      setDialog({ kind: 'info', title: 'Backfill failed', body: e instanceof Error ? e.message : 'Something went wrong.' });
    } finally {
      setBackfilling(false);
    }
  };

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
      key: 'warehouse', label: 'In stock at', width: '170px',
      getValue: (g) => stockWhereText(g.variants),
      render: (g) => {
        const text = stockWhereText(g.variants);
        return text ? <span className={styles.whTag}>{text}</span> : <span className={styles.whNone}>—</span>;
      },
    },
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
    { key: 'qtyNeeded', label: 'Qty Needed', width: '120px', align: 'right', className: styles.num, getValue: (g) => g.qtyNeeded, render: (g) => fmtQty(g.qtyNeeded) },
    { key: 'stock', label: 'Stock', width: '110px', align: 'right', className: styles.num, getValue: (g) => g.stock, render: (g) => fmtQty(g.stock) },
    { key: 'poOutstanding', label: 'PO Outstanding', width: '150px', align: 'right', className: styles.num, getValue: (g) => g.poOutstanding, render: (g) => g.poOutstanding || '—' },
    {
      key: 'shortage', label: 'Shortage', width: '120px', align: 'right', className: styles.num,
      getValue: (g) => g.shortage,
      render: (g) => (g.shortage > 0 ? <span className={styles.shortNum}>{g.shortage}</span> : '—'),
    },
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

  const modelExpandedIds = forceOpen
    ? new Set(displayModels.map((m) => m.groupKey))
    : expandedModels;

  return (
    <div className="space-y-4">
      <PageHeader
        eyebrow="Planning"
        title="MRP · stock status report"
        actions={
          <>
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

            <div className="inline-flex items-center gap-1.5" role="group" aria-label="Table utilities">
              <button type="button" className={TOOLBAR_BTN} onClick={collapseAll}>Collapse</button>
              <button type="button" className={TOOLBAR_BTN} onClick={expandAll}>Expand</button>
              <button type="button" className={TOOLBAR_BTN} onClick={() => void q.refetch()} disabled={q.isFetching}>
                <RefreshCw {...ICON} className={q.isFetching ? 'animate-spin' : undefined} /> Refresh
              </button>
              <button type="button" className={TOOLBAR_BTN} onClick={() => regenerate.mutate()} disabled={regenerate.isPending}
                title="Recompute the MRP plan from current stock, orders and deliveries, and save it">
                <RefreshCw {...ICON} className={regenerate.isPending ? 'animate-spin' : undefined} /> {regenerate.isPending ? 'Regenerating…' : 'Regenerate'}
              </button>
              {data?.stored && data.computedAt && (
                <span className="inline-flex items-center gap-1 text-xs opacity-70" title="When this plan was last calculated">
                  <Clock {...ICON} /> as of {fmtDateTime(data.computedAt)}
                </span>
              )}
              {isAdmin && (
                <button type="button" className={TOOLBAR_BTN} onClick={onBackfillWarehouses} disabled={backfilling}
                  title="Bind a warehouse to older SOs that have none, derived from each SO's State">
                  {backfilling ? 'Re-binding…' : 'Re-bind WH'}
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
                  title="Set how many days early each category's PO is ordered (applied when you Proceed PO)">
                  <Clock {...ICON} /> Lead Times
                </button>
              )}
            </div>
          </>
        }
        primaryAction={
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
              : `Proceed PO (${selectedShortCount})`}
          </Button>
        }
      />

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

      {data && hasWindow && (
        <div className="flex flex-wrap gap-3">
          <span className="inline-flex max-w-full items-center gap-1.5 rounded-md border border-border bg-surface px-3 py-2 text-[13px] font-semibold text-ink shadow-stone">
            <CalendarRange {...ICON} /> Window {windowLabel}
          </span>
        </div>
      )}

      <div className={styles.filterRow}>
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
        <label className={styles.filterField}>
          <span className={styles.filterLabel}>Warehouse</span>
          <select className={styles.filterSelect} value={warehouseId} onChange={(e) => setWarehouseId(e.target.value)}>
            <option value="all">All warehouses</option>
            {sortByText(data?.warehouses ?? []).map((w) => (
              <option key={w.id} value={w.id}>{w.code}</option>
            ))}
          </select>
        </label>
      </div>

      <LineWarehouseContext.Provider value={lineWarehouse}>
      <DataTable<ModelGroup>
        tableId="mrp"
        documentLabel="MRP · Stock Status"
        fixedColumnWidths
        columns={columns}
        rows={data ? displayModels : null}
        loading={q.isLoading}
        error={q.isError ? (q.error instanceof Error ? q.error.message : 'Failed to load') : null}
        getRowKey={(g) => g.groupKey}
        getRowClassName={(g) => (g.shortage > 0 ? styles.rowShort : g.poOutstanding > 0 ? styles.rowOrdered : undefined)}
        exportName={`mrp-${view}`}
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

      {dialog && dialog.kind === 'confirm' && (
        <div className={styles.dialogBackdrop} onClick={() => setDialog(null)}>
          <div className={styles.dialog} onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
            <h2 className={styles.dialogTitle}>Proceed PO</h2>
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
    </div>
  );
};

const LineSupplierCell = ({ suppliers, planned, chosenSupplierId, onSupplierChange, itemCode, description }: {
  suppliers: MrpSku['suppliers']; chosenSupplierId: string | null;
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
      setRefusal(e instanceof Error ? e.message : 'The supplier could not be bound.');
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

const shortageLineIdsOf = (s: MrpSku): string[] =>
  s.lines.filter((l) => l.source === 'shortage' && l.shortageQty > 0 && l.soItemId).map((l) => l.soItemId);

type AccessoryRider = { sku: MrpSku; line: MrpLine };

const ModelDrilldown = ({
  group, expandedVariants, onToggleVariant, forceOpen,
  selected, onToggleLine, onSetLinesSelected, lineSupplier, onLineSupplierChange,
  flatModules, variantAtL1, accessoryRiders,
}: {
  group: ModelGroup;
  expandedVariants: Set<string>;
  onToggleVariant: (key: string) => void;
  forceOpen?: boolean;
  selected: Set<string>;
  onToggleLine: (soItemId: string) => void;
  onSetLinesSelected: (ids: string[], on: boolean) => void;
  lineSupplier: Record<string, string>;
  onLineSupplierChange: (soItemId: string, supplierId: string) => void;
  flatModules?: boolean;
  variantAtL1?: boolean;
  accessoryRiders?: AccessoryRider[];
}) => {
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

const FragmentRow = ({ children }: { children: ReactNode }) => <>{children}</>;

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
        {ln.source === 'stock' && <span className={`${styles.tag} ${styles.tagStock}`}>stock</span>}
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
          ? <LineSupplierCell suppliers={suppliers} planned={ln.plannedSupplier} itemCode={itemCode} description={description} chosenSupplierId={chosenSupplierId} onSupplierChange={onSupplierChange} />
          : ln.source === 'po'
            ? <span className={styles.poSupplierRO} title="This PO covers the line in the current allocation. Supplier is read-only because the PO is already raised.">
                <Truck {...ICON} /> {ln.poSupplierName ?? '—'}
              </span>
            : <span className={styles.whNone}>—</span>}
      </td>
    </tr>
  );
};

const SofaSoTable = ({ group, selected, onToggleLine, lineSupplier, onLineSupplierChange, accessoryRiders }: {
  group: ModelGroup;
  selected: Set<string>;
  onToggleLine: (soItemId: string) => void;
  lineSupplier: Record<string, string>;
  onLineSupplierChange: (soItemId: string, supplierId: string) => void;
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
              {ln.source === 'stock' && <span className={`${styles.tag} ${styles.tagStock}`}>stock</span>}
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
      {accessoryRiders.length > 0 && (
        <tr className={styles.detailRow}>
          <td />
          <td colSpan={11} className="py-1 text-[11px] font-semibold uppercase tracking-wide text-ink-muted">
            Accessories on this order (cover / pillow) — ride on the sofa PO when a supplier matches, else their own PO
          </td>
        </tr>
      )}
      {accessoryRiders.map(({ sku, line }, i) => {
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
