import { useMemo, useState, type DragEvent, type ReactElement, type ReactNode } from 'react';
import { GripVertical, MessageSquare, Minus, Plus, SlidersHorizontal, Trash2, Undo2 } from 'lucide-react';
import { qtyLabel } from '../../vendor/shared/renovation-money';
import type { DocSection, LineSpec, VoEdits } from '../../lib/renovation/api';
import { GridColumnGrip, useGridColumns, type GridTable } from '../../components/GridColumnGrip';
import { cn } from '../../lib/utils';
import { RenovationVariantPicker, hasVariantPickers } from '../../vendor/scm/components/renovationVariantPicker';
import { VoItemPicker } from './VoItemPicker';
import { MoneyInput, rm } from './shared';
import { NumberInput } from '../../vendor/scm/components/NumberInput';
import {
  addLine, dropAdd, removeLine, roomsOf, setAddPrice, setAddQty, setAddRemark, setLineOptions, setLinePrice, setLineQty, setLineRemark,
  swapLine, totalsOf, undoLine, type Room, type RoomRow,
} from './voRoomModel';

const ROW_TINT: Record<RoomRow['kind'], string> = { same: '', changed: 'bg-warning-bg/60', added: 'bg-synced-bg/60', removed: 'bg-err-bg/60', gone: 'bg-surface-2' };
const BADGE: Record<RoomRow['kind'], { text: string; cls: string } | null> = {
  same: null,
  gone: { text: 'Undo to save', cls: 'bg-err-bg text-err' },
  changed: { text: 'Changed', cls: 'bg-warning-bg text-warning-text' },
  added: { text: 'New', cls: 'bg-synced-bg text-synced' },
  removed: { text: 'Removed', cls: 'bg-err-bg text-err' },
};
const GRID = 'lg:grid lg:grid-cols-[var(--cols-vo-lines,160px_minmax(0,1fr)_150px_110px_120px_100px)] lg:items-center lg:gap-3';
const VO_TABLE: GridTable = {
  name: 'vo-lines',
  columns: [{ least: 90, px: 160 }, { least: 0 }, { least: 130, px: 150 }, { least: 70, px: 110 }, { least: 80, px: 120 }, { least: 100, px: 100 }],
};
const STEP_BUTTON = 'inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-md border border-border bg-surface text-ink hover:bg-surface-2 disabled:opacity-50 lg:h-8 lg:w-8';
export const ACTION_BUTTON = 'inline-flex h-11 items-center justify-center gap-1.5 rounded-md border border-border bg-surface px-3 text-[13px] font-medium text-ink hover:bg-surface-2 disabled:opacity-50 lg:h-8 lg:px-2 lg:text-[12px]';
const WRAP = 'min-w-0 [overflow-wrap:anywhere]';

/* Not inputCls: cn only joins classes, so its h-9 would beat a 44px phone height. */
const FIELD = 'w-full min-w-0 rounded-md border border-border bg-surface px-2.5 text-ink focus:border-primary disabled:bg-surface-2 disabled:text-ink-muted h-11 text-[16px] lg:h-8 lg:text-[12.5px]';

const REMARK_FIELD = 'w-full min-w-0 min-h-[88px] rounded-md border border-border bg-surface px-2.5 py-2 text-ink focus:border-primary text-[16px] lg:text-[12.5px]';

const signed = (sen: number): string => (sen > 0 ? `+${rm(sen)}` : rm(sen));

