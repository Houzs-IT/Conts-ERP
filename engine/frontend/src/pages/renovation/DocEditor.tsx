/* The section / line editor shared by quotations, package templates and the
   add side of a variation order. Desktop: one row per line with a details
   drawer; phone: one card per line. Amounts come from the shared money module,
   so the screen and the server agree to the sen. */

import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowDown, ArrowUp, ChevronDown, ChevronRight, LayoutGrid, Plus, Search, Trash2 } from 'lucide-react';
import { formatRm, lineAmounts, parseMeasureMilli, type RenoLineKind } from '../../vendor/shared/renovation-money';
import { RENO_STAGES, STAGE_LABEL } from '../../vendor/shared/renovation-stages';
import { cleanNumericText, hasFraction } from '../../vendor/scm/components/NumberInput';
import { catalogItemReader, groupSkusByItem } from '../../vendor/scm/lib/sku-items';
import { useSuppliers } from '../../vendor/scm/lib/suppliers-queries';
import { useRenovationCatalog } from '../../vendor/scm/lib/renovation-catalog-queries';
import { searchProducts, type DocLine, type DocSection, type ProductPick } from '../../lib/renovation/api';
import { cn } from '../../lib/utils';
import { cellBaseCls, cellInputCls, inputCls, MoneyInput, PercentInput, rm, selectAllOnFocus } from './shared';
import { insertRoomSections } from './roomSections';
import { LineFilesButton } from '../../components/doc-attachments/DocAttachments';
import type { DocType } from '../../components/doc-attachments/docAttachmentsApi';
import type { PackageHit } from '../../lib/renovation/renovationPackagesApi';
import { PackageHits, usePackageSearch } from './renovationPackagePick';
import { QuotationPaintBlock, SavedQuotationPaint } from '../scm/paint/QuotationPaint';
import { PkgMark } from './renovationPackageParts';
import { useOptionalAuth } from '../../auth/AuthContext';
import { canViewProductCost } from '../../auth/salesAccess';

/** Whether this person sees what we pay for a product: the line's unit cost, its supplier and the picker's cost. Sales do
    not (owner, 27 Nov 2026). Outside a session (a component rendered on its own) it stays as it was. */
function useSeesCost(): boolean {
  const auth = useOptionalAuth();
  return auth ? canViewProductCost(auth.user) : true;
}

/** Packages in the product search (owner, 20 Nov 2026): given, the search also offers active packages and kits. */
export type PickPackage = (h: PackageHit, sectionIndex: number, lineIndex: number) => void;

/** Where a line's files live; omitted (templates) means no file buttons. */
export interface LineFilesTarget { docType: DocType; docId: string; canEdit: boolean }

export const BAND_COLOURS: Array<{ value: string | null; label: string }> = [
  { value: null, label: 'None' },
  { value: '#4a90d9', label: 'Blue' },
  { value: '#bfe3f5', label: 'Light blue' },
  { value: '#4cd964', label: 'Green' },
  { value: '#ffe08a', label: 'Yellow' },
  { value: '#f5c6e6', label: 'Pink' },
  { value: '#d9d9d9', label: 'Grey' },
];


export function blankLine(kind: RenoLineKind): DocLine {
  return {
    kind, room: '', itemCode: null, description: '', qty: 1, measure: null, measureUom: null, uom: kind === 'ITEM' || kind === 'CHILD' ? 'UNIT' : null,
    unitPriceSen: 0, listPriceSen: null, discountBp: 0, amountOverrideSen: null, isFoc: false, supplyByOwner: false, highlight: 'NONE',
    supplierId: null, unitCostSen: 0, stageCode: null, processingAfterDays: null, deliveryAfterDays: null, pageBreakBefore: false,
  };
}

export function blankSection(heading = ''): DocSection {
  return { heading, bandColor: null, lumpSumSen: null, pageBreakBefore: false, lines: [blankLine('ITEM')] };
}

export function amountsOf(l: DocLine) {
  const measureMilli = l.measure ? parseMeasureMilli(l.measure) : null;
  return lineAmounts({
    kind: l.kind, qty: l.qty, measureMilli: measureMilli !== null && !Number.isNaN(measureMilli) ? measureMilli : null,
    measureUom: l.measureUom, uom: l.uom, unitPriceSen: l.unitPriceSen, discountBp: l.discountBp, amountOverrideSen: l.amountOverrideSen, isFoc: l.isFoc,
  });
}

function move<T>(arr: T[], i: number, d: -1 | 1): T[] {
  const j = i + d;
  if (j < 0 || j >= arr.length) return arr;
  const out = [...arr];
  [out[i], out[j]] = [out[j], out[i]];
  return out;
}

const KIND_LABEL: Record<RenoLineKind, string> = { ITEM: 'Item', CHILD: 'Add-on', DETAIL: 'Dimension', TEXT: 'Text' };

