/* Renovation mode (Conts, 14 Oct 2026; migrations 0112, 0115): the line items of
   a sales order by room, used by New SO and Edit SO. Each room is a header row
   (name, line count, move up / down, delete when empty) with its lines straight
   under it and "Add line to <room>". Every line belongs to a room: before a layout
   is chosen the order has one room, Common area, and a line with no room shows
   there (placeRows). Rooms are made from the layout as soon as one is chosen;
   "Generate rooms from layout" adds the missing ones later, asking first. A line
   moves to another room from its small move button. Line numbers run in the order
   shown. Totals, payments and the line cards themselves are Houzs's, unchanged.
   With `card` (New SO, owner 20 Oct 2026) each room is a card of its own in place of
   the one "Line items" card: the rooms are the order's main sections.
   With `compact` (Edit SO, owner 24 Oct 2026) each line is one short row under a column
   header, like the read-only table; the move button is handed to the row to place, and
   lines carrying a `group` (on a delivery order / invoice) are listed first under a slim
   label. */

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowDown, ArrowRightLeft, ArrowUp, GripVertical, LayoutGrid, Plus, Trash2 } from 'lucide-react';
import { cn } from '../../lib/utils';
import { RenovationLineHead, renovationLineStyles } from '../../vendor/scm/components/renovationSoLineCompact';
import { useConfirm } from '../../vendor/scm/components/ConfirmDialog';
import { parseBedrooms } from '../../vendor/shared/renovation-property';
import { generateRooms, groupRoomRows, moveRoom, nextRoomName, renameRoom, type DropPlace } from '../renovation/roomSections';

/** One line: its key, its saved room, and how to draw it given its number in the order shown (0-based).
 *  In compact mode `move` is the line's move button, for the row to place among its own buttons. */
export interface RoomRow { key: string; room: string; group?: string; amountSen?: number; render: (displayIndex: number, move?: ReactNode) => ReactNode }
export interface RoomLayout { label: string; bedrooms: number; bathrooms: number }
/** The page's own card classes, so a room looks like the page's other sections. */
export interface RoomCard { section: string; header: string; title: string; body: string }

const btn = 'inline-flex h-8 items-center gap-1.5 rounded-md border border-border bg-surface px-3 max-sm:h-11 text-[12px] font-semibold text-ink-secondary hover:border-primary hover:text-primary disabled:cursor-not-allowed disabled:opacity-50';
const iconBtn = 'grid place-items-center rounded p-1 max-sm:min-h-11 max-sm:min-w-11 text-ink-secondary hover:bg-surface-dim hover:text-ink disabled:opacity-30';

function RoomName({ name, disabled, inTitle, onRename }: { name: string; disabled?: boolean; inTitle?: boolean; onRename: (to: string) => boolean }) {
  const [draft, setDraft] = useState(name);
  const [bad, setBad] = useState(false);
  const [seen, setSeen] = useState(name);
  if (seen !== name) { setSeen(name); setDraft(name); }
  const commit = () => {
    if (draft === name) return;
    if (onRename(draft)) setBad(false);
    else { setBad(true); setDraft(name); }
  };
  return (
    <input
      aria-label="Room name"
      title={bad ? 'That name is blank or another room has it' : undefined}
      className={cn('min-w-0 flex-1 rounded-md border bg-transparent focus:bg-surface',
        /* Inputs do not inherit the font, so in a card title it is passed down to match the other cards. */
        inTitle ? '-my-1 h-[22px] w-full px-1.5 [font:inherit] [letter-spacing:inherit] [text-transform:inherit] text-inherit' : 'h-8 px-2 text-[13px] font-bold uppercase tracking-wide text-ink',
        bad ? 'border-err' : 'border-transparent hover:border-border focus:border-primary')}
      value={draft}
      disabled={disabled}
      onChange={(e) => { setDraft(e.target.value); setBad(false); }}
      onBlur={commit}
      onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); commit(); } }}
    />
  );
}