export function VoRoomEditor({ sections, edits, onChange, disabled, contractError, onRetry, specs, onReorder }: {
  // null while the contract loads: no row is drawn until it is here, or every saved edit would read as gone.
  sections: DocSection[] | null; edits: VoEdits; onChange: (next: VoEdits) => void; disabled: boolean;
  contractError: string | null; onRetry: () => void;
  specs: Record<string, LineSpec>;
  /** A contract line dragged to a new place in its room (owner, 1 Dec 2026): every contract line's SO line id, in the
      new order. The order is layout, so it saves straight away, not with the VO. */
  onReorder?: (soItemIds: string[]) => void;
}): ReactElement {
  const [isChangesOnly, setIsChangesOnly] = useState(false);
  const [newRoom, setNewRoom] = useState('');
  const rooms = useMemo(() => (sections ? roomsOf(sections, edits, specs) : []), [sections, edits, specs]);
  const totals = totalsOf(rooms);
  const summary = [totals.changed && `${totals.changed} changed`, totals.added && `${totals.added} added`, totals.removed && `${totals.removed} removed`].filter(Boolean).join(' · ') || 'No changes yet';
  const shown = isChangesOnly ? rooms.map((room) => ({ ...room, rows: room.rows.filter((row) => row.kind !== 'same') })).filter((room) => room.rows.length > 0) : rooms;

  if (!sections) {
    return contractError ? (
      <div role="alert" className="flex flex-wrap items-center gap-3 rounded-lg border border-err/40 bg-err-bg px-4 py-3 text-[13px] text-err">
        <span className="min-w-0 flex-1">The contract lines could not be loaded: {contractError}</span>
        <button type="button" className={ACTION_BUTTON} onClick={onRetry}>Retry</button>
      </div>
    ) : (
      <div className="space-y-3" aria-busy="true" aria-label="Loading contract lines">
        {[0, 1].map((i) => <div key={i} className="h-40 animate-pulse rounded-xl border border-border bg-surface-2" />)}
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-border bg-surface px-3 py-2">
        <h2 className="flex-1 text-[13.5px] font-semibold text-ink">Contract by room</h2>
        <span className="text-[12.5px] text-ink-secondary">{summary}</span>
        <button type="button" aria-pressed={isChangesOnly} onClick={() => setIsChangesOnly((on) => !on)}
          className={cn(ACTION_BUTTON, isChangesOnly && 'border-primary bg-primary-soft text-primary-ink')}>
          {isChangesOnly ? 'Showing changes only' : 'Show changes only'}
        </button>
      </div>

      {shown.length === 0 && (
        <div className="rounded-lg border border-dashed border-border bg-surface px-4 py-6 text-center text-[13px] text-ink-muted">
          {isChangesOnly ? 'Nothing changed yet.' : 'No contract line can be changed. Add a line in a new room below.'}
        </div>
      )}

      {shown.map((room) => (
        <RoomCard key={room.name} room={room} edits={edits} onChange={onChange} disabled={disabled}
          onReorder={onReorder && !isChangesOnly ? (roomIds) => {
            const ids = rooms.flatMap((x) => (x.name === room.name ? roomIds : x.rows.filter(isContractRow).map((row) => row.soItemId ?? '')));
            onReorder(ids.filter(Boolean));
          } : undefined} />
      ))}

      {!disabled && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-dashed border-border bg-surface px-3 py-2">
          <label className="flex min-w-0 flex-1 items-center gap-2 text-[12.5px] text-ink-secondary">
            New room
            <input className={cn(FIELD, 'flex-1')} value={newRoom} onChange={(e) => setNewRoom(e.target.value)} placeholder="Kitchen" />
          </label>
          <div className="w-full sm:w-56" aria-label="Pick the first product for the new room">
            <VoItemPicker mode="add" value={null} title={`Add items · ${newRoom.trim() || 'new room'}`} disabled={!newRoom.trim()}
              onPick={(p) => onChange(addLine(edits, newRoom, p))} onClose={() => setNewRoom('')} />
          </div>
        </div>
      )}
    </div>
  );
}

/** A line already on the contract (not one this VO adds, not one another VO took away): the ones that can be dragged. */
const isContractRow = (row: RoomRow): boolean => row.kind !== 'added' && row.kind !== 'gone' && !!row.line && !!row.soItemId;

