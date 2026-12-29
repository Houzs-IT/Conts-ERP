/* Renovation SKU Master (Conts, spec 2026-10-09 section 3). Replaces the Houzs
   furniture-factory grid on the SKU Master tab while CONTS_RENOVATION_CATALOG is
   on (the Houzs grid stays in Products.tsx, unchanged).

   Group and sub-category chips; every status, so a Built-in SKU waiting for its
   photo is findable; a thumbnail; the main supplier (the SKU's default PO party).
   Clicking a row opens the SKU: name, group / sub-category, unit, active, photos,
   and the suppliers drawer the Houzs page already has. */
import { useMemo, useState, type KeyboardEvent } from 'react';
import { ArrowLeft, Calculator, History, Plus, Ruler, Search, Settings2, Truck, Upload, X } from 'lucide-react';
import { Button } from '../../../components/Button';
import { DataTable } from '../../../components/DataTable';
import { Pagination } from '../../../components/Pagination';
import { RowActionsMenu } from '../../../components/RowActionsMenu';
import { useDebouncedValue } from '../../../vendor/scm/lib/hooks';
import { useNotify } from '../../../vendor/scm/components/NotifyDialog';
import { useConfirm } from '../../../vendor/scm/components/ConfirmDialog';
import { rowsToTsv } from '../../../components/dataTableClipboard';
import { tickedOrAll } from '../../../components/dataTableTicked';
import { downloadCSV, isoForExport, toCSV } from '../../../lib/csv';
import { todayMyt } from '../../../vendor/scm/lib/dates';
import { catalogItemReader, groupSkusByItem } from '../../../vendor/scm/lib/sku-items';
import {
  SKU_MASTER_PAGE_SIZE,
  skuBrandingLabel,
  useRenovationSkus,
  useSetSkuBranding,
  useUpdateMfgProductCatalog,
  type SkuBranding,
  type SkuBrandingFilter,
  type MfgCategory,
  type MfgProductCatalogPatch,
  type MfgProductRow,
} from '../../../vendor/scm/lib/mfg-products-queries';
import { categoryGroupOf, isCatalogGroup, type CatalogGroup } from '../../../vendor/shared/renovation-catalog';
import { useRenovationCatalog } from '../../../vendor/scm/lib/renovation-catalog-queries';
import { EntityHistoryPanel } from '../EntityHistoryPanel';
import { SKU_AUDIT_LABELS } from '../entity-audit-labels';
import { deactivateSkuConfirm } from './deactivateSkuConfirm';
import { CatalogChips } from './CatalogChips';
import { CatalogCategoryPicker } from './CatalogCategoryPicker';
import { RenovationNewSku } from './RenovationNewSku';
import { RenovationSubCategorySettings } from './RenovationSubCategorySettings';
import { RenovationUomSettings } from './RenovationUomSettings';
import { MaterialFormulaSettings } from './material-formulas/MaterialFormulaSettings';
import { SkuPhotoSection } from './SkuPhotoSection';
import { UomSelect } from './UomSelect';
import { PieceCoversField } from './PieceCoversField';
import { coverageOf, readCoverageDraft, startCoverageDraft } from './pieceCoverage';
import { SkuStatusBadge, SkuThumb, isGroupedItem, itemCodeOf, itemNameOf, renovationItemColumns, renovationSkuColumns, type SkuItem } from './renovationSkuColumns';
import { RenovationItemDrawer, saveEverySize, statusChanges, useDrawerLayer } from './RenovationItemDrawer';
import styles from '../Products.module.css';
import { userErrorText } from '../../../lib/error-sentences';