/** The small move button on a line: a short list of the other rooms. */
function MoveLine({ rooms, current, onMove, inline }: { rooms: string[]; current: string; onMove: (room: string) => void; inline?: boolean }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [open]);
  const others = rooms.filter((r) => r !== current);
  if (others.length === 0) return null;
  return (
    <div ref={box} className={inline ? 'relative' : 'absolute -top-2.5 right-10 z-10'}>
      {inline ? (
        <button type="button" aria-label="Move this line to another room" title="Move to another room" onClick={() => setOpen((x) => !x)}
          className={renovationLineStyles.iconBtn}>
          <ArrowRightLeft size={14} />
        </button>
      ) : (
        <button type="button" aria-label="Move this line to another room" title="Move to another room" onClick={() => setOpen((x) => !x)}
          className="inline-flex h-6 items-center gap-1 rounded-full border border-border bg-surface px-2 text-[11px] font-semibold text-ink-secondary shadow-sm hover:border-primary hover:text-primary">
          <ArrowRightLeft size={12} /> Move
        </button>
      )}
      {open && (
        <ul role="menu" className="absolute right-0 z-20 mt-1 max-h-60 w-48 overflow-auto rounded-md border border-border bg-surface py-1 shadow-lg">
          {others.map((r) => (
            <li key={r}>
              <button type="button" role="menuitem" className="block w-full px-3 py-1.5 text-left text-[12.5px] hover:bg-primary-soft"
                onClick={() => { setOpen(false); onMove(r); }}>{r}</button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** The part of a layout that decides its rooms. */
/* A new room goes below every other room, often far down a long order (owner, 24 Nov 2026: TC-SO-2604-001 has 73 lines),
   so the page moves to it once it is drawn: its Add line button, the first thing in it. */
function scrollToRoom(name: string, tries = 20): void {
  const target = [...document.querySelectorAll('button')].find((b) => b.textContent.trim() === `Add line to ${name}`);
  if (target) { target.scrollIntoView({ behavior: 'smooth', block: 'center' }); return; }
  if (tries > 0) requestAnimationFrame(() => scrollToRoom(name, tries - 1));
}

export const roomLayoutKey = (layout: RoomLayout | null): string => (layout ? `${layout.bedrooms}|${layout.bathrooms}` : '');

function dropPlaceFromPointer(event: React.DragEvent<HTMLElement>): DropPlace {
  const bounds = event.currentTarget.getBoundingClientRect();
  return event.clientY < bounds.top + bounds.height / 2 ? 'before' : 'after';
}

export function RenovationSoRooms({ rooms, onRoomsChange, rows, onRowRoom, onRowMove, onAddLine, layout, savedLayoutKey, disabled, card, compact, money, pageBreak }: {
  rooms: string[];
  /** `rename` is set when one room was renamed, so the parent moves its lines too. */
  onRoomsChange: (next: string[], rename?: { from: string; to: string }) => void;
  rows: RoomRow[];
  onRowRoom: (key: string, room: string) => void;
  onRowMove?: (key: string, targetKey: string | null, room: string, place: DropPlace) => void;
  onAddLine: (room: string) => void;
  layout: RoomLayout | null;
  /** A saved order: roomLayoutKey of the layout it was saved with, null while that is still loading, undefined for a
      new order. The saved layout arriving is not a choice, so it adds no rooms; only a layout changed here does. */
  savedLayoutKey?: string | null;
  disabled?: boolean;
  /** Each room as its own card (the page's classes) instead of rows inside one card. */
  card?: RoomCard;
  /** One compact row per line under a column header (Edit SO). */
  compact?: boolean;
  /** Shows each room's total (the sum of its rows' amountSen) in its header. */
  money?: (sen: number) => string;
  pageBreak?: { isNewPage: (room: string) => boolean; set: (room: string, on: boolean) => void };
}) {
  const [note, setNote] = useState<string | null>(null);
  const [draggedKey, setDraggedKey] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<{ key: string | null; room: string; place: DropPlace } | null>(null);
  const canDragRows = !!onRowMove && !disabled;
  const dropSlot = (
    <div className="mx-1 my-1 flex h-9 items-center justify-center rounded-md border-[1.5px] border-dashed border-primary bg-primary-soft text-[12px] font-semibold text-primary">Drop here</div>
  );
  const confirm = useConfirm();
  const { rooms: shown, groups, lineNumberOf } = groupRoomRows(rooms, rows);
  /* Choosing or changing the layout adds its rooms straight away (owner, 5 Nov 2026); rooms already here stay. */
  const layoutKey = roomLayoutKey(layout);
  const seenLayout = useRef(layoutKey);
  useEffect(() => {
    /* A cold load of ?edit=1 met the saved layout only after mounting, read it as a new choice and added a room the
       order does not have (click sweep F10, 21 Nov 2026). Wait for the saved one and never count it as a change. */
    if (savedLayoutKey === null) return;
    if (seenLayout.current === layoutKey) return;
    seenLayout.current = layoutKey;
    if (!layout || disabled) return;
    if (savedLayoutKey !== undefined && layoutKey === savedLayoutKey) return;
    const r = generateRooms(shown, layout.bedrooms, layout.bathrooms);
    if (r.added.length > 0) onRoomsChange(r.rooms);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the layout is the trigger
  }, [layoutKey, savedLayoutKey]);
  const displayIndexOf = (rowKey: string): number => (lineNumberOf.get(rowKey) ?? 1) - 1;

  const generate = async () => {
    if (!layout) return;
    const r = generateRooms(shown, layout.bedrooms, layout.bathrooms);
    if (r.added.length === 0) { setNote('Every room of this layout is already here.'); return; }
    if (rows.length > 0 && !(await confirm({
      title: 'Add the rooms of this layout?',
      body: `${r.added.join(', ')} will be added. The rooms already here and their lines stay as they are.`,
      confirmLabel: 'Add rooms',
    }))) return;
    setNote(`Added ${r.added.join(', ')}.`);
    onRoomsChange(r.rooms);
  };

  const toolbar = (
    <div className={cn('flex flex-wrap items-center justify-end gap-2', !card && 'mb-2')}>
      {note && <span role="status" className="text-[12px] text-ink-secondary">{note}</span>}
      {canDragRows && rows.length > 1 && (
        <span className="mr-auto inline-flex items-center gap-1.5 text-[12px] text-ink-secondary"><GripVertical size={14} aria-hidden="true" /> Drag a line by its handle to reorder it or move it to another room.</span>
      )}
      {!layout && <span className="text-[12px] text-ink-muted">Choose the layout under Order information to make the rooms.</span>}
      {!disabled && (
        <button type="button" className={btn} onClick={() => { const name = nextRoomName(shown); onRoomsChange([...shown, name]); scrollToRoom(name); }}>
          <Plus size={14} /> Add room
        </button>
      )}
      <button type="button" className={btn} onClick={() => { void generate(); }} disabled={disabled || !layout}
        title={layout ? `${layout.label}: Living hall, ${layout.bedrooms} bedroom(s), ${layout.bathrooms} bathroom(s), Common area` : undefined}>
        <LayoutGrid size={14} /> Generate rooms from layout
      </button>
    </div>
  );

  const roomParts = (g: { room: string; rows: RoomRow[] }, i: number) => ({
    name: (
      <RoomName name={g.room} disabled={disabled} inTitle={!!card} onRename={(to) => {
        const next = renameRoom(shown, g.room, to);
        if (!next) return false;
        onRoomsChange(next, { from: g.room, to: next[i]! });
        /* Lines shown here without a saved room (Common area by default) follow the new name too. */
        for (const row of g.rows) if (row.room !== next[i]) onRowRoom(row.key, next[i]!);
        return true;
      }} />
    ),
    controls: (
      <>
        <span className="whitespace-nowrap rounded-full border border-border bg-surface px-2 py-0.5 text-[11px] font-semibold text-ink-secondary">{g.rows.length} line{g.rows.length === 1 ? '' : 's'}</span>
        {money && <span aria-label={`${g.room} total`} className="whitespace-nowrap px-1 font-money text-[12px] font-bold text-ink">{money(g.rows.reduce((t, r) => t + (r.amountSen ?? 0), 0))}</span>}
        {pageBreak && (
          <label className={`flex items-center gap-1 whitespace-nowrap text-[12px] text-ink-secondary max-sm:min-h-11${disabled ? ' opacity-50' : ''}`}>
            <input type="checkbox" aria-label={`New page in ${g.room}`} disabled={disabled} checked={pageBreak.isNewPage(g.room)}
              onChange={(e) => pageBreak.set(g.room, e.target.checked)} /> New page
          </label>
        )}
        {!disabled && (
          <>
            <button type="button" aria-label={`Move ${g.room} up`} className={iconBtn} disabled={i === 0} onClick={() => onRoomsChange(moveRoom(shown, i, -1))}><ArrowUp size={15} /></button>
            <button type="button" aria-label={`Move ${g.room} down`} className={iconBtn} disabled={i === groups.length - 1} onClick={() => onRoomsChange(moveRoom(shown, i, 1))}><ArrowDown size={15} /></button>
            <button type="button" aria-label={`Delete ${g.room}`} className={iconBtn} disabled={g.rows.length > 0 || shown.length === 1}
              title={g.rows.length > 0 ? 'Move or remove its lines first' : shown.length === 1 ? 'An order keeps at least one room' : 'Delete this room'}
              onClick={() => onRoomsChange(shown.filter((r) => r !== g.room))}><Trash2 size={15} /></button>
          </>
        )}
      </>
    ),
    lines: (
      <div className={compact ? renovationLineStyles.lines : 'flex flex-col gap-3'}
        onDragOver={(event) => {
          if (!draggedKey) return;
          event.preventDefault();
          event.dataTransfer.dropEffect = 'move';
          if (dropTarget?.room !== g.room) setDropTarget({ key: g.rows.at(-1)?.key ?? null, room: g.room, place: 'after' });
        }}
        onDrop={(event) => {
          if (!draggedKey || !onRowMove) return;
          event.preventDefault();
          const target = dropTarget?.room === g.room ? dropTarget : { key: g.rows.at(-1)?.key ?? null, room: g.room, place: 'after' as const };
          onRowMove(draggedKey, target.key, g.room, target.place);
          setDraggedKey(null); setDropTarget(null);
        }}>
        {compact && g.rows.length > 0 && (canDragRows ? (
          <div className="flex"><span aria-hidden="true" className="w-9 flex-none" /><div className="min-w-0 flex-1"><RenovationLineHead /></div></div>
        ) : <RenovationLineHead />)}
        {g.rows.map((row, j) => {
          const prev = g.rows[j - 1]?.group;
          // After a locked group, the open lines get their own label so they do not read as locked too.
          const label = row.group ? (row.group !== prev ? row.group : null) : prev ? 'Open to change' : null;
          const divider = label && <div className={renovationLineStyles.divider}>{label}</div>;
          if (compact) {
            const isRowDraggable = canDragRows && !row.group;
            const move = !disabled ? <MoveLine inline rooms={shown} current={g.room} onMove={(room) => onRowRoom(row.key, room)} /> : undefined;
            const slotBefore = dropTarget?.key === row.key && dropTarget.place === 'before' && dropSlot;
            const slotAfter = dropTarget?.key === row.key && dropTarget.place === 'after' && dropSlot;
            const rendered = row.render(displayIndexOf(row.key), move);
            if (!canDragRows) return <div key={row.key}>{divider}{rendered}</div>;
            return (
              <div key={row.key}>
                {divider}
                {slotBefore}
                <div data-room-row className={cn('flex', compact ? 'items-start' : 'items-center', draggedKey === row.key && 'opacity-40')}
                  onDragOver={isRowDraggable && draggedKey !== row.key ? (event) => {
                    if (!draggedKey) return;
                    event.preventDefault(); event.stopPropagation();
                    event.dataTransfer.dropEffect = 'move';
                    const place = dropPlaceFromPointer(event);
                    if (dropTarget?.key !== row.key || dropTarget.place !== place) setDropTarget({ key: row.key, room: g.room, place });
                  } : undefined}>
                  {isRowDraggable ? (
                    <button type="button" draggable aria-label="Drag to reorder this line" title="Drag to move this line, or press the up or down arrow"
                      className={cn('inline-flex h-11 w-9 flex-none cursor-grab items-center justify-center rounded-md text-ink-secondary hover:bg-primary-soft hover:text-primary focus-visible:bg-primary-soft focus-visible:text-primary active:cursor-grabbing sm:h-9', compact && 'sm:mt-[7px]')}
                      onDragStart={(event) => {
                        event.dataTransfer.effectAllowed = 'move';
                        event.dataTransfer.setData('text/plain', row.key);
                        const rowElement = event.currentTarget.closest('[data-room-row]');
                        if (rowElement) event.dataTransfer.setDragImage(rowElement, 18, 18);
                        setDraggedKey(row.key);
                      }}
                      onDragEnd={() => { setDraggedKey(null); setDropTarget(null); }}
                      onKeyDown={(event) => {
                        const neighbour = event.key === 'ArrowUp' ? g.rows[j - 1] : event.key === 'ArrowDown' ? g.rows[j + 1] : undefined;
                        if (!neighbour || neighbour.group) return;
                        event.preventDefault();
                        onRowMove(row.key, neighbour.key, g.room, event.key === 'ArrowUp' ? 'before' : 'after');
                      }}>
                      <GripVertical size={18} />
                    </button>
                  ) : <span aria-hidden="true" className="w-9 flex-none" />}
                  <div className="min-w-0 flex-1">{rendered}</div>
                </div>
                {slotAfter}
              </div>
            );
          }
          return (
            <div key={row.key}>
              {divider}
              <div className="relative">
                {!disabled && <MoveLine rooms={shown} current={g.room} onMove={(room) => onRowRoom(row.key, room)} />}
                {row.render(displayIndexOf(row.key))}
              </div>
            </div>
          );
        })}
        {g.rows.length === 0 && disabled && <p className="px-2 text-[12px] text-ink-muted">No lines in this room.</p>}
        {draggedKey && g.rows.every((row) => row.key === draggedKey) && (
          dropTarget?.room === g.room ? dropSlot : <div className="mx-1 my-1 rounded-md border border-dashed border-border px-3 py-2.5 text-center text-[12px] text-ink-secondary">Drop here to move it into {g.room}</div>
        )}
        {!disabled && (
          <button type="button" onClick={() => onAddLine(g.room)}
            className="mt-2 inline-flex min-h-11 items-center gap-1.5 self-start rounded-md border border-border bg-surface px-3 text-[12.5px] font-semibold text-ink hover:border-primary hover:text-primary sm:min-h-9">
            <Plus size={14} /> Add line to {g.room}
          </button>
        )}
      </div>
    ),
  });

  if (card) {
    return (
      <>
        {toolbar}
        {groups.map((g, i) => {
          const p = roomParts(g, i);
          return (
            <section key={g.room} aria-label={g.room} className={card.section}>
              <header className={cn(card.header, 'flex-wrap gap-y-1')}>
                <h2 className={cn(card.title, 'min-w-0 flex-1 basis-36')}>{p.name}</h2>
                <div className="flex flex-none items-center gap-1">{p.controls}</div>
              </header>
              <div className={card.body}>{p.lines}</div>
            </section>
          );
        })}
      </>
    );
  }

  return (
    <div className="flex flex-col">
      {toolbar}
      {groups.map((g, i) => {
        const p = roomParts(g, i);
        return (
          <section key={g.room} className="border-t border-border pt-2 pb-3 first-of-type:border-t-0">
            <header className="mb-2 flex items-center gap-1">{p.name}{p.controls}</header>
            {p.lines}
          </section>
        );
      })}
    </div>
  );
}

/** The order's layout for the rooms, from the Order information block (null when not chosen). */
export function roomLayoutOf(v: { layoutLabel: string; bedrooms: string; bathrooms: string }): RoomLayout | null {
  const b = parseBedrooms(v.bedrooms).count;
  const t = Number(v.bathrooms);
  if (b === null || v.bathrooms === '' || !Number.isInteger(b) || !Number.isInteger(t)) return null;
  return { label: v.layoutLabel || `${b} bed ${t} bath`, bedrooms: b, bathrooms: t };
}