function RoomCard({ room, edits, onChange, disabled, onReorder }: {
  room: Room; edits: VoEdits; onChange: (e: VoEdits) => void; disabled: boolean; onReorder?: (roomIds: string[]) => void;
}): ReactElement {
  useGridColumns(VO_TABLE);
  const [draggedKey, setDraggedKey] = useState<string | null>(null);
  const [overKey, setOverKey] = useState<string | null>(null);
  const canDrag = !!onReorder && !disabled && room.rows.filter(isContractRow).length > 1;
  const dropOn = (target: RoomRow, event: DragEvent<HTMLLIElement>): void => {
    event.preventDefault();
    const moved = room.rows.find((row) => row.key === draggedKey);
    setDraggedKey(null); setOverKey(null);
    if (!moved || moved.key === target.key || !onReorder) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const after = event.clientY > rect.top + rect.height / 2;
    const rest = room.rows.filter((row) => isContractRow(row) && row.key !== moved.key);
    const at = rest.findIndex((row) => row.key === target.key);
    rest.splice(after ? at + 1 : at, 0, moved);
    onReorder(rest.map((row) => row.soItemId ?? ''));
  };
  const dragFor = (r: RoomRow): RowDrag | undefined => (canDrag && isContractRow(r) ? {
    handle: (
      <button type="button" draggable aria-label={`Drag ${r.name} to reorder it`} title="Drag to move this line, or press the up or down arrow"
        className="mt-0.5 hidden shrink-0 cursor-grab text-ink-muted hover:text-ink lg:inline-flex"
        onDragStart={(event) => {
          event.dataTransfer.effectAllowed = 'move';
          event.dataTransfer.setData('text/plain', r.key);
          const li = event.currentTarget.closest('li');
          if (li) event.dataTransfer.setDragImage(li, 18, 18);
          setDraggedKey(r.key);
        }}
        onDragEnd={() => { setDraggedKey(null); setOverKey(null); }}
        onKeyDown={(event) => {
          if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
          event.preventDefault();
          const list = room.rows.filter(isContractRow);
          const at = list.findIndex((row) => row.key === r.key);
          const to = event.key === 'ArrowUp' ? at - 1 : at + 1;
          if (at < 0 || to < 0 || to >= list.length) return;
          const next = [...list];
          [next[at], next[to]] = [next[to]!, next[at]!];
          onReorder(next.map((row) => row.soItemId ?? ''));
        }}>
        <GripVertical size={15} aria-hidden="true" />
      </button>
    ),
    li: {
      onDragOver: (event) => { if (!draggedKey) return; event.preventDefault(); event.dataTransfer.dropEffect = 'move'; setOverKey(r.key); },
      onDrop: (event) => dropOn(r, event),
    },
    className: cn(draggedKey === r.key && 'opacity-40', overKey === r.key && draggedKey !== r.key && 'outline outline-2 -outline-offset-2 outline-primary'),
  } : undefined);
  return (
    <section className="overflow-hidden rounded-xl border border-border bg-surface" aria-label={room.name}>
      <div className="flex items-center gap-2 border-b border-border bg-surface-2 px-3 py-2">
        <h3 className="min-w-0 flex-1 truncate text-[13.5px] font-semibold text-ink">{room.name}</h3>
        {room.deltaSen !== 0 && <span className={cn('text-[12.5px] font-semibold tabular-nums', room.deltaSen < 0 ? 'text-err' : 'text-synced')}>{signed(room.deltaSen)}</span>}
      </div>
      <div className={cn('hidden border-b border-border-subtle px-3 py-1.5 text-[10.5px] font-semibold uppercase tracking-wide text-ink-muted', GRID)} data-grid-head="">
        <span className="relative">SKU<GridColumnGrip table={VO_TABLE} i={0} /></span>
        <span className="relative">Item<GridColumnGrip table={VO_TABLE} i={1} /></span>
        <span className="relative">Qty<GridColumnGrip table={VO_TABLE} i={2} /></span>
        <span className="relative text-right">Unit price<GridColumnGrip table={VO_TABLE} i={3} /></span>
        <span className="text-right">Amount</span><span />
      </div>
      <ul>
        {room.rows.map((r) => <RowView key={r.key} r={r} edits={edits} onChange={onChange} disabled={disabled} drag={dragFor(r)} />)}
      </ul>
      {!disabled && (
        <div className="flex flex-wrap items-center gap-2 border-t border-border-subtle px-3 py-2">
          <span className={cn('text-[12.5px] text-ink-secondary', WRAP)}>Add line in {room.name}</span>
          <div className="w-full sm:w-56"><VoItemPicker mode="add" value={null} title={`Add items · ${room.name}`} onPick={(p) => onChange(addLine(edits, room.name, p))} /></div>
        </div>
      )}
    </section>
  );
}

interface RowDrag {
  handle: ReactNode;
  li: { onDragOver: (event: DragEvent<HTMLLIElement>) => void; onDrop: (event: DragEvent<HTMLLIElement>) => void };
  className: string | false | undefined;
}