export function RenovationSkuMaster({
  onImport,
  onOpenSuppliers,
}: {
  onImport: () => void;
  onOpenSuppliers: (row: MfgProductRow) => void;
}) {
  const [group, setGroup] = useState<CatalogGroup | null>(null);
  const [sub, setSub] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const debounced = useDebouncedValue(search, 300);
  const [openId, setOpenId] = useState<string | null>(null);
  const [newOpen, setNewOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [unitsOpen, setUnitsOpen] = useState(false);
  const [isFormulaSettingsOpen, setIsFormulaSettingsOpen] = useState(false);
  const [branding, setBranding] = useState<SkuBrandingFilter>(null);
  const [ticked, setTicked] = useState<ReadonlyMap<string, readonly string[]>>(new Map());
  const [openItemKey, setOpenItemKey] = useState<string | null>(null);
  const [shownItems, setShownItems] = useState<SkuItem[]>([]);
  const [copiedNote, setCopiedNote] = useState('');
  const [bulkSide, setBulkSide] = useState<SkuBranding | ''>('');
  const setBrandingMany = useSetSkuBranding();

  const searchTerm = debounced.trim();
  const filterKey = `${group ?? ''}|${sub ?? ''}|${searchTerm}|${branding ?? ''}`;
  const [pageState, setPageState] = useState({ filterKey, page: 1 });
  const page = pageState.filterKey === filterKey ? pageState.page : 1;
  const setPage = (nextPage: number): void => setPageState({ filterKey, page: nextPage });

  const q = useRenovationSkus({ group, sub, search: searchTerm || undefined, page, branding });
  const rows = q.data?.products ?? null;
  const total = q.data?.total ?? 0;
  const skuTotal = q.data?.skuTotal ?? total;
  const items = useMemo(() => (rows ? groupSkusByItem(rows, catalogItemReader) : null), [rows]);
  const isGroupedList = skuTotal !== total || (items ?? []).some(isGroupedItem);
  const tickedKeys = useMemo(() => new Set(ticked.keys()), [ticked]);
  const tickedIds = useMemo(() => [...ticked.values()].flat(), [ticked]);
  const showCost = useMemo(() => (rows ?? []).some((r) => 'mainCostSen' in r), [rows]);
  const { label: subLabel, uomPrint } = useRenovationCatalog();
  const notify = useNotify();
  const statusSave = useUpdateMfgProductCatalog();
  const confirm = useConfirm();
  const setStatus = async (sku: MfgProductRow, status: 'ACTIVE' | 'INACTIVE'): Promise<void> => {
    if (status === 'INACTIVE' && !(await confirm(deactivateSkuConfirm(sku.code)))) return;
    statusSave.mutate({ id: sku.id, status }, {
      onSuccess: () => void notify({ title: status === 'ACTIVE' ? `${sku.code} is active.` : `${sku.code} is inactive.` }),
      onError: (cause) => void notify({ title: 'Status not changed', body: userErrorText(cause, 'Could not save.'), tone: 'error' }),
    });
  };
  const setEverySize = async (item: SkuItem, status: 'ACTIVE' | 'INACTIVE'): Promise<void> => {
    if (status === 'INACTIVE' && !(await confirm(deactivateSkuConfirm(`all ${item.skus.length} sizes of ${itemNameOf(item)}`)))) return;
    const failure = await saveEverySize(statusSave, statusChanges(item.skus, status));
    void notify(failure
      ? { title: 'Status not changed on every size', body: failure, tone: 'error' }
      : { title: `${itemCodeOf(item)} is ${status === 'ACTIVE' ? 'active' : 'inactive'}.` });
  };
  const openItem = (item: SkuItem): void => {
    if (isGroupedItem(item)) setOpenItemKey(item.key);
    else onOpenSuppliers(item.skus[0]);
  };
  /* Edit and Make inactive on the row itself: behind the row click the owner could not find them (5 Nov 2026). */
  const columns = useMemo(() => [
    ...renovationItemColumns({ showCost, subLabel, uomPrint, searchTerm, onOpenSize: (sku) => setOpenId(sku.id) }),
    {
      key: 'actions', label: 'Actions', width: '160px', disableSort: true, disableFilter: true,
      render: (item: SkuItem) => {
        const first = item.skus[0];
        const isGrouped = isGroupedItem(item);
        const isActive = item.skus.some((sku) => sku.status === 'ACTIVE');
        const code = itemCodeOf(item);
        const nextStatus = isActive ? 'INACTIVE' : 'ACTIVE';
        return (
          <span className="inline-flex items-center gap-3 whitespace-nowrap text-[12.5px] font-semibold" onClick={(e) => e.stopPropagation()}>
            <button type="button" aria-label={`Edit ${code}`} className="text-primary hover:underline" onClick={() => (isGrouped ? setOpenItemKey(item.key) : setOpenId(first.id))}>Edit</button>
            <button type="button" aria-label={`${isActive ? 'Make inactive' : 'Make active'} ${code}`} className={isActive ? 'text-err hover:underline' : 'text-primary hover:underline'}
              onClick={() => void (isGrouped ? setEverySize(item, nextStatus) : setStatus(first, nextStatus))}>{isActive ? 'Make inactive' : 'Make active'}</button>
          </span>
        );
      },
    },
  // eslint-disable-next-line react-hooks/exhaustive-deps -- setStatus and setEverySize only read the stable mutate, notify and confirm
  ], [showCost, subLabel, uomPrint, searchTerm]);
  const openRow = openId ? (rows ?? []).find((r) => r.id === openId) ?? null : null;
  const openedItem = openItemKey ? (items ?? []).find((item) => item.key === openItemKey) ?? null : null;
  const openRowParent = openRow ? (items ?? []).find((item) => isGroupedItem(item) && item.skus.some((sku) => sku.id === openRow.id)) : undefined;
  const idsOf = (key: string): string[] => (items ?? []).find((item) => item.key === key)?.skus.map((sku) => sku.id) ?? [];
  const toggle = (key: string): void => setTicked((previous) => {
    const next = new Map(previous);
    if (next.has(key)) next.delete(key); else next.set(key, idsOf(key));
    return next;
  });
  const flatColumns = () => renovationSkuColumns({ showCost, subLabel, uomPrint });
  const actionSkus = (): MfgProductRow[] => tickedOrAll(shownItems, tickedKeys, (item) => item.key).rows.flatMap((item) => item.skus);
  const exportSkus = (): void => {
    const csvColumns = flatColumns()
      .filter((column) => column.getValue || column.exportValue)
      .map((column) => ({
        key: column.key,
        label: column.exportLabel || column.label,
        getValue: (sku: MfgProductRow) => {
          if (column.exportValue) return column.exportValue(sku);
          const cell = column.getValue?.(sku);
          return isoForExport(typeof cell === 'boolean' ? String(cell) : cell);
        },
      }));
    downloadCSV(`sku-master-${todayMyt()}.csv`, toCSV(actionSkus(), csvColumns));
  };
  const copySkus = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (!(event.ctrlKey || event.metaKey) || event.shiftKey || event.altKey || event.key.toLowerCase() !== 'c') return;
    const target = event.target;
    if (!(target instanceof Element)) return;
    if (target.closest("textarea, select, [contenteditable='true']")) return;
    if (target instanceof HTMLInputElement && target.type !== 'checkbox') return;
    if ((window.getSelection()?.toString() ?? '') !== '') return;
    const focusedKey = target.closest<HTMLElement>('tr[data-rowkey]')?.dataset.rowkey;
    const picked = tickedOrAll(shownItems, tickedKeys, (item) => item.key);
    const copiedItems = picked.picked ? picked.rows : shownItems.filter((item) => item.key === focusedKey);
    const skus = copiedItems.flatMap((item) => item.skus);
    if (skus.length === 0 || !('clipboard' in navigator)) return;
    event.preventDefault();
    event.stopPropagation();
    navigator.clipboard.writeText(rowsToTsv(skus, flatColumns())).then(
      () => setCopiedNote(`Copied ${skus.length} line${skus.length === 1 ? '' : 's'}`),
      () => setCopiedNote('The browser blocked the copy'),
    );
  };
  const applyBranding = (): void => {
    const ids = tickedIds;
    const side = bulkSide === '' ? null : bulkSide;
    setBrandingMany.mutate({ ids, companySide: side }, {
      onSuccess: (r) => {
        setTicked(new Map());
        void notify({ title: `Branding set on ${r.changed} SKU${r.changed === 1 ? '' : 's'}: ${skuBrandingLabel(side)}.` });
      },
      onError: (cause) => void notify({ title: 'Branding not changed', body: userErrorText(cause, 'Could not save. Please try again.'), tone: 'error' }),
    });
  };
  const counted = (amount: number, word: string): string => `${amount.toLocaleString('en-MY')} ${word}${amount === 1 ? '' : 's'}`;
  const listCount = isGroupedList ? `${counted(total, 'item')} · ${counted(skuTotal, 'size')}` : counted(total, 'SKU');
  const count = q.data ? listCount : 'Loading…';

  return (
    <div className="space-y-3">
      <CatalogChips group={group} sub={sub} onGroup={setGroup} onSub={setSub} />

      <div className="flex flex-wrap items-center gap-2">
        <label className="relative flex min-w-0 flex-1 basis-32 items-center sm:basis-56 sm:max-w-sm">
          <Search size={14} strokeWidth={1.75} className="pointer-events-none absolute left-2.5 text-ink-muted" />
          <input
            type="search"
            aria-label="Search SKUs"
            placeholder="Search SKUs"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full rounded-md border border-border bg-surface py-1.5 pl-8 pr-2 text-[13px] outline-none focus:border-primary"
          />
        </label>
        <select aria-label="Filter by branding" value={branding ?? ''} onChange={(e) => { const v = e.target.value; setBranding(v === 'conts' || v === 'dream_crafter' || v === 'none' ? v : null); }}
          className="rounded-md border border-border bg-surface px-2 py-1.5 text-[13px]">
          <option value="">Every branding</option>
          <option value="conts">The Conts</option>
          <option value="dream_crafter">Dream Crafter</option>
          <option value="none">Open to everyone</option>
        </select>
        {/* The table below already counts the rows on a phone. */}
        <span className="text-[12px] text-ink-secondary max-sm:hidden" aria-live="polite">{count}</span>
        <span className="text-[12px] text-ink-secondary" aria-live="polite">{copiedNote}</span>
        {/* Phone: search, New SKU and a menu share one row, so the list starts higher. */}
        <div className="ml-auto flex flex-wrap items-center gap-2 whitespace-nowrap">
          <Button variant="secondary" className="max-sm:hidden" onClick={() => setSettingsOpen(true)}><Settings2 size={14} strokeWidth={1.75} /> Sub-categories</Button>
          <Button variant="secondary" className="max-sm:hidden" onClick={() => setUnitsOpen(true)}><Ruler size={14} strokeWidth={1.75} /> Units</Button>
          <Button variant="secondary" className="max-sm:hidden" onClick={() => setIsFormulaSettingsOpen(true)}><Calculator size={14} strokeWidth={1.75} /> Calculations</Button>
          <Button variant="secondary" className="max-sm:hidden" onClick={onImport}><Upload size={14} strokeWidth={1.75} /> Import SKUs</Button>
          <Button variant="primary" onClick={() => setNewOpen(true)}><Plus size={14} strokeWidth={1.75} /> New SKU</Button>
          <div className="sm:hidden">
            <RowActionsMenu
              title="More actions"
              size={36}
              items={[
                { icon: Settings2, label: 'Sub-categories', onClick: () => setSettingsOpen(true) },
                { icon: Ruler, label: 'Units', onClick: () => setUnitsOpen(true) },
                { icon: Calculator, label: 'Calculations', onClick: () => setIsFormulaSettingsOpen(true) },
                { icon: Upload, label: 'Import SKUs', onClick: onImport },
              ]}
            />
          </div>
        </div>
      </div>

      {ticked.size > 0 && (
        <div role="region" aria-label="Set branding" className="flex flex-wrap items-center gap-2 rounded-md border border-border bg-surface-2 px-3 py-2 text-[13px]">
          <span className="font-semibold">{isGroupedList ? `${counted(ticked.size, 'item')} ticked (${counted(tickedIds.length, 'size')})` : `${ticked.size} ticked`}</span>
          <span className="text-ink-secondary">Set branding to</span>
          <select aria-label="Branding for ticked SKUs" value={bulkSide} onChange={(e) => setBulkSide(e.target.value === 'conts' || e.target.value === 'dream_crafter' ? e.target.value : '')}
            className="rounded-md border border-border bg-surface px-2 py-1 text-[13px]">
            <option value="">All (open to everyone)</option>
            <option value="conts">The Conts</option>
            <option value="dream_crafter">Dream Crafter</option>
          </select>
          <Button variant="primary" disabled={setBrandingMany.isPending} onClick={applyBranding}>{setBrandingMany.isPending ? 'Saving…' : 'Apply'}</Button>
          <Button variant="secondary" onClick={() => setTicked(new Map())}>Clear ticks</Button>
        </div>
      )}

      <div onKeyDownCapture={copySkus}>
        <DataTable<SkuItem>
          tableId="renovation-sku-master"
          persistFilters={false}
          mobileCard={{ primary: 'name', sub: 'code', state: 'status', cells: ['sizes', 'uom', 'main', 'cost'] }}
          exportName="sku-master"
          onExport={exportSkus}
          onFilteredRowsChange={setShownItems}
          rows={items}
          loading={q.isLoading || q.isPlaceholderData}
          error={q.error ? (userErrorText(q.error, 'Could not load the SKUs.')) : null}
          emptyLabel={group || sub || debounced ? 'No SKUs match.' : 'No SKUs yet. Use New SKU or Import SKUs.'}
          getRowKey={(item) => item.key}
          columns={columns}
          onRowClick={openItem}
          selection={{
            selectedIds: tickedKeys,
            onToggle: toggle,
            onToggleAll: (keys, isAllTicked) => setTicked(isAllTicked ? new Map() : new Map(keys.map((key) => [key, idsOf(key)]))),
            rowLabel: (item) => `Tick ${itemCodeOf(item)}`,
          }}
        />
      </div>
      {total > SKU_MASTER_PAGE_SIZE && (
        <Pagination page={page} perPage={SKU_MASTER_PAGE_SIZE} total={total} onPageChange={setPage} />
      )}

      {newOpen && (
        <RenovationNewSku
          initialGroup={group}
          initialSub={sub}
          onClose={() => setNewOpen(false)}
          onCreated={(c) => { setNewOpen(false); setOpenId(c.id); }}
        />
      )}
      {isFormulaSettingsOpen && <MaterialFormulaSettings onClose={() => setIsFormulaSettingsOpen(false)} />}
      {settingsOpen && <RenovationSubCategorySettings initialGroup={group} onClose={() => setSettingsOpen(false)} />}
      {unitsOpen && <RenovationUomSettings onClose={() => setUnitsOpen(false)} />}
      {openedItem && (
        <RenovationItemDrawer key={openedItem.key} item={openedItem} showCost={showCost} onClose={() => setOpenItemKey(null)} onOpenSize={(sku) => setOpenId(sku.id)} />
      )}
      {openRow && (
        <RenovationSkuDrawer
          key={openRow.id}
          row={openRow}
          onClose={() => setOpenId(null)}
          onOpenSuppliers={() => onOpenSuppliers(openRow)}
          allSizes={openRowParent && { name: itemNameOf(openRowParent), onBack: () => { setOpenItemKey(openRowParent.key); setOpenId(null); } }}
        />
      )}
    </div>
  );
}