export function ProductPicker({ value, onPick, disabled, onPickPackage, packageKind, tall }: {
  value: string | null; onPick: (p: ProductPick) => void; disabled?: boolean; onPickPackage?: (h: PackageHit) => void;
  tall?: boolean;
  /** Offer only packages of this kind (a package's own lines can take a kit, never a whole package). */
  packageKind?: PackageHit['kind'];
}) {
  const seesCost = useSeesCost();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [rows, setRows] = useState<ProductPick[]>([]);
  const [busy, setBusy] = useState(false);
  const allPackageHits = usePackageSearch(q, open && Boolean(onPickPackage));
  const items = useMemo(() => groupSkusByItem(rows, catalogItemReader), [rows]);
  const pickRow = (product: ProductPick): void => { onPick(product); setOpen(false); };
  const priceNote = (product: ProductPick): string | null => {
    if (product.sellPriceSen > 0) return rm(product.sellPriceSen);
    return seesCost && product.costSen ? `cost ${rm(product.costSen)}` : null;
  };
  const packageHits = packageKind ? allPackageHits.filter((h) => h.kind === packageKind) : allPackageHits;
  const ref = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  /* The list floats on the page: a room section scrolls sideways, so an absolute list inside it was cut off. */
  const [pos, setPos] = useState<{ left: number; top: number; up: boolean } | null>(null);
  useLayoutEffect(() => {
    if (!open) { setPos(null); return; }
    const place = () => {
      const r = ref.current?.getBoundingClientRect();
      if (!r) return;
      /* Open upward only when the whole list fits above (phone landscape: it would start off screen). */
      const up = window.innerHeight - r.bottom < 340 && r.top > window.innerHeight - r.bottom && r.top > 340;
      setPos({ left: Math.max(8, Math.min(r.left, window.innerWidth - 348)), top: up ? r.top - 4 : r.bottom + 4, up });
    };
    place();
    window.addEventListener('scroll', place, true);
    window.addEventListener('resize', place);
    return () => { window.removeEventListener('scroll', place, true); window.removeEventListener('resize', place); };
  }, [open]);
  useEffect(() => {
    if (!open) return;
    let live = true;
    setBusy(true);
    const t = setTimeout(() => {
      searchProducts(q, { isGroupedByItem: true }).then((r) => { if (live) setRows(r.products); }).catch(() => { if (live) setRows([]); }).finally(() => { if (live) setBusy(false); });
    }, 200);
    return () => { live = false; clearTimeout(t); };
  }, [q, open]);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!ref.current?.contains(t) && !panelRef.current?.contains(t)) setOpen(false);
    };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [open]);
  return (
    <div ref={ref} className="relative">
      <button
        type="button" disabled={disabled} onClick={() => setOpen((o) => !o)}
        className={cn('flex w-full items-center gap-1 rounded border px-1.5 text-left font-semibold', tall ? 'h-11 text-[13px] lg:h-8 lg:text-[11.5px]' : 'h-8 text-[11.5px]', value ? 'border-border bg-surface-2 text-primary-ink' : 'border-dashed border-err/50 text-err', disabled && 'opacity-70')}
        title={value ? `Product ${value}` : 'Pick the product for this line'}
      >
        <Search size={12} className="shrink-0" />
        <span className="truncate">{value ?? 'Pick product'}</span>
      </button>
      {open && pos && createPortal(
        <div ref={panelRef} style={{ position: 'fixed', left: pos.left, top: pos.top, transform: pos.up ? 'translateY(-100%)' : undefined }}
          className="z-[1000] w-[340px] max-w-[85vw] rounded-lg border border-border bg-surface p-2 shadow-lg">
          <input autoFocus className={cn(tall ? inputCls.replace('text-[13px]', 'text-[16px] lg:text-[13px]') : inputCls, 'w-full')} placeholder="Search code or name (RN- for generic works)" value={q} onChange={(e) => setQ(e.target.value)} />
          <div className={cn('mt-2 overflow-auto', onPickPackage ? 'max-h-80' : 'max-h-64')}>
            {onPickPackage && <PackageHits hits={packageHits} onPick={(h) => { setOpen(false); onPickPackage(h); }} />}
            {onPickPackage && packageHits.length > 0 && rows.length > 0 && <div className="px-2 pt-1.5 text-[10.5px] font-semibold uppercase tracking-wide text-ink-muted">SKUs</div>}
            {busy && rows.length === 0 && <div className="px-2 py-3 text-[12px] text-ink-muted">Searching…</div>}
            {!busy && rows.length === 0 && <div className="px-2 py-3 text-[12px] text-ink-muted">No active product matches.</div>}
            {items.map(({ key, parentCode, parentName, skus }) => {
              const p = skus[0];
              if (parentCode !== null) {
                return (
                  <div key={key} role="group" aria-label={parentName ?? parentCode} className="px-2 py-1.5">
                    <span className="block break-words text-[12.5px] font-semibold text-ink">{parentName ?? parentCode}</span>
                    <span className="block break-words text-[11px] text-ink-muted">{[parentCode, p.group, p.subCategory, seesCost ? p.supplierName : null].filter(Boolean).join(' · ')}</span>
                    <div className="mt-2 flex flex-wrap gap-2">
                      {skus.map((sku) => {
                        const note = priceNote(sku);
                        return (
                          <button key={sku.code} type="button" aria-label={`Pick ${sku.name}`} aria-pressed={sku.code === value} onClick={() => pickRow(sku)}
                            className={cn('flex min-h-11 min-w-[72px] flex-col items-start justify-center rounded-md border px-3 py-1 text-left text-[13px] font-semibold leading-tight',
                              sku.code === value ? 'border-primary bg-primary text-white' : 'border-border-strong bg-surface text-ink hover:bg-primary-soft')}>
                            {sku.size_label}
                            {note && <span className={cn('text-[11px] font-normal', sku.code !== value && 'text-ink-muted')}>{note}</span>}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              }
              return (
                <button key={key} type="button" onClick={() => pickRow(p)}
                  className="flex w-full flex-col rounded px-2 py-1.5 text-left hover:bg-primary-soft">
                  <span className="text-[12.5px] font-semibold text-ink">{p.code} <span className="font-normal text-ink-secondary">{p.name}</span></span>
                  <span className="text-[11px] text-ink-muted">{[p.group, p.subCategory, seesCost ? p.supplierName : null, seesCost && p.costSen ? `cost ${rm(p.costSen)}` : null].filter(Boolean).join(' · ')}</span>
                </button>
              );
            })}
          </div>
        </div>,
        document.body,
      )}
    </div>
  );
}

/* Units come from SKU Master > Units: measured ones (FT, SQFT, ...) for the
   measure, the rest for the line's unit. A hidden unit stays on the line that has it. */
function MeasureInput({ line, onChange, disabled }: { line: DocLine; onChange: (p: Partial<DocLine>) => void; disabled?: boolean }) {
  const measureUnits = useRenovationCatalog().pickableUoms(line.measureUom).filter((u) => u.measure);
  const bad = line.measure ? Number.isNaN(parseMeasureMilli(line.measure)) : false;
  return (
    <div className="flex gap-1">
      <input
        aria-label="Measure" inputMode="decimal" disabled={disabled} placeholder="—"
        className={cn(cellBaseCls, 'w-16 text-right tabular-nums', bad && 'border-err text-err')}
        value={line.measure ?? ''}
        onChange={(e) => onChange({ measure: e.target.value.trim() === '' ? null : e.target.value.trim(), measureUom: line.measureUom ?? 'FT' })}
      />
      {line.measure && (
        <select aria-label="Measure unit" disabled={disabled} className={cn(cellBaseCls, 'w-[60px] px-0')} value={line.measureUom ?? 'FT'} onChange={(e) => onChange({ measureUom: e.target.value })}>
          {measureUnits.map((u) => <option key={u.code} value={u.code}>{u.printLabel}</option>)}
        </select>
      )}
    </div>
  );
}

interface LineProps {
  hasPaint?: boolean;
  line: DocLine;
  no: string;
  disabled?: boolean;
  showCost: boolean;
  inLumpSum: boolean;
  onChange: (p: Partial<DocLine>) => void;
  onMove: (d: -1 | 1) => void;
  onDelete: () => void;
  suppliers: Array<{ id: string; code: string; name: string }>;
  files?: LineFilesTarget;
  onPickPackage?: (h: PackageHit) => void;
  packageCodes?: Record<string, string>;
}

/** A typed SLA day count: blank is no SLA; anything else a whole number from 0 to 3650. */
function slaDays(v: string): number | null {
  if (v.trim() === '') return null;
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.min(3650, Math.max(0, n)) : null;
}

function LineExtras({ line, disabled, showCost, onChange, suppliers }: Pick<LineProps, 'line' | 'disabled' | 'showCost' | 'onChange' | 'suppliers'>) {
  const priced = line.kind === 'ITEM' || line.kind === 'CHILD';
  const units = useRenovationCatalog().pickableUoms(line.uom).filter((u) => !u.measure);
  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
      <label className="flex flex-col gap-0.5 text-[11px] text-ink-muted">Room
        <input className={inputCls} disabled={disabled} value={line.room} onChange={(e) => onChange({ room: e.target.value })} placeholder="e.g. MASTER" />
      </label>
      {priced && (
        <label className="flex flex-col gap-0.5 text-[11px] text-ink-muted">Unit
          <select className={inputCls} disabled={disabled} value={line.uom ?? 'UNIT'} onChange={(e) => onChange({ uom: e.target.value })}>
            {units.map((u) => <option key={u.code} value={u.code}>{u.printLabel.toLowerCase() === u.label.toLowerCase() ? u.printLabel : `${u.printLabel} (${u.label})`}</option>)}
          </select>
        </label>
      )}
      {priced && (
        <label className="flex flex-col gap-0.5 text-[11px] text-ink-muted">Standard price
          <MoneyInput nullable value={line.listPriceSen} disabled={disabled} onChange={(v) => onChange({ listPriceSen: v })} placeholder="—" />
        </label>
      )}
      {priced && (
        <label className="flex flex-col gap-0.5 text-[11px] text-ink-muted">Typed amount
          <MoneyInput nullable value={line.amountOverrideSen} disabled={disabled || line.isFoc} onChange={(v) => onChange({ amountOverrideSen: v })} placeholder="computed" />
        </label>
      )}
      <label className="flex flex-col gap-0.5 text-[11px] text-ink-muted">Highlight
        <select className={inputCls} disabled={disabled} value={line.highlight} onChange={(e) => onChange({ highlight: e.target.value as DocLine['highlight'] })}>
          <option value="NONE">None</option><option value="GREY">Grey</option><option value="PINK">Pink (waived)</option>
        </select>
      </label>
      {priced && (
        <label className="flex flex-col gap-0.5 text-[11px] text-ink-muted">Stage
          <select className={inputCls} disabled={disabled} value={line.stageCode ?? ''} onChange={(e) => onChange({ stageCode: e.target.value || null })}>
            <option value="">From product</option>
            {RENO_STAGES.map((s) => <option key={s} value={s}>{STAGE_LABEL[s]}</option>)}
          </select>
        </label>
      )}
      {priced && (
        <label className="flex flex-col gap-0.5 text-[11px] text-ink-muted" title="Days after the project's Start project date">Processing (days after start)
          <input className={inputCls} type="number" min={0} max={3650} inputMode="numeric" disabled={disabled} value={line.processingAfterDays ?? ''} placeholder="Not set"
            onChange={(e) => onChange({ processingAfterDays: slaDays(e.target.value) })} />
        </label>
      )}
      {priced && (
        <label className="flex flex-col gap-0.5 text-[11px] text-ink-muted" title="Days after the project's Start project date">Delivery (days after start)
          <input className={inputCls} type="number" min={0} max={3650} inputMode="numeric" disabled={disabled} value={line.deliveryAfterDays ?? ''} placeholder="Not set"
            onChange={(e) => onChange({ deliveryAfterDays: slaDays(e.target.value) })} />
        </label>
      )}
      {priced && showCost && (
        <label className="col-span-2 flex flex-col gap-0.5 text-[11px] text-ink-muted sm:col-span-2">Supplier (PO party)
          <select className={inputCls} disabled={disabled} value={line.supplierId ?? ''} onChange={(e) => onChange({ supplierId: e.target.value || null })}>
            <option value="">— none —</option>
            {suppliers.map((s) => <option key={s.id} value={s.id}>{s.code} · {s.name}</option>)}
          </select>
        </label>
      )}
      {priced && showCost && (
        <label className="flex flex-col gap-0.5 text-[11px] text-ink-muted">Unit cost
          <MoneyInput value={line.unitCostSen} disabled={disabled} onChange={(v) => onChange({ unitCostSen: v ?? 0 })} />
        </label>
      )}
      {priced && (
        <div className="col-span-2 flex flex-wrap items-end gap-3 pb-1 text-[12px] text-ink-secondary sm:col-span-3">
          <label className="flex items-center gap-1.5"><input type="checkbox" disabled={disabled} checked={line.isFoc} onChange={(e) => onChange({ isFoc: e.target.checked, amountOverrideSen: e.target.checked ? null : line.amountOverrideSen })} /> FOC</label>
          <label className="flex items-center gap-1.5"><input type="checkbox" disabled={disabled} checked={line.supplyByOwner} onChange={(e) => onChange({ supplyByOwner: e.target.checked })} /> Supply by owner</label>
          <label className="flex items-center gap-1.5"><input type="checkbox" disabled={disabled} checked={line.pageBreakBefore} onChange={(e) => onChange({ pageBreakBefore: e.target.checked })} /> New page before</label>
        </div>
      )}
    </div>
  );
}

function LineRow(p: LineProps) {
  const { line, disabled, inLumpSum } = p;
  const [open, setOpen] = useState(false);
  const priced = line.kind === 'ITEM' || line.kind === 'CHILD';
  const a = amountsOf(line);
  const sub = line.kind === 'CHILD' || line.kind === 'DETAIL';
  const pick = (prod: ProductPick) => p.onChange({
    itemCode: prod.code,
    description: line.description || prod.name,
    unitPriceSen: line.unitPriceSen || prod.sellPriceSen,
    unitCostSen: prod.costSen || line.unitCostSen,
    supplierId: prod.supplierId ?? line.supplierId,
    uom: prod.uom ?? line.uom,
  });
  return (
    <>
      <tr className={cn('border-t border-border-subtle align-top', line.highlight === 'PINK' && 'bg-[#fbe1d6]/60', line.highlight === 'GREY' && 'bg-surface-dim/60')}>
        <td className="w-8 py-1.5 pl-2 text-center text-[12px] font-semibold text-ink-muted">{p.no}</td>
        <td className={cn('py-1', sub && 'pl-4')}>
          <div className="flex items-center gap-1">
            {line.kind !== 'ITEM' && <span className="shrink-0 rounded bg-surface-2 px-1 py-0.5 text-[10px] font-semibold uppercase text-ink-muted">{KIND_LABEL[line.kind]}</span>}
            <input aria-label="Description" className={cn(cellInputCls, line.kind === 'ITEM' && 'font-semibold')} disabled={disabled} value={line.description}
              placeholder={line.kind === 'DETAIL' ? 'W : 8.2 FT X D : 2 FT X H : 9.5 FT' : line.kind === 'TEXT' ? 'Text line' : 'Description'}
              onChange={(e) => p.onChange({ description: e.target.value })} />
            {line.fromPackageId && <PkgMark code={p.packageCodes?.[line.fromPackageId] ?? null} />}
            {priced && p.files && line.id && <LineFilesButton docType={p.files.docType} docId={p.files.docId} lineId={line.id} canEdit={p.files.canEdit} />}
          </div>
        </td>
        <td className="w-[112px] py-1">{priced && <ProductPicker value={line.itemCode} onPick={pick} disabled={disabled} onPickPackage={p.onPickPackage} />}</td>
        <td className="w-[52px] py-1">{priced && <WholeQtyInput className={cn(cellInputCls, 'text-center tabular-nums')} disabled={disabled || Boolean(line.measure)} value={line.qty} onChange={(qty) => p.onChange({ qty })} arrows />}</td>
        <td className="w-[128px] py-1">{priced && <MeasureInput line={line} onChange={p.onChange} disabled={disabled} />}</td>
        <td className="w-[92px] py-1">{priced && !inLumpSum && <MoneyInput blankZero className={cellInputCls} ariaLabel="Unit price" value={line.unitPriceSen} disabled={disabled} onChange={(v) => p.onChange({ unitPriceSen: v ?? 0 })} />}</td>
        <td className="w-[56px] py-1">{priced && !inLumpSum && <PercentInput className={cellInputCls} ariaLabel="Discount %" value={line.discountBp} disabled={disabled} onChange={(bp) => p.onChange({ discountBp: bp })} />}</td>
        <td className="w-[96px] py-1.5 pr-2 text-right text-[12.5px] font-semibold tabular-nums">
          {priced && !inLumpSum && (line.isFoc ? <span className="text-synced">FOC</span> : <span className={a.overridden ? 'text-warning-text' : a.netSen < 0 ? 'text-err' : 'text-ink'} title={a.overridden ? 'Typed amount: differs from the computed amount' : undefined}>{formatRm(a.netSen)}{a.overridden ? ' *' : ''}</span>)}
          {priced && inLumpSum && <span className="text-[11px] font-normal text-ink-muted">in lump sum</span>}
        </td>
        <td className="w-[88px] py-1 pr-1">
          <div className="flex justify-end gap-0.5 text-ink-muted">
            <button type="button" aria-label="Details" onClick={() => setOpen((o) => !o)} className="rounded p-1 hover:bg-surface-dim">{open ? <ChevronDown size={15} /> : <ChevronRight size={15} />}</button>
            {!disabled && <button type="button" aria-label="Move up" onClick={() => p.onMove(-1)} className="rounded p-1 hover:bg-surface-dim"><ArrowUp size={14} /></button>}
            {!disabled && <button type="button" aria-label="Move down" onClick={() => p.onMove(1)} className="rounded p-1 hover:bg-surface-dim"><ArrowDown size={14} /></button>}
            {!disabled && <button type="button" aria-label="Delete line" onClick={p.onDelete} className="rounded p-1 hover:bg-err-bg hover:text-err"><Trash2 size={14} /></button>}
          </div>
        </td>
      </tr>
      {priced && p.hasPaint && (
        <tr>
          <td />
          <td colSpan={8} className="p-0"><div className="px-2 pb-2 empty:hidden"><LinePaintBlock line={line} disabled={disabled} onChange={p.onChange} /></div></td>
        </tr>
      )}
      {open && (
        <tr className="bg-surface-2/60">
          <td />
          <td colSpan={8} className="px-2 py-2"><LineExtras {...p} /></td>
        </tr>
      )}
    </>
  );
}

function LinePaintBlock({ line, disabled, onChange }: Pick<LineProps, 'line' | 'disabled' | 'onChange'>) {
  const itemCode = line.itemCode ?? '';
  return disabled
    ? <SavedQuotationPaint itemCode={itemCode} paint={line.paint} />
    : <QuotationPaintBlock itemCode={itemCode} lineName={line.description.trim() || itemCode} paint={line.paint} onChange={(paint) => onChange({ paint })} />;
}

function LineCard(p: LineProps) {
  const { line, disabled, inLumpSum } = p;
  const [open, setOpen] = useState(false);
  const priced = line.kind === 'ITEM' || line.kind === 'CHILD';
  const a = amountsOf(line);
  const pick = (prod: ProductPick) => p.onChange({
    itemCode: prod.code, description: line.description || prod.name, unitPriceSen: line.unitPriceSen || prod.sellPriceSen,
    unitCostSen: prod.costSen || line.unitCostSen, supplierId: prod.supplierId ?? line.supplierId, uom: prod.uom ?? line.uom,
  });
  return (
    <div className={cn('rounded-lg border border-border-subtle p-2.5', line.kind !== 'ITEM' && line.kind !== 'TEXT' && 'ml-4', line.highlight === 'PINK' && 'bg-[#fbe1d6]/60')}>
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-1 text-[11px] font-semibold uppercase text-ink-muted">{p.no ? `${p.no} · ` : ''}{KIND_LABEL[line.kind]}{line.fromPackageId && <PkgMark code={p.packageCodes?.[line.fromPackageId] ?? null} />}</span>
        <div className="flex items-center gap-0.5 text-ink-muted">
          {priced && p.files && line.id && <LineFilesButton docType={p.files.docType} docId={p.files.docId} lineId={line.id} canEdit={p.files.canEdit} />}
          {!disabled && <button type="button" aria-label="Move up" onClick={() => p.onMove(-1)} className="rounded p-1"><ArrowUp size={14} /></button>}
          {!disabled && <button type="button" aria-label="Move down" onClick={() => p.onMove(1)} className="rounded p-1"><ArrowDown size={14} /></button>}
          {!disabled && <button type="button" aria-label="Delete line" onClick={p.onDelete} className="rounded p-1"><Trash2 size={14} /></button>}
        </div>
      </div>
      <input aria-label="Description" className={cn(inputCls, 'mt-1 w-full', line.kind === 'ITEM' && 'font-semibold')} disabled={disabled} value={line.description} placeholder="Description" onChange={(e) => p.onChange({ description: e.target.value })} />
      {priced && (
        <div className="mt-2 grid grid-cols-2 gap-2">
          <div className="col-span-2"><ProductPicker value={line.itemCode} onPick={pick} disabled={disabled} onPickPackage={p.onPickPackage} /></div>
          <label className="flex flex-col gap-0.5 text-[11px] text-ink-muted">Qty
            <span className="flex flex-wrap items-stretch gap-1">
              <button type="button" aria-label="Decrease qty" className="w-8 flex-none rounded border border-border text-base font-bold disabled:opacity-40"
                disabled={disabled || Boolean(line.measure) || line.qty <= 1}
                onClick={() => p.onChange({ qty: Math.max(1, line.qty - 1) })}>{'−'}</button>
              <WholeQtyInput className={cn(inputCls, 'min-w-0 flex-1 text-center')} disabled={disabled || Boolean(line.measure)} value={line.qty} onChange={(qty) => p.onChange({ qty })} />
              <button type="button" aria-label="Increase qty" className="w-8 flex-none rounded border border-border text-base font-bold disabled:opacity-40"
                disabled={disabled || Boolean(line.measure)}
                onClick={() => p.onChange({ qty: line.qty + 1 })}>{'+'}</button>
            </span>
          </label>
          <label className="flex flex-col gap-0.5 text-[11px] text-ink-muted">Measure
            <MeasureInput line={line} onChange={p.onChange} disabled={disabled} />
          </label>
          {!inLumpSum && (
            <label className="flex flex-col gap-0.5 text-[11px] text-ink-muted">Unit price
              <MoneyInput blankZero value={line.unitPriceSen} disabled={disabled} onChange={(v) => p.onChange({ unitPriceSen: v ?? 0 })} />
            </label>
          )}
          {!inLumpSum && (
            <label className="flex flex-col gap-0.5 text-[11px] text-ink-muted">Disc %
              <PercentInput value={line.discountBp} disabled={disabled} onChange={(bp) => p.onChange({ discountBp: bp })} />
            </label>
          )}
        </div>
      )}
      {priced && p.hasPaint && <div className="mt-2 empty:hidden"><LinePaintBlock line={line} disabled={disabled} onChange={p.onChange} /></div>}
      <div className="mt-2 flex items-center justify-between">
        <button type="button" onClick={() => setOpen((o) => !o)} className="text-[12px] font-semibold text-primary">{open ? 'Hide details' : 'More details'}</button>
        {priced && !inLumpSum && <span className={cn('text-[13px] font-semibold tabular-nums', a.overridden && 'text-warning-text')}>{line.isFoc ? 'FOC' : rm(a.netSen)}{a.overridden ? ' *' : ''}</span>}
      </div>
      {open && <div className="mt-2"><LineExtras {...p} /></div>}
    </div>
  );
}

export function numberLines(section: DocSection): string[] {
  let n = 0;
  const lump = section.lumpSumSen !== null;
  return section.lines.map((l) => (l.kind === 'ITEM' || (lump && l.kind === 'DETAIL' && !l.parentId) ? String(++n) : ''));
}

export function SectionCard({ hasPaint, section, index, count, disabled, showCost, onChange, onMove, onDelete, suppliers, allowLumpSum = true, files, onPickPackage, packageCodes }: {
  hasPaint?: boolean; section: DocSection; index: number; count: number; disabled?: boolean; showCost: boolean; allowLumpSum?: boolean; files?: LineFilesTarget;
  onPickPackage?: PickPackage; packageCodes?: Record<string, string>;
  onChange: (s: DocSection) => void; onMove: (d: -1 | 1) => void; onDelete: () => void; suppliers: Array<{ id: string; code: string; name: string }>;
}) {
  const nos = useMemo(() => numberLines(section), [section]);
  const lump = section.lumpSumSen !== null;
  const subtotal = section.lines.reduce((s, l) => s + (lump ? 0 : amountsOf(l).netSen), 0) + (section.lumpSumSen ?? 0);
  const setLine = (i: number, p: Partial<DocLine>) => onChange({ ...section, lines: section.lines.map((l, j) => (j === i ? { ...l, ...p } : l)) });
  const add = (kind: RenoLineKind) => onChange({ ...section, lines: [...section.lines, blankLine(kind)] });
  const fromPackages = [...new Set(section.lines.map((l) => l.fromPackageId).filter((x): x is string => Boolean(x)))];
  return (
    <div className="overflow-hidden rounded-xl border border-border bg-surface">
      <div className="flex flex-wrap items-center gap-2 border-b border-border-subtle px-3 py-2" style={section.bandColor ? { background: `${section.bandColor}40` } : undefined}>
        <span className="text-[11px] font-semibold uppercase text-ink-muted">Section {index + 1}</span>
        {fromPackages.map((id) => <span key={id} className="rounded-full border border-[#e7b7d3] bg-[#fbe7f2] px-2 py-0.5 text-[11px] font-semibold text-[#9b2c6b]">from {packageCodes?.[id] ?? 'package'}</span>)}
        <input aria-label="Section heading" className={cn(inputCls, 'h-8 min-w-[200px] flex-1 basis-[240px] font-semibold uppercase')} disabled={disabled} value={section.heading}
          placeholder="e.g. CARPENTRY WORK @ KITCHEN AREA" onChange={(e) => onChange({ ...section, heading: e.target.value })} />
        <select aria-label="Band colour" className={cn(inputCls, 'h-8 w-[120px]')} disabled={disabled} value={section.bandColor ?? ''} onChange={(e) => onChange({ ...section, bandColor: e.target.value || null })}>
          {BAND_COLOURS.map((c) => <option key={c.label} value={c.value ?? ''}>{c.label}</option>)}
        </select>
        {allowLumpSum && (
          <label className="flex items-center gap-1.5 text-[12px] text-ink-secondary">
            <input type="checkbox" disabled={disabled} checked={lump} onChange={(e) => onChange({ ...section, lumpSumSen: e.target.checked ? subtotal : null })} /> Lump sum
          </label>
        )}
        {lump && <MoneyInput className={cn(inputCls, 'h-8 w-[120px]')} ariaLabel="Lump-sum price" value={section.lumpSumSen} disabled={disabled} onChange={(v) => onChange({ ...section, lumpSumSen: v ?? 0 })} />}
        <label className="flex items-center gap-1.5 text-[12px] text-ink-secondary">
          <input type="checkbox" disabled={disabled} checked={section.pageBreakBefore} onChange={(e) => onChange({ ...section, pageBreakBefore: e.target.checked })} /> New page
        </label>
        <span className="ml-auto text-[12.5px] font-semibold tabular-nums text-ink">{rm(subtotal)}</span>
        {!disabled && (
          <div className="flex gap-0.5 text-ink-muted">
            <button type="button" aria-label="Move section up" disabled={index === 0} onClick={() => onMove(-1)} className="rounded p-1 hover:bg-surface-dim disabled:opacity-30"><ArrowUp size={15} /></button>
            <button type="button" aria-label="Move section down" disabled={index === count - 1} onClick={() => onMove(1)} className="rounded p-1 hover:bg-surface-dim disabled:opacity-30"><ArrowDown size={15} /></button>
            <button type="button" aria-label="Delete section" onClick={onDelete} className="rounded p-1 hover:bg-err-bg hover:text-err"><Trash2 size={15} /></button>
          </div>
        )}
      </div>
      <div className="hidden overflow-x-auto md:block">
        <table className="w-full min-w-[860px] table-fixed text-left">
          <thead>
            <tr className="text-[11px] font-semibold text-ink-muted">
              <th className="w-8 py-1 pl-2 text-center">#</th><th>Item</th><th className="w-[112px]">Product</th>
              <th className="w-[52px] text-center">Qty</th><th className="w-[128px]">Measure</th><th className="w-[92px] text-right">Unit price</th>
              <th className="w-[56px] text-right">Disc</th><th className="w-[96px] pr-2 text-right">Amount</th><th className="w-[88px]" />
            </tr>
          </thead>
          <tbody>
            {section.lines.map((l, i) => (
              <LineRow key={i} hasPaint={hasPaint} line={l} no={nos[i]} disabled={disabled} showCost={showCost} inLumpSum={lump} suppliers={suppliers} files={files}
                packageCodes={packageCodes} onPickPackage={onPickPackage ? (h) => onPickPackage(h, index, i) : undefined}
                onChange={(p) => setLine(i, p)} onMove={(d) => onChange({ ...section, lines: move(section.lines, i, d) })}
                onDelete={() => onChange({ ...section, lines: section.lines.filter((_, j) => j !== i) })} />
            ))}
          </tbody>
        </table>
      </div>
      <div className="space-y-2 p-2 md:hidden">
        {section.lines.map((l, i) => (
          <LineCard key={i} hasPaint={hasPaint} line={l} no={nos[i]} disabled={disabled} showCost={showCost} inLumpSum={lump} suppliers={suppliers} files={files}
            packageCodes={packageCodes} onPickPackage={onPickPackage ? (h) => onPickPackage(h, index, i) : undefined}
            onChange={(p) => setLine(i, p)} onMove={(d) => onChange({ ...section, lines: move(section.lines, i, d) })}
            onDelete={() => onChange({ ...section, lines: section.lines.filter((_, j) => j !== i) })} />
        ))}
      </div>
      {!disabled && (
        <div className="flex flex-wrap gap-2 border-t border-border-subtle px-3 py-2">
          {(['ITEM', 'CHILD', 'DETAIL', 'TEXT'] as RenoLineKind[]).map((k) => (
            <button key={k} type="button" onClick={() => add(k)} className="inline-flex items-center gap-1 rounded-md border border-border px-2 py-1 text-[12px] font-semibold text-ink-secondary hover:border-primary hover:text-primary">
              <Plus size={13} /> {KIND_LABEL[k]}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** "Generate rooms from layout": the document's layout, or why there is none. */
export type RoomLayout = { label: string; bedrooms: number; bathrooms: number } | { missing: string };

export function DocEditor({ hasPaint, sections, onChange, disabled, showCost: showCostAsked, allowLumpSum = true, roomLayout, files, onPickPackage, packageCodes }: {
  hasPaint?: boolean; sections: DocSection[]; onChange: (s: DocSection[]) => void; disabled?: boolean; showCost?: boolean; allowLumpSum?: boolean;
  /** Given (the VO's Add part): the product search also offers packages and kits; the picked one opens its confirm dialog. */
  onPickPackage?: PickPackage;
  /** Package id -> code, for the "from PKG-..." tag on an area and the PKG mark on a line. Screen only. */
  packageCodes?: Record<string, string>;
  /** Paperclip on each saved ITEM / add-on line. */
  files?: LineFilesTarget;
  /** Omitted: no button (templates, VOs). Given: the button, disabled with the hint when there is no layout. */
  roomLayout?: RoomLayout;
}) {
  const seesCost = useSeesCost();
  const showCost = (showCostAsked ?? true) && seesCost;
  const sq = useSuppliers({ status: 'ACTIVE' });
  const suppliers = useMemo(() => (sq.data ?? []).map((s) => ({ id: s.id, code: s.code, name: s.name })), [sq.data]);
  const [roomNote, setRoomNote] = useState<string | null>(null);
  const layout = roomLayout && !('missing' in roomLayout) ? roomLayout : null;
  /* Changing the layout adds its rooms straight away, the same as the sales order; rooms already here stay. */
  const layoutKey = layout ? `${layout.bedrooms}|${layout.bathrooms}` : '';
  const seenLayout = useRef(layoutKey);
  useEffect(() => {
    if (seenLayout.current === layoutKey) return;
    seenLayout.current = layoutKey;
    if (!layout || disabled) return;
    const r = insertRoomSections(sections, layout.bedrooms, layout.bathrooms, (h) => blankSection(h));
    if (r.added.length) onChange(r.sections);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the layout is the trigger
  }, [layoutKey]);
  const generateRooms = () => {
    if (!layout) return;
    const r = insertRoomSections(sections, layout.bedrooms, layout.bathrooms, (h) => blankSection(h));
    setRoomNote(r.added.length ? `Added ${r.added.length} room section${r.added.length === 1 ? '' : 's'}: ${r.added.join(', ')}.` : 'Every room of this layout already has a section.');
    if (r.added.length) onChange(r.sections);
  };
  return (
    <div className="space-y-3">
      {roomLayout && !disabled && (
        <div className="flex flex-wrap items-center justify-end gap-2">
          {roomNote && <span role="status" className="text-[12px] text-ink-secondary">{roomNote}</span>}
          {!layout && <span className="text-[12px] text-ink-muted">{(roomLayout as { missing: string }).missing}</span>}
          <button type="button" onClick={generateRooms} disabled={!layout}
            title={layout ? `${layout.label}: Living hall, ${layout.bedrooms} bedroom(s), ${layout.bathrooms} bathroom(s), Common area` : undefined}
            className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border bg-surface px-3 max-sm:h-11 text-[12px] font-semibold text-ink-secondary hover:border-primary hover:text-primary disabled:cursor-not-allowed disabled:opacity-50">
            <LayoutGrid size={14} /> Generate rooms from layout
          </button>
        </div>
      )}
      {sections.length === 0 && <div className="rounded-xl border border-dashed border-border p-6 text-center text-[13px] text-ink-muted">No sections yet.</div>}
      {sections.map((s, i) => (
        <SectionCard key={i} hasPaint={hasPaint} section={s} index={i} count={sections.length} disabled={disabled} showCost={showCost} suppliers={suppliers} allowLumpSum={allowLumpSum} files={files}
          onPickPackage={onPickPackage} packageCodes={packageCodes}
          onChange={(ns) => onChange(sections.map((x, j) => (j === i ? ns : x)))}
          onMove={(d) => onChange(move(sections, i, d))}
          onDelete={() => onChange(sections.filter((_, j) => j !== i))} />
      ))}
      {!disabled && (
        <button type="button" onClick={() => onChange([...sections, blankSection()])}
          className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl border border-dashed border-border py-2.5 text-[13px] font-semibold text-ink-secondary hover:border-primary hover:text-primary">
          <Plus size={15} /> Add section
        </button>
      )}
    </div>
  );
}

function WholeQtyInput(props: { value: number; onChange: (qty: number) => void; className: string; disabled?: boolean; arrows?: boolean }) {
  const [draft, setDraft] = useState<string | null>(null);
  const [qtyKeptFromDecimal, setQtyKeptFromDecimal] = useState<number | null>(null);
  const wholeOnlyId = useId();
  const shouldShowWholeOnly = qtyKeptFromDecimal === props.value;
  return (
    <>
    <input aria-label="Qty" inputMode="numeric" className={props.className} style={shouldShowWholeOnly ? { borderColor: 'var(--c-festive-b)' } : undefined}
      aria-invalid={shouldShowWholeOnly || undefined} aria-describedby={shouldShowWholeOnly ? wholeOnlyId : undefined} disabled={props.disabled}
      value={draft ?? String(props.value)} onFocus={selectAllOnFocus}
      onKeyDown={(e) => {
        if (!props.arrows || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
        e.preventDefault();
        setDraft(null);
        setQtyKeptFromDecimal(null);
        props.onChange(e.key === 'ArrowUp' ? props.value + 1 : Math.max(1, props.value - 1));
      }}
      onChange={(e) => {
        const typedText = cleanNumericText(e.target.value, 'unsigned', true);
        const wholeText = cleanNumericText(typedText, 'unsigned', false);
        setDraft(typedText);
        const wholeQty = wholeText === '' ? props.value : Number(wholeText);
        setQtyKeptFromDecimal(hasFraction(typedText) ? wholeQty : null);
        if (wholeText !== '') props.onChange(wholeQty);
      }}
      onBlur={() => setDraft(null)} />
    {shouldShowWholeOnly && (
      <span id={wholeOnlyId} role="alert" className="order-last block w-0 min-w-full text-left text-[11px] leading-tight text-err">
        Whole numbers only. Using {props.value}.{!props.arrows && ' For a size like 2.5 FT, use Measure.'}
      </span>
    )}
    </>
  );
}