function RowView({ r, edits, onChange, disabled, drag }: { r: RoomRow; edits: VoEdits; onChange: (e: VoEdits) => void; disabled: boolean; drag?: RowDrag }): ReactElement {
  const [panel, setPanel] = useState<'options' | 'remark' | null>(null);
  const badge = BADGE[r.kind];
  if (r.kind === 'gone') {
    return (
      <li className={cn('flex flex-wrap items-center gap-2 border-b border-border-subtle px-3 py-2.5 last:border-b-0', ROW_TINT.gone)}>
        <span className={cn('flex-1 text-[13px] text-ink-secondary', WRAP)}>{r.name}{r.sku ? ` (${r.sku})` : ''}: another VO changed this line, so this edit cannot be saved.</span>
        {badge && <span className={cn('shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold', badge.cls)}>{badge.text}</span>}
        {!disabled && r.soItemId && <button type="button" className={ACTION_BUTTON} aria-label={`Undo the edit to ${r.name}`} onClick={() => onChange(undoLine(edits, r.soItemId ?? ''))}><Undo2 size={15} />Undo</button>}
      </li>
    );
  }
  const isRemoved = r.kind === 'removed';
  const { line, addIndex, soItemId } = r;
  const setQty = (qty: number): void => {
    if (line) onChange(setLineQty(edits, line, qty));
    else if (addIndex !== null) onChange(setAddQty(edits, addIndex, qty));
  };
  const setPrice = (sen: number): void => {
    if (line) onChange(setLinePrice(edits, line, sen));
    else if (addIndex !== null) onChange(setAddPrice(edits, addIndex, sen));
  };
  const setRemark = (text: string): void => {
    if (line) onChange(setLineRemark(edits, line, r.spec, text));
    else if (addIndex !== null) onChange(setAddRemark(edits, addIndex, text));
  };
  const { spec } = r;
  const canPickOptions = Boolean(line && spec && hasVariantPickers(spec.group) && r.sku && !isRemoved && !disabled);
  const canRemark = !isRemoved && !disabled;
  const togglePanel = (which: 'options' | 'remark'): void => setPanel((open) => (open === which ? null : which));
  /* Phone: name, SKU, then qty with the amount, then price with the action. Wide screens: the wrappers dissolve
     (lg:contents) and lg:order puts each cell in its grid column. */
  return (
    <li className={cn('flex flex-col gap-2 border-b border-border-subtle px-3 py-2.5 last:border-b-0', GRID, ROW_TINT[r.kind], drag?.className)} {...drag?.li}>
      <div className="flex min-w-0 items-start gap-2 lg:order-2">
        {drag?.handle}
        <div className={cn('flex-1', WRAP)}>
          {r.oldName && <span className="block text-[12px] text-ink-muted line-through">{r.oldName}</span>}
          <span className={cn('block text-[14px] font-medium text-ink lg:text-[13px]', isRemoved && 'text-err line-through')}>{r.name}</span>
          {r.optionsChanged ? (
            <span className="block text-[12px] font-semibold text-warning-text">Options changed</span>
          ) : spec?.optionsText ? (
            <span className="block text-[12px] text-ink-secondary">{spec.optionsText}</span>
          ) : null}
          {r.oldRemark !== null && <span className="block text-[12px] text-ink-muted line-through">Remark: {r.oldRemark}</span>}
          {r.remark && <span className="block text-[12px] text-ink-secondary">Remark: {r.remark}</span>}
        </div>
        {badge && <span className={cn('shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold', badge.cls)}>{badge.text}</span>}
      </div>

      <div className="min-w-0 lg:order-1">
        {line && !isRemoved && !disabled ? (
          <VoItemPicker mode="replace" value={r.sku} title={`Change item · ${r.name}`} onPick={(p) => onChange(swapLine(edits, line, p, r.spec))} />
        ) : (
          <span className={cn('block truncate font-mono text-[11.5px]', isRemoved && 'text-err line-through')}>{r.sku ?? '-'}</span>
        )}
        {r.oldSku && <span className="mt-0.5 block truncate font-mono text-[11px] text-ink-muted line-through">{r.oldSku}</span>}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 lg:contents">
        <div className="flex items-center gap-2 lg:order-3">
          {isRemoved ? (
            <span className="text-[12.5px] font-semibold text-err">Removed ({r.qty})</span>
          ) : r.sizable ? (
            /* Sold by length or area: the qty is typed and may be a size like 20.5 (owner, 2 Dec 2026). */
            <span className="flex items-center gap-1.5 tabular-nums">
              <NumberInput sign="unsigned" decimal step={1} min={0} aria-label={`Quantity of ${r.name}`} disabled={disabled}
                className="h-11 w-20 rounded-md border border-border bg-surface px-2 text-right text-[16px] lg:h-8 lg:text-[12.5px]"
                value={r.qty === 0 ? null : r.qty} onValueChange={(n) => { if (n != null && n > 0) setQty(n); }} />
              <span className="text-[11px] text-ink-muted">{String(line?.measureUom ?? line?.uom ?? '').toUpperCase()}</span>
              {r.oldQty !== null && <span className="block text-[11px] text-ink-muted">was {r.oldQty}</span>}
            </span>
          ) : r.measured ? (
            <span className="text-[12.5px] tabular-nums">{line ? qtyLabel({ qty: line.qty, measureMilli: line.measureMilli ?? null, measureUom: line.measureUom, uom: line.uom }) : r.qty}</span>
          ) : (
            <>
              {/* An added line stops at 1: taking it out is the Take out button, never a mis-tap on minus. */}
              <button type="button" className={STEP_BUTTON} disabled={disabled || (r.kind === 'added' && r.qty <= 1)} aria-label={`One less ${r.name}`} onClick={() => setQty(r.qty - 1)}><Minus size={15} /></button>
              <span className="min-w-[44px] text-center tabular-nums">
                <span className="block text-[15px] font-semibold lg:text-[13px]">{r.qty}</span>
                {r.oldQty !== null && <span className="block text-[11px] text-ink-muted">was {r.oldQty}</span>}
              </span>
              <button type="button" className={STEP_BUTTON} disabled={disabled} aria-label={`One more ${r.name}`} onClick={() => setQty(r.qty + 1)}><Plus size={15} /></button>
            </>
          )}
        </div>
        <div className="min-w-0 text-right tabular-nums lg:order-5">
          <span className={cn('block text-[14px] font-semibold lg:text-[13px] lg:font-normal', isRemoved && 'text-ink-muted line-through')}>{rm(r.amountSen)}</span>
          {r.deltaSen !== 0 && <span className={cn('block text-[12px] font-semibold', r.deltaSen < 0 ? 'text-err' : 'text-synced')}>{signed(r.deltaSen)}</span>}
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 lg:contents">
        <label className="flex items-center gap-2 lg:order-4 lg:block">
          <span className="text-[12px] text-ink-secondary lg:sr-only">Unit price</span>
          <span className="block w-28 lg:w-full">
            <MoneyInput value={r.unitPriceSen} onChange={(sen) => setPrice(sen ?? 0)} disabled={disabled || isRemoved || (r.measured && !r.sizable)}
              ariaLabel={`Unit price of ${r.name}`} className={FIELD} />
            {r.oldPriceSen !== null && <span className="mt-0.5 block text-right text-[11px] text-ink-muted line-through">{rm(r.oldPriceSen)}</span>}
          </span>
        </label>
        <div className="flex flex-wrap justify-end gap-1.5 lg:order-6">
          {canPickOptions && (
            <button type="button" className={cn(ACTION_BUTTON, panel === 'options' && 'border-primary bg-primary-soft')} aria-expanded={panel === 'options'}
              aria-label={`Options of ${r.name}`} title="Options" onClick={() => togglePanel('options')}><SlidersHorizontal size={15} /><span className="lg:sr-only">Options</span></button>
          )}
          {canRemark && (
            <button type="button" className={cn(ACTION_BUTTON, panel === 'remark' && 'border-primary bg-primary-soft')} aria-expanded={panel === 'remark'}
              aria-label={`Remark on ${r.name}`} title="Remark" onClick={() => togglePanel('remark')}><MessageSquare size={15} /><span className="lg:sr-only">Remark</span></button>
          )}
          {!disabled && r.kind === 'same' && line && (
            <button type="button" className={cn(ACTION_BUTTON, 'text-err')} aria-label={`Remove ${r.name}`} title="Remove" onClick={() => onChange(removeLine(edits, line))}><Trash2 size={15} /><span className="lg:sr-only">Remove</span></button>
          )}
          {!disabled && (r.kind === 'changed' || isRemoved) && soItemId && (
            <button type="button" className={ACTION_BUTTON} aria-label={`Undo the changes to ${r.name}`} onClick={() => onChange(undoLine(edits, soItemId))}><Undo2 size={15} />Undo</button>
          )}
          {!disabled && r.kind === 'added' && addIndex !== null && (
            <button type="button" className={cn(ACTION_BUTTON, 'text-err')} aria-label={`Take out ${r.name}`} title="Take out" onClick={() => onChange(dropAdd(edits, addIndex))}><Trash2 size={15} /><span className="lg:sr-only">Take out</span></button>
          )}
        </div>
      </div>

      {panel === 'options' && canPickOptions && line && spec && r.sku && (
        <div className="rounded-lg border border-border bg-surface p-3 lg:order-7 lg:col-span-6">
          <RenovationVariantPicker category={spec.group} itemCode={r.sku} variants={r.variants}
            onPatch={(patch) => onChange(setLineOptions(edits, line, spec, patch))} />
        </div>
      )}
      {panel === 'remark' && canRemark && (
        <label className="flex flex-col gap-1 lg:order-7 lg:col-span-6">
          <span className="text-[12px] text-ink-secondary">Remark (shows on the SO line once approved)</span>
          <textarea className={REMARK_FIELD} maxLength={500} value={r.remark ?? ''}
            onChange={(event) => setRemark(event.target.value)} placeholder="Grey handles, deliver after 6pm" />
        </label>
      )}
    </li>
  );
}