export function RenovationSkuDrawer({ row, onClose, onOpenSuppliers, allSizes }: {
  row: MfgProductRow;
  onClose: () => void;
  onOpenSuppliers: () => void;
  allSizes?: { name: string; onBack: () => void };
}) {
  const notify = useNotify();
  const confirm = useConfirm();
  const catalog = useRenovationCatalog();
  const save = useUpdateMfgProductCatalog();
  const derived = row.category_group ?? categoryGroupOf(row.category) ?? 'WORKS';
  const storedGroup: CatalogGroup = isCatalogGroup(derived) ? derived : 'WORKS';
  const [name, setName] = useState(row.name);
  const [group, setGroup] = useState<CatalogGroup>(storedGroup);
  const [sub, setSub] = useState<string | null>(row.sub_category ?? null);
  const [uom, setUom] = useState(row.uom ?? 'UNIT');
  const [side, setSide] = useState<'conts' | 'dream_crafter' | null>(row.companySide ?? null);
  const [coverageDraft, setCoverageDraft] = useState(() => startCoverageDraft(coverageOf(row)));
  const [error, setError] = useState<string | null>(null);
  const [isHistoryOpen, setIsHistoryOpen] = useState(false);

  const catChanged = group !== storedGroup || (sub ?? null) !== (row.sub_category ?? null);
  const sideChanged = side !== (row.companySide ?? null);
  const savedCoverage = coverageOf(row);
  const typedCoverage = readCoverageDraft(coverageDraft);
  const hasNewCoverage = typedCoverage.coverage?.amount !== savedCoverage?.amount || typedCoverage.coverage?.unit !== savedCoverage?.unit;
  const isCoverageEdited = group === 'RAW' && (typedCoverage.message !== '' || hasNewCoverage);
  const dirty = name.trim() !== row.name || catChanged || uom !== (row.uom ?? 'UNIT') || sideChanged || isCoverageEdited;

  const leaveTo = async (leave: () => void): Promise<void> => {
    if (dirty && !(await confirm({ title: 'Discard your changes?', confirmLabel: 'Discard', danger: true }))) {
      drawerRef.current?.focus();
      return;
    }
    leave();
  };
  const drawerRef = useDrawerLayer(() => void leaveTo(onClose));

  const run = (patch: MfgProductCatalogPatch & { id: string }, done: string) => {
    setError(null);
    save.mutate(patch, {
      onSuccess: () => void notify({ title: done }),
      onError: (error) => setError(userErrorText(error, 'Could not save.')),
    });
  };
  const saveDetails = () => {
    if (!name.trim()) return setError('Name is required.');
    if (!sub && group !== 'SERVICE' && catalog.pickable(group).length > 0) return setError(group === 'WORKS' ? 'Choose the trade.' : 'Choose the sub-category.');
    if (isCoverageEdited && typedCoverage.message) return setError(`One piece covers: ${typedCoverage.message}`);
    run(
      {
        id: row.id,
        ...(name.trim() !== row.name ? { name: name.trim() } : {}),
        // A legacy category moves to the group code only when the user changes the pick.
        ...(catChanged ? { category: group as MfgCategory, subCategory: sub } : {}),
        ...(uom !== (row.uom ?? 'UNIT') ? { uom } : {}),
        ...(sideChanged ? { companySide: side } : {}),
        ...(isCoverageEdited ? { pieceCoverage: typedCoverage.coverage } : {}),
      },
      `${row.code} saved.`,
    );
  };
  const toggleActive = async (): Promise<void> => {
    if (row.status === 'ACTIVE' && !(await confirm(deactivateSkuConfirm(row.code)))) return;
    setError(null);
    save.mutate({ id: row.id, status: row.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE' }, {
      onSuccess: () => void notify({ title: row.status === 'ACTIVE' ? `${row.code} is inactive.` : `${row.code} is active.` }),
      onError: (cause) => void notify({ title: 'Status not changed', body: userErrorText(cause, 'Could not save.'), tone: 'error' }),
    });
  };

  return (
    <div className={styles.drawerBackdrop} onClick={() => void leaveTo(onClose)}>
      <aside ref={drawerRef} tabIndex={-1} className={`${styles.drawer} focus:outline-none`} role="dialog" aria-modal="true" aria-label={`SKU ${row.code}`} onClick={(e) => e.stopPropagation()}>
        <header className={styles.drawerHeader}>
          <div className="flex min-w-0 items-center gap-3">
            <SkuThumb row={row} size={44} />
            <div className="min-w-0">
              <h2 className={`${styles.drawerTitle} truncate`}>{row.code}</h2>
              <SkuStatusBadge row={row} />
            </div>
          </div>
          <button type="button" aria-label="Close" className={`${styles.iconBtn} min-h-11 min-w-11 items-center justify-center`} onClick={() => void leaveTo(onClose)}><X size={16} strokeWidth={1.75} /></button>
        </header>
        <div className={`${styles.drawerBody} space-y-5`}>
          {allSizes && (
            <button type="button" className="inline-flex min-h-11 items-center gap-1 self-start text-left text-[13px] font-semibold text-primary hover:underline sm:min-h-7" onClick={() => void leaveTo(allSizes.onBack)}>
              <ArrowLeft size={14} strokeWidth={1.75} /> All sizes of {allSizes.name}
            </button>
          )}
          <section className={`${styles.formGrid} max-sm:[&_input]:min-h-11 max-sm:[&_select]:min-h-11`}>
            <label className={`${styles.field} ${styles.formGridFull}`}>
              <span className={styles.fieldLabel}>Name *</span>
              <input aria-label="Name" className={styles.fieldInput} value={name} onChange={(e) => setName(e.target.value)} />
            </label>
            <CatalogCategoryPicker idPrefix={`sku-${row.id}`} group={group} sub={sub} onChange={(n) => { setGroup(n.group); setSub(n.sub); }} />
            <label className={styles.field}>
              <span className={styles.fieldLabel}>UOM</span>
              <UomSelect value={uom} onChange={setUom} keep={row.uom} />
            </label>
            {/* Branding: salespeople on the other brand are not offered this SKU; none = open to everyone (owner, 25 Dec 2026). */}
            <label className={styles.field}>
              <span className={styles.fieldLabel}>Branding</span>
              <select aria-label="Branding" className={styles.fieldInput} value={side ?? ''} onChange={(e) => setSide(e.target.value === 'conts' || e.target.value === 'dream_crafter' ? e.target.value : null)}>
                <option value="">All (open to everyone)</option>
                <option value="conts">The Conts</option>
                <option value="dream_crafter">Dream Crafter</option>
              </select>
            </label>
            {group === 'RAW' && <PieceCoversField draft={coverageDraft} sub={sub} isFullRow onChange={(typedDraft) => { setCoverageDraft(typedDraft); setError(null); }} />}
          </section>
          {error && <p role="alert" className="text-[12px] text-red-700">{error}</p>}

          <section className="space-y-2">
            <h3 className="text-[11px] font-bold uppercase tracking-wider text-ink-secondary">Photos</h3>
            <SkuPhotoSection productId={row.id} productName={row.name} category={row.category} />
          </section>

          <section className="space-y-2">
            <h3 className="text-[11px] font-bold uppercase tracking-wider text-ink-secondary">Main supplier</h3>
            <p className="text-[13px]">
              {row.mainSupplierName ?? <span className="text-ink-muted">None yet. The first supplier added becomes the main supplier.</span>}
            </p>
            <Button variant="secondary" onClick={onOpenSuppliers}><Truck size={14} strokeWidth={1.75} /> Suppliers and cost</Button>
          </section>

          <section className="space-y-2">
            <h3 className="text-[11px] font-bold uppercase tracking-wider text-ink-secondary">Status</h3>
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="secondary" onClick={() => void toggleActive()} disabled={save.isPending}>
                {row.status === 'ACTIVE' ? 'Make inactive' : 'Make active'}
              </Button>
              <Button variant="secondary" onClick={() => setIsHistoryOpen(true)}><History size={14} strokeWidth={1.75} /> Active / inactive history</Button>
            </div>
          </section>
        </div>
        <footer className={styles.drawerFooter}>
          <Button variant="secondary" onClick={() => void leaveTo(onClose)}>Close</Button>
          <Button variant="primary" onClick={saveDetails} disabled={!dirty || save.isPending}>
            {save.isPending ? 'Saving…' : 'Save'}
          </Button>
        </footer>
        {isHistoryOpen && (
          <EntityHistoryPanel
            entityType="MFG_PRODUCT"
            entityId={row.id}
            recordLabel={row.code}
            title="Active / inactive history"
            entityName="SKU"
            labels={SKU_AUDIT_LABELS}
            statusDocType="sku"
            onClose={() => setIsHistoryOpen(false)}
          />
        )}
      </aside>
    </div>
  );
}
