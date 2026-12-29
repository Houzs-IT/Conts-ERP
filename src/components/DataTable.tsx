import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type ReactElement, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { useStepParams } from '../lib/useStepParams';
import Icon from './Icon';
import { Button } from './Button';
import { CloseButton } from './CloseButton';
import { DialogFrame } from './Modal';
import { Field } from './Field';
import { DateField, MoneyInput, NumberInput, parseScaled, formatScaled } from './inputs';
import { EmptyState } from './States';
import { StaleBanner } from './DataState';
import { BusyLine, CardRowsSkeleton, RowsSkeleton } from './Loading';
import { PageControls } from './PageControls';
import { useToast } from './Toast';
import { PhoneText } from './PhoneText';
import { Floating, ToolButton, TableFilterChipsContext, type TableFilterChips, PanelItem, PanelHeading, StatusCell, ChannelCell, PersonCell, channelLabel } from './DataTableParts';
import { useTableViews, type TableLayout, type SavedView } from './DataTableViews';
import { phoneCardFacts, hasValue } from '../lib/phoneCard';
import { accountOrderNewer, columnControls, columnSaver, COLUMN_DRAG_TYPE, dropSide, layoutKeys, moveColumn, readLayout, viewKeepsColumns, type LayoutKeys } from '../lib/columnOrder';
import { useSession } from '../lib/session';
import { isFieldRole } from '../lib/fieldRoles';
import { resolveRelative, isRelative } from '../lib/relativeDates';
import { rm, date as fmtDate, dateTime as fmtDateTime, count as fmtCount, plural, dayInMalaysia } from '../lib/format';
import { phone as fmtPhone } from '../lib/phone';
import { useWidthAtLeast } from '../lib/useMedia';
import { downloadTable, type ExportColumn, type ExportCell, type ExportKind } from '../lib/export';
import { cx, TONE } from '../lib/design-tokens';
import { statusOf, type AnyTone, type StatusEntity } from '../lib/status';
import { errorMessage } from '../lib/api';
import { useFillHeight } from '../lib/useFillHeight';

/**
 * The one table every list in the app uses (like Houzs's DataTable and Hookka's DataGrid).
 *
 *  - Columns are typed (text, date, money, number, ref, status, channel, person): the type picks the cell face,
 *    the sort (on the raw value: sen, ISO dates), the filter (text contains, pick from a list, date range,
 *    number range) and how the column is exported.
 *  - Sort, column filters and the page live in the URL, so a link or a refresh shows the same list.
 *  - Client mode (default): every row is here; the table sorts, filters and pages them itself.
 *    Server mode (`server`): the page reads the same URL keys into its API call; the table only draws the page
 *    and, for exports, asks `server.fetchAll` for every matching row.
 *  - People choose and order columns, save the whole set-up as a named view (theirs or, for management, the
 *    company's) and pick a default; export the visible columns of the filtered rows as CSV or Excel; tick rows
 *    for bulk actions.
 *  - The previous rows stay on screen while the next ones load. Phones get one card per row.
 */

export type ColumnType = 'text' | 'date' | 'datetime' | 'money' | 'number' | 'ref' | 'status' | 'channel' | 'person' | 'phone';
export type FilterKind = 'text' | 'select' | 'date' | 'number';
export type Raw = string | number | boolean | null | undefined;

export interface FilterOption { value: string; label: string; group?: string; /** How many rows this option would show, drawn after the label in the Filters panel (not in the chip). */ count?: number | null }

export interface FilterSpec {
  kind: FilterKind;
  /** Choices for `select`. Left out in client mode, they are the distinct values in the rows. */
  options?: FilterOption[];
  /** Select: 'menu' shows a box that opens a searchable, grouped list in place of chips (for long lists of people). */
  display?: 'chips' | 'menu';
  /** Server mode: the URL parameter the list endpoint reads for this filter (text and select). */
  param?: string;
  /** Server mode: the two URL parameters of a range (date and number), e.g. ['from', 'to']. */
  params?: [string, string];
  /** Select: allow ticking more than one value (sent comma-separated). Default true in client mode. */
  multi?: boolean;
  /** Label above the inputs, e.g. "Stays that touch these dates". */
  hint?: string;
  bounds?: RangeBounds;
}

export interface Column<R> {
  key: string;
  label: string;
  type?: ColumnType;
  /** Raw value for sort, filter and export: sen for money, ISO for dates, the code for status and channel. */
  value?: (r: R) => Raw;
  /** Cell face. Defaults to the type's face of `value`. */
  render?: (r: R) => ReactNode;
  /** A muted second line under the cell. */
  sub?: (r: R) => ReactNode;
  alert?: (row: R) => string | null;
  /** status columns: the stored value's entity in src/lib/status.ts; words and colour come from there. */
  entity?: StatusEntity;
  /** status columns that are not a stored status (a flag, a computed state): label and tone. The label is also what is
   *  sorted, filtered on and exported. */
  status?: (r: R) => { label: string; tone: AnyTone; outline?: boolean } | null;
  /** What a text filter searches and an export writes, when it differs from `value`. */
  text?: (r: R) => string | null | undefined;
  /** Export cell override (money in sen, dates ISO). */
  exportValue?: (r: R) => ExportCell;
  /** Leave the column out of exports (action buttons, pictures). */
  noExport?: boolean;
  /** How the export writes this column when it differs from the type (e.g. a stay shown as one date range). */
  exportKind?: ExportKind;
  /** Minimum width in px; the column also takes this share of any spare width. */
  width?: number;
  align?: 'left' | 'right' | 'center';
  /** false: no sorting. Server mode sorts only columns with a sortKey (or sortable: true, using `key`). */
  sortable?: boolean;
  sortKey?: string;
  /** false: no filter. Left out: the type's filter in client mode, none in server mode. */
  filter?: FilterSpec | false;
  filterMatch?: (r: R, picked: ReadonlySet<string>) => boolean;
  /** Hidden until someone turns it on in Columns. */
  hidden?: boolean;
  /** false: always shown (the column that names the row). */
  hideable?: boolean;
  /** Header tooltip explaining the figure. */
  title?: string;
  /** Phone card role: title (bold first line), right (top right, e.g. the amount), badge, meta (default), hide, or
   *  action: the column's own render (a row's button) under the card, so a phone can do what the desk row's button does. */
  phone?: 'title' | 'right' | 'badge' | 'meta' | 'hide' | 'action';
  struck?: (r: R) => boolean;
}

export interface TotalRow {
  label: ReactNode;
  cells: Partial<Record<string, ReactNode>>;
}

export interface ServerMode<R> {
  total: number;
  /** Page and size the server answered with (it clamps them). */
  page: number;
  pageSize: number;
  sizes?: number[];
  defaultPageSize?: number;
  /** Every row matching the current filters, for an export. Left out, exports hold the rows on screen. */
  fetchAll?: (onProgress: (got: number, total: number) => void) => Promise<R[]>;
}

export interface DataTableProps<R> {
  /** Names the table for saved views and remembered columns: lowercase, e.g. 'bookings', 'owner.statements'. */
  id: string;
  columns: Column<R>[];
  /** null until the first load. */
  rows: R[] | null;
  rowKey: (r: R) => string;
  loading?: boolean;
  error?: string | null;
  onRetry?: () => void;
  onRowClick?: (r: R) => void;
  renderBelow?: (row: R) => ReactNode;
  rowTone?: (r: R) => 'gold' | 'warning' | 'critical' | 'muted' | null | undefined;
  /** URL key prefix, for a page with more than one table. */
  urlPrefix?: string;
  /** Client mode: the order before anyone sorts, e.g. 'revenue:desc'. */
  defaultSort?: string;
  /** Client mode rows per page. 0 = no paging. */
  pageSize?: number;
  server?: ServerMode<R>;
  /** Inside the card above the toolbar: tabs, page-level filters. */
  header?: ReactNode;
  /** Left side of the toolbar: search box, page-level filters. */
  toolbar?: ReactNode;
  /** Right side of the toolbar, before Views / Columns / Export. */
  actions?: ReactNode;
  /** Under the toolbar, above the rows (totals, notes). */
  above?: ReactNode;
  /** URL parameters the page owns (tabs, page filters) that a saved view should remember too. */
  viewParams?: string[];
  /** Page-level filters are on (so an empty list reads "nothing matches"). */
  filtered?: boolean;
  onClearFilters?: () => void;
  /** Wide screens show the filters here all the time, in place of the Filter button; phones keep the bottom sheet. */
  inlineFiltersTarget?: HTMLElement | null;
  empty?: { title: string; body?: ReactNode; action?: { label: string; onClick: () => void }; icon?: string };
  /** Tick boxes. A function picks which rows can be ticked. */
  selectable?: boolean | ((r: R) => boolean);
  /** Buttons in the bar that appears once rows are ticked. */
  bulkActions?: (selected: R[], clear: () => void) => ReactNode;
  /** Clearing the ticks when this changes (e.g. the tab). Filters, sort and page already do. */
  selectionKey?: string;
  /** File and sheet name of exports. */
  exportName?: string;
  /** The page writes its own Excel in place of the table's Excel and CSV (e.g. the payouts' bank sheet). Gets the ticked rows, or none for every row under the filters. */
  onExport?: { hint: string; run: (only?: R[]) => Promise<void> };
  noun?: [string, string];
  /** Phone card override. */
  renderCard?: (r: R) => ReactNode;
  cardsOnly?: boolean;
  /** Height cap of the scroll box (the header sticks inside it). Default fills the window below the toolbar. */
  maxHeight?: string;
  /** No card frame, for a table inside a card that already has one. */
  bare?: boolean;
  /** Hide the toolbar entirely (tiny tables inside a profile). */
  noToolbar?: boolean;
  /** false: the page has its own sort menu for phones. */
  phoneSort?: boolean;
  /** No saved views (tiny tables). */
  noViews?: boolean;
  /** No Columns menu (lists embedded in a record, owner Oct 2026); Export stays. */
  noColumns?: boolean;
  footer?: ReactNode;
  totalRow?: TotalRow;
}

/* ------------------------------------------------------------------ */
/* helpers                                                             */
/* ------------------------------------------------------------------ */

const MIN_WIDTH: Record<ColumnType, number> = { text: 160, date: 120, datetime: 150, money: 130, number: 96, ref: 130, status: 130, channel: 130, person: 160, phone: 150 };
const RIGHT: ColumnType[] = ['money', 'number'];
const HEADER_CHAR_PX = 8.5;
const HEADER_PADDING_PX = 14;
const HEADER_EDGE_PADDING_PX = 15;
const HEADER_SORT_ICON_PX = 20;
const HEADER_FILTER_BUTTON_PX = 26;
const longestHeaderLineChars = (label: string): number => {
  const words = label.split(/\s+/);
  const splits = words.map((_, wordIndex) => Math.max(words.slice(0, wordIndex).join(' ').length, words.slice(wordIndex).join(' ').length));
  return words.length > 1 ? Math.min(...splits) : label.length;
};

const typeOf = <R,>(c: Column<R>): ColumnType => c.type ?? (c.entity ? 'status' : 'text');
const rawOf = <R,>(c: Column<R>, r: R): Raw => (c.value ? c.value(r) : (r as Record<string, Raw>)[c.key]);
/** A status cell's words and colour: the column's own status(), or its entity's entry for the stored value. */
const statusFor = <R,>(c: Column<R>, r: R) => c.status?.(r) ?? (c.entity ? statusOf(c.entity, String(rawOf(c, r) ?? '')) : null);

/** Text a filter matches and a CSV writes for a column that is not a number or a date. */
function textOf<R>(c: Column<R>, r: R): string {
  if (c.text) return c.text(r) ?? '';
  const t = typeOf(c);
  if (t === 'status') return statusFor(c, r)?.label ?? String(rawOf(c, r) ?? '');
  if (t === 'channel') { const v = rawOf(c, r); return v ? channelLabel(String(v)) : ''; }
  if (t === 'phone') { const v = rawOf(c, r); return v ? fmtPhone(String(v)) : ''; }
  const v = rawOf(c, r);
  return v === null || v === undefined ? '' : String(v);
}

/** What sorts: numbers as numbers, ISO dates as strings (they sort right), labels case-blind. */
function sortValue<R>(c: Column<R>, r: R): string | number | null {
  const t = typeOf(c);
  if (t === 'status' || t === 'channel' || c.text) { const s = textOf(c, r); return s ? s.toLowerCase() : null; }
  const v = rawOf(c, r);
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'number') return v;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (t === 'money' || t === 'number') { const n = Number(v); return Number.isFinite(n) ? n : null; }
  return String(v).toLowerCase();
}

const collator = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });
function compare(a: string | number | null, b: string | number | null) {
  if (a === null && b === null) return 0;
  if (a === null) return 1; // empty values last either way
  if (b === null) return -1;
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  return collator.compare(String(a), String(b));
}

function defaultFilter<R>(c: Column<R>): FilterSpec | null {
  if (c.filter === false) return null;
  if (c.filter) return c.filter;
  const t = typeOf(c);
  if (t === 'date' || t === 'datetime') return { kind: 'date' };
  if (t === 'money' || t === 'number') return { kind: 'number' };
  if (t === 'status' || t === 'channel') return { kind: 'select' };
  return { kind: 'text' };
}

function exportKind(t: ColumnType): ExportKind {
  if (t === 'money') return 'money';
  if (t === 'number') return 'number';
  if (t === 'date') return 'date';
  if (t === 'datetime') return 'datetime';
  return 'text';
}

function exportCell<R>(c: Column<R>, r: R): ExportCell {
  if (c.exportValue) return c.exportValue(r);
  const t = typeOf(c);
  if (t === 'money' || t === 'number') { const v = rawOf(c, r); if (v === null || v === undefined || v === '') return null; const n = Number(v); return Number.isFinite(n) ? n : String(v); }
  if (t === 'date' || t === 'datetime') { const v = rawOf(c, r); return v ? String(v) : null; }
  return textOf(c, r) || null;
}

/** Range values are kept as "from~to" (either side may be empty). */
const splitRange = (v: string): [string, string] => { const i = v.indexOf('~'); return i < 0 ? [v, ''] : [v.slice(0, i), v.slice(i + 1)]; };

function cellFace<R>(c: Column<R>, r: R): ReactNode {
  const face = plainCellFace(c, r);
  return c.struck?.(r) ? <span className="line-through text-muted-ink">{face}</span> : face;
}

function plainCellFace<R>(c: Column<R>, r: R): ReactNode {
  if (c.render) return c.render(r);
  const t = typeOf(c);
  const v = rawOf(c, r);
  const none = <span className="text-muted-ink">—</span>;
  switch (t) {
    case 'money': return v === null || v === undefined || v === '' ? none : <span className="tabular-nums whitespace-nowrap">{rm(Number(v))}</span>;
    case 'number': return v === null || v === undefined || v === '' ? none : <span className="tabular-nums">{typeof v === 'number' ? fmtCount(v) : String(v)}</span>;
    case 'date': return v ? <span className="whitespace-nowrap">{fmtDate(String(v))}</span> : none;
    case 'datetime': return v ? <span className="whitespace-nowrap">{fmtDateTime(String(v))}</span> : none;
    case 'status': { const s = statusFor(c, r); return s ? <StatusCell label={s.label} tone={s.tone} outline={s.outline} /> : none; }
    case 'channel': return v ? <ChannelCell channel={String(v)} /> : none;
    case 'person': return <PersonCell name={v ? String(v) : null} />;
    case 'phone': return <PhoneText value={v ? String(v) : null} whatsapp={false} />;
    case 'ref': return v ? <span className="font-mono text-meta whitespace-nowrap">{String(v)}</span> : none;
    default: {
      // A column's text() is its words (a label for a stored code); the raw value only when it has none.
      const s = c.text ? textOf(c, r) : v !== null && v !== undefined && v !== '' ? String(v) : '';
      return s ? <span className="block whitespace-nowrap overflow-hidden text-ellipsis" title={s}>{s}</span> : none;
    }
  }
}

/** This browser's storage, or null where it is refused. Layouts are kept per person (lib/columnOrder.ts layoutKeys). */
function browserStorage(): Storage | null {
  try { return localStorage; } catch { return null; }
}
function writeStored(keys: LayoutKeys, cols: TableLayout['columns']) {
  try { localStorage.setItem(keys.columns, JSON.stringify(cols)); } catch { /* private window: columns reset next time */ }
}
/** When the person's account kept the column order this browser has for them (the server's time, lib/columnOrder.ts). */
function readStoredAt(keys: LayoutKeys): string | null {
  try { return localStorage.getItem(keys.at); } catch { return null; }
}
function writeStoredAt(keys: LayoutKeys, at: string) {
  try { localStorage.setItem(keys.at, at); } catch { /* private window: the account's order is taken each visit */ }
}

/** Saved order and visibility laid over the page's columns: unknown keys dropped, new columns added in place. */
function mergeColumns<R>(defs: Column<R>[], saved: TableLayout['columns'] | null): TableLayout['columns'] {
  const base = defs.map(c => ({ key: c.key, hidden: !!c.hidden && c.hideable !== false }));
  if (!saved?.length) return base;
  const known = new Map(base.map(c => [c.key, c]));
  const out: TableLayout['columns'] = [];
  for (const s of saved) if (known.has(s.key)) { out.push({ key: s.key, hidden: s.hidden && defs.find(d => d.key === s.key)?.hideable !== false }); known.delete(s.key); }
  // Columns added since the layout was saved go after their left neighbour.
  for (const c of base) {
    if (!known.has(c.key)) continue;
    const i = defs.findIndex(d => d.key === c.key);
    const prev = i > 0 ? out.findIndex(o => o.key === defs[i - 1].key) : -1;
    out.splice(prev + 1, 0, c);
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* component                                                           */
/* ------------------------------------------------------------------ */

export function DataTable<R>(props: DataTableProps<R>) {
  const {
    id, columns, rows, rowKey, loading, error, onRetry, onRowClick, renderBelow, rowTone, urlPrefix = '', pageSize: clientSize = 50,
    server, header, toolbar, actions, above, viewParams = [], filtered, onClearFilters, empty, selectable, bulkActions, selectionKey,
    exportName, onExport, noun = ['row', 'rows'], renderCard, cardsOnly, maxHeight, bare, noToolbar, noViews, noColumns, footer, totalRow, defaultSort, phoneSort = true,
    inlineFiltersTarget,
  } = props;
  const [rootBox, setRootBox] = useState<HTMLDivElement | null>(null);
  const isTableShown = useWidthAtLeast(rootBox, 768) && !cardsOnly;
  const inlineFiltersHost = isTableShown ? inlineFiltersTarget ?? null : null;
  const toast = useToast();
  const [params, setParams] = useStepParams();
  const P = urlPrefix;
  const SORT = `${P}sort`, PAGE = `${P}page`, SIZE = `${P}size`;

  /* ---- columns: order and visibility ---- */
  // Kept per person in this browser, so a shared computer keeps each person's own (lib/columnOrder.ts layoutKeys).
  const { user } = useSession();
  const keys = useMemo(() => layoutKeys(user?.id, id), [user?.id, id]);
  const [layoutCols, setLayoutCols] = useState<TableLayout['columns']>(() => mergeColumns(columns, readLayout(browserStorage(), keys)));
  const colKeys = columns.map(c => c.key).join('|');
  useEffect(() => { setLayoutCols(cur => mergeColumns(columns, cur)); }, [colKeys]); // eslint-disable-line react-hooks/exhaustive-deps
  // Each change is kept in this browser at once and, a moment later, with the person's account (saveCols, set below
  // once the views are loaded), so the list opens the same way on any computer (chew, 13 Nov 2026: by person).
  const saveCols = useRef<((next: TableLayout['columns']) => void) | null>(null);
  const setCols = useCallback((next: TableLayout['columns']) => { setLayoutCols(next); writeStored(keys, next); saveCols.current?.(next); }, [keys]);
  const byKey = useMemo(() => new Map(columns.map(c => [c.key, c])), [columns]);
  const visible = useMemo(() => layoutCols.filter(l => !l.hidden && byKey.has(l.key)).map(l => byKey.get(l.key)!), [layoutCols, byKey]);
  // A column header dragged onto another moves its column before or after that one (chew, 13 Nov 2026), on lists with
  // the Columns menu, which lets people put a column back and keeps keyboard users' up and down buttons. The order goes
  // with desk accounts on every such list (lib/columnOrder.ts columnControls).
  const ctl = columnControls({ noToolbar, noColumns, desk: !!user && user.role !== 'owner' && !isFieldRole(user.role), visible: visible.length });
  const canDrag = ctl.drag;
  const dragKey = useRef<string | null>(null);
  const [dragging, setDragging] = useState<string | null>(null);
  const [dropAt, setDropAt] = useState<{ key: string; side: 'before' | 'after' } | null>(null);
  const endDrag = () => { dragKey.current = null; setDragging(null); setDropAt(null); };

  /* ---- filters in the URL ---- */
  const filterOf = useCallback((c: Column<R>): FilterSpec | null => {
    const f = defaultFilter(c);
    if (!f) return null;
    if (server && !f.param && !f.params) return null; // the server cannot filter what it was not told about
    return f;
  }, [server]);
  const filterKeys = useCallback((c: Column<R>): string[] => {
    const f = filterOf(c);
    if (!f) return [];
    if (server) return f.params ? [...f.params] : f.param ? [f.param] : [];
    return [f.param ?? `${P}f.${c.key}`];
  }, [filterOf, server, P]);
  /** The current value of a column filter: text / comma list / "from~to". */
  const filterValue = useCallback((c: Column<R>): string => {
    const f = filterOf(c);
    if (!f) return '';
    const keys = filterKeys(c);
    if ((f.kind === 'date' || f.kind === 'number') && keys.length === 2) {
      const a = params.get(keys[0]) ?? '', b = params.get(keys[1]) ?? '';
      return a || b ? `${a}~${b}` : '';
    }
    return params.get(keys[0]) ?? '';
  }, [filterOf, filterKeys, params]);
  const setFilter = useCallback((c: Column<R>, value: string) => {
    const f = filterOf(c);
    if (!f) return;
    const keys = filterKeys(c);
    setParams(prev => {
      const next = new URLSearchParams(prev);
      if ((f.kind === 'date' || f.kind === 'number') && keys.length === 2) {
        const [a, b] = splitRange(value);
        if (a) next.set(keys[0], a); else next.delete(keys[0]);
        if (b) next.set(keys[1], b); else next.delete(keys[1]);
      } else if (value) next.set(keys[0], value); else next.delete(keys[0]);
      next.delete(PAGE);
      return next;
    }, f.kind === 'text' || f.kind === 'number' ? { replace: true } : undefined);
  }, [filterOf, filterKeys, setParams, PAGE]);
  const allFilterKeys = useMemo(() => columns.flatMap(c => filterKeys(c)), [columns, filterKeys]);
  const activeFilters = columns.filter(c => filterValue(c));
  const clearColumnFilters = useCallback(() => setParams(next => {
    for (const k of allFilterKeys) next.delete(k);
    next.delete(PAGE);
    return next;
  }), [allFilterKeys, setParams, PAGE]);

  /* ---- sort ---- */
  const [sortCol, sortDir] = (params.get(SORT) ?? (server ? '' : defaultSort ?? '')).split(':') as [string | undefined, string | undefined];
  const sortKeyOf = (c: Column<R>) => (server ? (c.sortKey ?? (c.sortable ? c.key : null)) : c.sortable === false ? null : c.key);
  const toggleSort = (c: Column<R>) => {
    const k = sortKeyOf(c);
    if (!k) return;
    setParams(prev => {
      const next = new URLSearchParams(prev);
      const [cur, dir] = (next.get(SORT) ?? (server ? '' : defaultSort ?? '')).split(':');
      if (cur === k) { if (dir === 'asc') next.set(SORT, `${k}:desc`); else next.delete(SORT); }
      else next.set(SORT, `${k}:asc`);
      next.delete(PAGE);
      return next;
    });
  };

  /* ---- client rows: filter, sort, page ---- */
  const all = rows ?? [];
  const processed = useMemo(() => {
    if (server) return all;
    let out = all;
    for (const c of columns) {
      const v = filterValue(c);
      if (!v) continue;
      const f = filterOf(c)!;
      if (f.kind === 'text') { const n = v.toLowerCase(); out = out.filter(r => textOf(c, r).toLowerCase().includes(n)); }
      else if (f.kind === 'select') { const set = new Set(v.split(',')); out = out.filter(r => c.filterMatch ? c.filterMatch(r, set) : set.has(String(typeOf(c) === 'status' && !c.value ? textOf(c, r) : rawOf(c, r) ?? ''))); }
      else if (f.kind === 'date') {
        const [a, b] = splitRange(v);
        out = out.filter(r => { const d = dayInMalaysia(String(rawOf(c, r) ?? '')); return !!d && (!a || d >= a) && (!b || d <= b); });
      } else if (f.kind === 'number') {
        const [a, b] = splitRange(v);
        const scale = typeOf(c) === 'money' ? 100 : 1;
        const lo = a === '' ? null : Number(a) * scale, hi = b === '' ? null : Number(b) * scale;
        out = out.filter(r => { const n = Number(rawOf(c, r)); return Number.isFinite(n) && (lo === null || n >= lo) && (hi === null || n <= hi); });
      }
    }
    const sc = sortCol ? columns.find(c => c.key === sortCol) : null;
    if (sc) {
      const dir = sortDir === 'desc' ? -1 : 1;
      out = out.map(r => ({ r, k: sortValue(sc, r) })).sort((x, y) => {
        if (x.k === null || y.k === null) return compare(x.k, y.k);
        return dir * compare(x.k, y.k);
      }).map(x => x.r);
    }
    return out;
  }, [server, all, columns, filterValue, filterOf, sortCol, sortDir]);

  const defaultSize = server?.defaultPageSize ?? (server ? 50 : clientSize);
  const sizeParam = Number(params.get(SIZE));
  const size = server ? server.pageSize : clientSize === 0 ? 0 : sizeParam > 0 ? sizeParam : clientSize;
  const total = server ? server.total : processed.length;
  const lastPage = size ? Math.max(1, Math.ceil(total / size)) : 1;
  const page = server ? server.page : Math.min(lastPage, Math.max(1, Number(params.get(PAGE)) || 1));
  const shown = server || !size ? processed : processed.slice((page - 1) * size, page * size);
  const goPage = (n: number) => setParams(prev => { const next = new URLSearchParams(prev); if (n <= 1) next.delete(PAGE); else next.set(PAGE, String(n)); return next; });
  const setSize = (n: number) => setParams(prev => { const next = new URLSearchParams(prev); if (n === defaultSize) next.delete(SIZE); else next.set(SIZE, String(n)); next.delete(PAGE); return next; });

  /* ---- selection ---- */
  const canPick = useCallback((r: R) => (typeof selectable === 'function' ? selectable(r) : !!selectable), [selectable]);
  const [picked, setPicked] = useState<Map<string, R>>(new Map());
  const resetKey = `${allFilterKeys.map(k => params.get(k) ?? '').join('|')}#${params.get(SORT) ?? ''}#${selectionKey ?? ''}#${viewParams.map(k => params.get(k) ?? '').join('|')}`;
  useEffect(() => { setPicked(new Map()); }, [resetKey]);
  const clearPicked = useCallback(() => setPicked(new Map()), []);
  const pickable = shown.filter(canPick);
  const allOnPage = pickable.length > 0 && pickable.every(r => picked.has(rowKey(r)));
  const someOnPage = pickable.some(r => picked.has(rowKey(r)));
  const togglePage = () => setPicked(cur => {
    const next = new Map(cur);
    if (allOnPage) pickable.forEach(r => next.delete(rowKey(r))); else pickable.forEach(r => next.set(rowKey(r), r));
    return next;
  });
  const toggleOne = (r: R) => setPicked(cur => { const next = new Map(cur); const k = rowKey(r); if (next.has(k)) next.delete(k); else next.set(k, r); return next; });
  // Keep ticked rows current when the list reloads (e.g. after a bulk change).
  useEffect(() => {
    if (!rows || !picked.size) return;
    setPicked(cur => { let changed = false; const next = new Map(cur); for (const r of rows) { const k = rowKey(r); if (next.has(k) && next.get(k) !== r) { next.set(k, r); changed = true; } } return changed ? next : cur; });
  }, [rows]); // eslint-disable-line react-hooks/exhaustive-deps
  const pickedRows = [...picked.values()];

  /* ---- export ---- */
  const [exporting, setExporting] = useState<string | null>(null);
  const exportCols = visible.filter(c => !c.noExport);
  async function doExport(format: 'csv' | 'xlsx', only?: R[]) {
    if (onExport) {
      setExporting('Preparing');
      try { await onExport.run(only); } catch (e) { toast({ tone: 'critical', title: 'Export failed.', body: errorMessage(e, 'Try again in a moment.') }); }
      setExporting(null);
      return;
    }
    const stem = exportName ?? id.replace(/\./g, '-');
    try {
      let list: R[];
      let capped = false;
      if (only) list = only;
      else if (server?.fetchAll) {
        setExporting('Preparing');
        list = await server.fetchAll((got, of) => setExporting(`${fmtCount(got)} of ${fmtCount(of)}`));
        capped = list.length < server.total;
      } else list = processed;
      const cols: ExportColumn[] = exportCols.map(c => ({ label: c.label || c.key, kind: c.exportKind ?? exportKind(typeOf(c)) }));
      const data = list.map(r => exportCols.map(c => exportCell(c, r)));
      downloadTable(format, stem, exportName ?? stem, cols, data);
      toast({
        tone: capped ? 'warning' : 'success',
        title: `${format === 'csv' ? 'CSV' : 'Excel file'} ready: ${plural(list.length, noun[0], noun[1])}.`,
        body: capped ? `Only the first ${fmtCount(list.length)} of ${fmtCount(server!.total)} fit in one file. Narrow the filters to get the rest.`
          : `${plural(cols.length, 'column')}, as shown on screen${only ? ', ticked rows only' : ''}.`,
      });
    } catch (e) {
      toast({ tone: 'critical', title: 'Export failed.', body: errorMessage(e, 'Try again in a moment.') });
    }
    setExporting(null);
  }

  /* ---- saved views ---- */
  // Read for the saved views, and on lists without them for the person's own column order.
  const views = useTableViews(!noViews || ctl.account ? id : null);
  const managedKeys = useMemo(() => [...allFilterKeys, ...viewParams], [allFilterKeys, viewParams]);
  const currentLayout = (): TableLayout => {
    const filters: Record<string, string> = {};
    for (const k of managedKeys) { const v = params.get(k); if (v) filters[k] = v; }
    // A relative date the open view holds ("this month") stays relative when the view is saved again unchanged.
    for (const [k, v] of Object.entries(active?.layout.filters ?? {})) if (isRelative(v) && filters[k] === resolveRelative(v)) filters[k] = v;
    const s = Number(params.get(SIZE));
    return { columns: layoutCols, sort: params.get(SORT) || null, pageSize: !server && s > 0 ? s : server && s > 0 ? s : null, filters };
  };
  const applyLayout = useCallback((l: TableLayout, options?: { replace: boolean }) => {
    // A view that keeps no columns of its own (the ready-made company views) leaves the person's order as it is.
    if (viewKeepsColumns(l)) setCols(mergeColumns(columns, l.columns));
    setParams(prev => {
      const next = new URLSearchParams(prev);
      for (const k of [...managedKeys, SORT, PAGE, SIZE]) next.delete(k);
      for (const [k, v] of Object.entries(l.filters ?? {})) if (managedKeys.includes(k) && v) next.set(k, resolveRelative(v));
      if (l.sort) next.set(SORT, l.sort);
      if (l.pageSize && l.pageSize !== defaultSize) next.set(SIZE, String(l.pageSize));
      return next;
    }, options);
  }, [columns, managedKeys, setCols, setParams, SORT, PAGE, SIZE, defaultSize]);
  const [activeView, setActiveView] = useState<string | null>(null);
  // The default view opens by itself, once, when the address carries no filters or sort of its own.
  const autoApplied = useRef(false);
  // Changes go to the person's account a moment after the last one, one save after another, and at once when the list
  // is left (lib/columnOrder.ts columnSaver). The time the account kept it is noted, so this browser does not take it
  // back later as if it had come from another computer.
  const sendCols = useRef(views.saveColumns);
  sendCols.current = views.saveColumns;
  const saver = useMemo(() => columnSaver<TableLayout['columns']>(cols => sendCols.current(cols), at => writeStoredAt(keys, at)), [keys]);
  useEffect(() => () => saver.flush(), [saver]);
  saveCols.current = ctl.account ? saver.schedule : null;
  // The person's own column order kept with their account: taken when the account kept it later than the order this
  // browser has for them (changed on another computer). A change of this browser's still waiting to be sent wins.
  useEffect(() => {
    const d = views.data;
    if (!ctl.account || !d?.columns?.length || saver.pending()) return;
    if (!accountOrderNewer(d.columnsAt, readStoredAt(keys))) return;
    const own = mergeColumns(columns, d.columns);
    setLayoutCols(own); writeStored(keys, own); writeStoredAt(keys, d.columnsAt!);
  }, [views.data]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    // Lists without saved views read the views answer only for the person's column order.
    if (noViews || autoApplied.current || !views.data) return;
    autoApplied.current = true;
    const urlHasState = [...managedKeys, SORT].some(k => params.get(k));
    const def = views.data.mine.find(v => v.isDefault) ?? views.data.company.find(v => v.isDefault);
    if (!def || urlHasState) return;
    setActiveView(def.id);
    applyLayout(def.layout, { replace: true });
  }, [views.data]); // eslint-disable-line react-hooks/exhaustive-deps
  const active = activeView ? [...(views.data?.mine ?? []), ...(views.data?.company ?? [])].find(v => v.id === activeView) ?? null : null;

  /* ---- toolbar popovers ---- */
  const [panel, setPanel] = useState<null | 'columns' | 'views' | 'export' | 'filters' | 'bulkExport' | `col:${string}`>(null);
  const closePanel = useCallback(() => setPanel(null), []);
  const colsBtn = useRef<HTMLButtonElement>(null), viewsBtn = useRef<HTMLButtonElement>(null), exportBtn = useRef<HTMLButtonElement>(null);
  const filtersBtn = useRef<HTMLButtonElement>(null), bulkExportBtn = useRef<HTMLButtonElement>(null), moreBtn = useRef<HTMLButtonElement>(null);
  const headAnchor = useRef<HTMLElement | null>(null);
  const [chipRowClaims, setChipRowClaims] = useState(0);
  const claimChipRow = useCallback(() => {
    setChipRowClaims(claims => claims + 1);
    return () => setChipRowClaims(claims => claims - 1);
  }, []);
  const chippedFilters = activeFilters.filter(c => panel !== `col:${c.key}`);
  // A table with inline filters draws its own result row (count and chips) under the whole toolbar.
  const hasResultRow = inlineFiltersTarget !== undefined;
  const tableFilterChips: TableFilterChips = {
    chips: hasResultRow ? [] : chippedFilters.map(c => ({
      key: `_column:${c.key}`,
      label: `${c.label}: ${describeFilter(c, filterOf(c)!, filterValue(c), rows ?? [])}`,
      onRemove: () => setFilter(c, ''),
    })),
    clearAll: clearColumnFilters,
    claim: claimChipRow,
  };
  // With no height given, the table's scroll box runs to the bottom of the screen (see useFillHeight).
  const scrollBox = useFillHeight({ enabled: maxHeight === undefined, fallback: maxHeight ?? 'calc(100dvh - 300px)' });
  const [saving, setSaving] = useState<null | { name: string; scope: 'mine' | 'company'; isDefault: boolean }>(null);

  /* ---- states ---- */
  const firstLoad = rows === null;
  const refreshing = !!loading && !firstLoad;
  const anyFilter = !!filtered || activeFilters.length > 0;
  const clearEverything = () => { clearColumnFilters(); onClearFilters?.(); };
  const filterChip = (c: Column<R>): ReactElement => (
    <span key={c.key} className="inline-flex items-center gap-1 h-7 pl-[10px] pr-1 rounded-full bg-card border border-solid border-line text-meta max-w-full">
      <span className="text-muted-ink whitespace-nowrap">{c.label}</span>
      <span className="font-medium whitespace-nowrap overflow-hidden text-ellipsis">{describeFilter(c, filterOf(c)!, filterValue(c), rows ?? [])}</span>
      <button type="button" aria-label={`Remove the ${c.label} filter`} onClick={() => setFilter(c, '')}
        className="relative w-5 h-5 grid place-items-center rounded-full border-none bg-transparent cursor-pointer text-muted-ink hover:bg-muted before:content-[''] before:absolute before:-inset-3"><Icon name="X" size="sm" /></button>
    </span>
  );
  const pickCol = !!selectable;
  const columnWidthPx = (column: Column<R>, columnIndex: number): number => {
    const isFirst = columnIndex === 0 && !pickCol;
    const isLast = columnIndex === visible.length - 1;
    const headerWidthPx = longestHeaderLineChars(column.label) * HEADER_CHAR_PX + HEADER_PADDING_PX
      + (isFirst ? HEADER_EDGE_PADDING_PX : 0) + (isLast ? HEADER_EDGE_PADDING_PX : 0)
      + (sortKeyOf(column) ? HEADER_SORT_ICON_PX : 0)
      + (!inlineFiltersHost && filterOf(column) ? HEADER_FILTER_BUTTON_PX : 0);
    return Math.max(column.width ?? MIN_WIDTH[typeOf(column)], column.label ? Math.ceil(headerWidthPx) : 0);
  };
  const columnWidthsPx = visible.map(columnWidthPx);
  const minWidth = columnWidthsPx.reduce((sum, widthPx) => sum + widthPx, 0) + (pickCol ? 44 : 0);
  const filterable = columns.filter(c => filterOf(c));
  const sheetFilters = [...filterable].sort((a, b) => SHEET_ORDER[filterOf(a)!.kind] - SHEET_ORDER[filterOf(b)!.kind]);
  // Phones have no header to click, so the sortable columns are offered in a menu.
  const sortChoices = visible.flatMap(c => {
    const k = sortKeyOf(c);
    if (!k || !c.label) return [];
    const t = typeOf(c);
    const [up, down] = t === 'money' || t === 'number' ? ['low to high', 'high to low'] : t === 'date' || t === 'datetime' ? ['oldest first', 'newest first'] : ['A to Z', 'Z to A'];
    return [{ value: `${k}:asc`, label: `${c.label}, ${up}` }, { value: `${k}:desc`, label: `${c.label}, ${down}` }];
  });

  const emptyView = anyFilter
    ? <EmptyState bare kind="filtered" title={`No ${noun[1]} match these filters.`} action={{ label: 'Clear filters', onClick: clearEverything }} />
    : <EmptyState bare icon={empty?.icon ?? 'Inbox'} title={empty?.title ?? `No ${noun[1]} yet.`} body={empty?.body} action={empty?.action} />;
  const errorView = error && firstLoad
    ? <EmptyState bare icon="CloudOff" title="This list could not load." body={error} action={onRetry ? { label: 'Try again', onClick: onRetry } : undefined} />
    : null;

  const toneClass = (r: R) => {
    const t = rowTone?.(r);
    return t === 'gold' ? 'bg-gold-tint' : t === 'warning' ? 'bg-warning-bg' : t === 'critical' ? 'bg-danger-bg' : t === 'muted' ? 'text-muted-ink' : '';
  };

  const body = (
    <>
      {header}
      {!noToolbar && (
        <div data-live className="@container/tb flex items-start gap-2 flex-wrap py-[10px] px-[22px] max-md:px-4 [border-bottom:1px_solid_var(--color-line-soft)]">
          {toolbar && <div className="dt-toolbar flex items-center gap-2 flex-wrap flex-[1_1_260px] min-w-0">{toolbar}</div>}
          <div className={cx('flex items-center gap-2 flex-wrap max-md:flex-[1_1_auto] max-md:justify-end', 'ml-auto')}>
            {actions}
            {phoneSort && sortChoices.length > 0 && (
              <label className={cx(!cardsOnly && '@3xl/dt:hidden', 'relative flex items-center flex-[1_1_96px] min-w-0')}>
                <span className="absolute w-px h-px overflow-hidden [clip:rect(0_0_0_0)]">Sort</span>
                <select value={sortCol ? `${sortCol}:${sortDir === 'desc' ? 'desc' : 'asc'}` : ''} aria-label="Sort"
                  onChange={event => setParams(current => { const next = new URLSearchParams(current); if (event.target.value) next.set(SORT, event.target.value); else next.delete(SORT); next.delete(PAGE); return next; })}
                  className="h-9 max-md:h-11 w-full min-w-0 pl-3 pr-7 appearance-none rounded-control border border-solid border-line bg-card text-ink font-sans text-copy cursor-pointer">
                  <option value="">Sort</option>
                  {sortChoices.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
                </select>
                <span className="absolute right-2 pointer-events-none text-muted-ink flex"><Icon name="ArrowUpDown" size="sm" /></span>
              </label>
            )}
            {filterable.length > 0 && !inlineFiltersHost && (
              <ToolButton icon="ListFilter" label="Filters" btnRef={filtersBtn} active={panel === 'filters'} count={activeFilters.length}
                onClick={() => setPanel(p => (p === 'filters' ? null : 'filters'))} />
            )}
            {/* Phones: Sort and Filter stay; Views, Columns and Export move behind one "More" button,
                so the row is three controls instead of six (owner, Oct 2026). Same panels, nothing new per page. */}
            {/* Only Export left (no views, no columns): it stays a button at every width. */}
            <span className={noViews && noColumns ? 'contents' : 'contents max-md:hidden @max-3xl/tb:hidden'}>
              {!noViews && (
              <ToolButton icon="Bookmark" label={active ? active.name : 'Views'} btnRef={viewsBtn} active={panel === 'views'}
                onClick={() => setPanel(p => (p === 'views' ? null : 'views'))} title="Saved views" />
            )}
            {!noColumns && <ToolButton icon="Columns3" label="Columns" btnRef={colsBtn} active={panel === 'columns'} onClick={() => setPanel(p => (p === 'columns' ? null : 'columns'))} />}
            <ToolButton icon={exporting ? 'Loader' : 'Download'} label={exporting ? `Exporting ${exporting}` : 'Export'} btnRef={exportBtn} active={panel === 'export'}
              onClick={() => { if (!exporting) setPanel(p => (p === 'export' ? null : 'export')); }} />
            </span>
            {!(noViews && noColumns) && <PhoneMoreMenu btnRef={moreBtn} items={[
              ...(!noViews ? [{ icon: 'Bookmark', label: active ? `View: ${active.name}` : 'Saved views', go: () => setPanel('views') }] : []),
              ...(!noColumns ? [{ icon: 'Columns3', label: 'Columns', go: () => setPanel('columns') }] : []),
              { icon: 'Download', label: exporting ? `Exporting ${exporting}` : 'Export', go: () => { if (!exporting) setPanel('export'); } },
            ]} />}
          </div>
        </div>
      )}

      {inlineFiltersHost && createPortal(
        <div className="contents">
          {sheetFilters.map(c => (
            <InlineFilter key={c.key} col={c} spec={filterOf(c)!} value={filterValue(c)} rows={rows ?? []} onChange={v => setFilter(c, v)}
              numberBounds={server || filterOf(c)?.kind !== 'number' ? null : numberBoundsOf(c, rows ?? [])} />
          ))}
        </div>,
        inlineFiltersHost,
      )}

      {hasResultRow && (
        <div className="flex items-center gap-2 flex-wrap min-h-[44px] py-1.5 px-[22px] max-md:px-4 [border-bottom:1px_solid_var(--color-line-soft)]">
          <span className="mr-1 text-meta font-semibold text-ink-2 tabular-nums">{rows ? `${fmtCount(total)} ${total === 1 ? noun[0] : noun[1]}` : 'Loading…'}</span>
          {chippedFilters.map(filterChip)}
          {activeFilters.length > 1 && (
            <button type="button" onClick={clearEverything} className="min-h-7 px-1 text-meta font-semibold text-primary bg-transparent border-none cursor-pointer hover:underline">Clear all</button>
          )}
        </div>
      )}

      {!hasResultRow && chippedFilters.length > 0 && chipRowClaims === 0 && (
        <div className="flex items-center gap-2 flex-wrap py-2 px-[22px] max-md:px-4 [border-bottom:1px_solid_var(--color-line-soft)] bg-page">
          {chippedFilters.map(filterChip)}
          <button type="button" onClick={clearColumnFilters} className="text-meta text-muted-ink bg-transparent border-none cursor-pointer underline">Clear column filters</button>
        </div>
      )}

      {above}

      {picked.size > 0 && (
        <div role="region" aria-label="Ticked rows" className="flex items-center gap-2 flex-wrap py-2 px-[22px] max-md:px-4 bg-gold-tint [border-bottom:1px_solid_var(--color-line-soft)]">
          <span className="text-copy font-semibold">{plural(picked.size, noun[0], noun[1])} ticked</span>
          {!server && pickable.length < processed.filter(canPick).length && picked.size < processed.filter(canPick).length && (
            <button type="button" className="text-meta bg-transparent border-none cursor-pointer underline text-ink"
              onClick={() => setPicked(new Map(processed.filter(canPick).map(r => [rowKey(r), r])))}>Tick all {fmtCount(processed.filter(canPick).length)} matching</button>
          )}
          <button type="button" className="text-meta bg-transparent border-none cursor-pointer underline text-muted-ink" onClick={clearPicked}>Clear</button>
          <div className="ml-auto flex items-center gap-2 flex-wrap max-md:ml-0">
            <ToolButton icon="Download" label="Export ticked" btnRef={bulkExportBtn} hideLabelOnPhone={false} active={panel === 'bulkExport'}
              onClick={() => setPanel(p => (p === 'bulkExport' ? null : 'bulkExport'))} />
            {bulkActions?.(pickedRows, clearPicked)}
          </div>
        </div>
      )}

      {error && !firstLoad && <div className="px-[22px] pt-3 max-md:px-4"><StaleBanner message={`Showing the last list we have. ${error}`} onRetry={onRetry ?? (() => {})} /></div>}

      {/* A wide box (the list's own width, not the window's): the table. Its own scroll box keeps the header in view and scrolls sideways when narrow. */}
      <div className={cx(cardsOnly ? 'hidden' : '@max-3xl/dt:hidden', 'relative')}>
        <BusyLine on={refreshing} />
        <div ref={scrollBox} data-keep-scroll={id} className="overflow-auto [scrollbar-gutter:stable]" style={{ minHeight: firstLoad || shown.length > 6 ? 240 : undefined }} aria-busy={!!loading}>
          {firstLoad && !error ? <RowsSkeleton rows={8} cols={Math.min(7, visible.length || 5)} /> : errorView ?? (
            <table className="w-full border-collapse [table-layout:fixed]" style={{ minWidth }}>
              <colgroup>
                {pickCol && <col style={{ width: 44 }} />}
                {visible.map((c, i) => <col key={c.key} style={{ width: `${(columnWidthsPx[i] / (minWidth - (pickCol ? 44 : 0))) * 100}%` }} />)}
              </colgroup>
              {/* The header line is an inset shadow on each cell, not a border: under border-collapse a sticky cell's
                  border stays behind while it sticks, and rows scrolling under it showed through (Hookka a55394608). */}
              <thead data-live>
                <tr>
                  {pickCol && (
                    <th className="sticky top-0 z-[2] bg-muted [box-shadow:inset_0_-1px_0_var(--color-line)] pl-[22px] pr-1 py-2 text-left">
                      <input type="checkbox" aria-label="Tick every row on this page" className="w-4 h-4 cursor-pointer align-middle" checked={allOnPage}
                        ref={el => { if (el) el.indeterminate = !allOnPage && someOnPage; }} onChange={togglePage} disabled={!pickable.length} />
                    </th>
                  )}
                  {visible.map((c, i) => {
                    const k = sortKeyOf(c);
                    const on = !!k && sortCol === k;
                    const right = c.align === 'right' || (!c.align && RIGHT.includes(typeOf(c)));
                    const f = inlineFiltersHost ? null : filterOf(c);
                    const fOn = !!f && !!filterValue(c);
                    return (
                      <th key={c.key} scope="col" aria-sort={on ? (sortDir === 'desc' ? 'descending' : 'ascending') : undefined}
                        draggable={canDrag || undefined}
                        onDragStart={canDrag ? e => {
                          dragKey.current = c.key; setDragging(c.key);
                          e.dataTransfer.effectAllowed = 'move';
                          // Firefox starts a drag only with some data set; a kind of its own, so a search box let go over
                          // does not take the column's name as typing (lib/columnOrder.ts COLUMN_DRAG_TYPE).
                          try { e.dataTransfer.setData(COLUMN_DRAG_TYPE, c.key); } catch { /* some browsers refuse; the drag still runs */ }
                        } : undefined}
                        onDragOver={canDrag ? e => {
                          if (!dragKey.current) return;
                          e.preventDefault();
                          e.dataTransfer.dropEffect = 'move';
                          const side = dropSide(e.clientX, e.currentTarget.getBoundingClientRect());
                          setDropAt(d => (d?.key === c.key && d.side === side ? d : { key: c.key, side }));
                        } : undefined}
                        onDragLeave={canDrag ? e => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropAt(d => (d?.key === c.key ? null : d)); } : undefined}
                        onDrop={canDrag ? e => {
                          e.preventDefault();
                          // Where the pointer is let go, not the gold line, which may not have caught up with it yet.
                          const from = dragKey.current, side = dropSide(e.clientX, e.currentTarget.getBoundingClientRect());
                          endDrag();
                          if (from) { const next = moveColumn(layoutCols, from, c.key, side); if (next !== layoutCols) setCols(next); }
                        } : undefined}
                        onDragEnd={canDrag ? endDrag : undefined}
                        className={cx('group/th sticky top-0 z-[2] bg-muted [box-shadow:inset_0_-1px_0_var(--color-line)] py-2 text-caption font-bold uppercase tracking-[0.09em] text-muted-ink',
                          i === 0 && !pickCol ? 'pl-[22px] pr-[7px]' : 'px-[7px]', i === visible.length - 1 && 'pr-[22px]', right ? 'text-right' : c.align === 'center' ? 'text-center' : 'text-left',
                          canDrag && 'cursor-grab active:cursor-grabbing', dragging === c.key && 'opacity-50',
                          // Where the dragged column will land: a gold line on this header's left or right edge.
                          dropAt?.key === c.key && dragging !== c.key && (dropAt.side === 'before'
                            ? '[box-shadow:inset_2px_0_0_var(--color-gold),inset_0_-1px_0_var(--color-line)]'
                            : '[box-shadow:inset_-2px_0_0_var(--color-gold),inset_0_-1px_0_var(--color-line)]'))}>
                        <span className={cx('relative w-fit flex items-center gap-[2px] max-w-full', right && 'ml-auto flex-row-reverse',
                          f && !fOn && '[@media(hover:hover)]:max-w-[calc(100%-26px)]',
                          fOn && (right ? '[@media(hover:hover)]:pl-[26px]' : '[@media(hover:hover)]:pr-[26px]'))}>
                          {k ? (
                            <button type="button" onClick={() => toggleSort(c)} title={c.title ?? `Sort by ${c.label}`}
                              className={cx('inline-flex items-center gap-1 min-w-0 font-sans text-caption font-bold uppercase tracking-[0.09em] bg-transparent border-none cursor-pointer p-0', on ? 'text-ink' : 'text-muted-ink')}>
                              <span className={cx('line-clamp-2 leading-[1.25] [overflow-wrap:normal]', right ? 'text-right' : 'text-left')}>{c.label}</span>
                              <Icon name={on ? (sortDir === 'desc' ? 'ArrowDown' : 'ArrowUp') : 'ChevronsUpDown'} size="sm" color={on ? 'var(--color-ink)' : 'var(--color-line-strong)'} />
                            </button>
                          ) : <span className="line-clamp-2 leading-[1.25] [overflow-wrap:normal]" title={c.title}>{c.label}</span>}
                          {f && (
                            <button type="button" aria-label={`Filter ${c.label}`} title={`Filter ${c.label}`}
                              onClick={e => { headAnchor.current = e.currentTarget; setPanel(p => (p === `col:${c.key}` ? null : `col:${c.key}`)); }}
                              className={cx('w-6 h-6 grid place-items-center shrink-0 rounded-[6px] border-none cursor-pointer', fOn ? 'bg-black text-white' : 'bg-transparent text-[var(--color-line-strong)] hover:text-ink hover:bg-card',
                                // With a mouse the filter button floats beside the label, so the label gets its width back and
                                // "Occupancy" no longer breaks mid-word; idle it shows on hover, set it stays visible. Touch screens keep it in place.
                                '[@media(hover:hover)]:absolute [@media(hover:hover)]:top-1/2 [@media(hover:hover)]:-translate-y-1/2',
                                !fOn && '[@media(hover:hover)]:bg-muted [@media(hover:hover)]:opacity-0 group-hover/th:opacity-100 focus-visible:opacity-100',
                                right
                                  ? (fOn ? '[@media(hover:hover)]:left-0' : '[@media(hover:hover)]:right-full [@media(hover:hover)]:mr-0.5')
                                  : (fOn ? '[@media(hover:hover)]:right-0' : '[@media(hover:hover)]:left-full [@media(hover:hover)]:ml-0.5'))}>
                              <Icon name="ListFilter" size="sm" />
                            </button>
                          )}
                        </span>
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody className={cx('transition-opacity duration-150', refreshing && 'opacity-55')}>
                {shown.map(r => {
                  const k = rowKey(r);
                  const on = picked.has(k);
                  const below = isTableShown ? renderBelow?.(r) : null;
                  return (
                    <Fragment key={k}>
                    <tr onClick={onRowClick ? () => onRowClick(r) : undefined}
                      tabIndex={onRowClick ? 0 : undefined} onKeyDown={onRowClick ? e => { if (e.key === 'Enter' && e.target === e.currentTarget) onRowClick(r); } : undefined}
                      className={cx('[border-bottom:1px_solid_var(--color-line-soft)]', onRowClick && 'cursor-pointer hover:bg-gold-tint focus-visible:bg-gold-tint outline-none', on ? 'bg-primary-soft' : toneClass(r))}>
                      {pickCol && (
                        <td className="pl-[22px] pr-1 py-1.5 align-middle" onClick={e => e.stopPropagation()}>
                          {canPick(r) && <input type="checkbox" aria-label="Tick this row" className="w-4 h-4 cursor-pointer align-middle" checked={on} onChange={() => toggleOne(r)} />}
                        </td>
                      )}
                      {visible.map((c, i) => {
                        const right = c.align === 'right' || (!c.align && RIGHT.includes(typeOf(c)));
                        return (
                          <td key={c.key} className={cx('py-1.5 h-[var(--table-row-height)] align-middle text-copy text-ink-2 min-w-0 overflow-hidden', i === 0 && !pickCol ? 'pl-[22px] pr-[7px]' : 'px-[7px]',
                            i === visible.length - 1 && 'pr-[22px]', right ? 'text-right tabular-nums' : c.align === 'center' ? 'text-center' : 'text-left')}>
                            <div className={cx('flex flex-col gap-px min-w-0', right && 'items-end', c.align === 'center' && 'items-center')}>
                              {cellFace(c, r)}
                              {c.sub && <span className="text-meta text-muted-ink whitespace-nowrap overflow-hidden text-ellipsis max-w-full">{c.sub(r)}</span>}
                              {c.alert && <AlertLine text={c.alert(r)} />}
                            </div>
                          </td>
                        );
                      })}
                    </tr>
                    {below && <tr className={cx('[border-bottom:1px_solid_var(--color-line-soft)]', toneClass(r))}><td colSpan={visible.length + (pickCol ? 1 : 0)} className="px-[22px] pt-1 pb-4">{below}</td></tr>}
                    </Fragment>
                  );
                })}
              </tbody>
              {totalRow && shown.length > 0 && (
                <tfoot>
                  <tr className="[&>td]:sticky [&>td]:bottom-0 [&>td]:z-[1] [&>td]:bg-muted [&>td]:[box-shadow:inset_0_1px_0_var(--color-line)]">
                    {pickCol && <td />}
                    {visible.map((c, i) => {
                      const right = c.align === 'right' || (!c.align && RIGHT.includes(typeOf(c)));
                      return (
                        <td key={c.key} className={cx('py-1.5 h-[var(--table-row-height)] align-middle text-copy font-semibold text-ink whitespace-nowrap',
                          i === 0 && !pickCol ? 'pl-[22px] pr-[7px]' : 'px-[7px]', i === visible.length - 1 && 'pr-[22px]', right ? 'text-right tabular-nums' : 'text-left')}>
                          {i === 0 ? totalRow.label : totalRow.cells[c.key]}
                        </td>
                      );
                    })}
                  </tr>
                </tfoot>
              )}
            </table>
          )}
        </div>
        {/* Under the scroll box, not in it, so a wide table that scrolls sideways cannot push the message out of view. */}
        {!firstLoad && !errorView && shown.length === 0 && <div className={cx('transition-opacity duration-150', refreshing && 'opacity-55')}>{emptyView}</div>}
      </div>

      {/* A narrow box (a phone, or a squeezed pane on a desk): one card per row. */}
      <div className={cx(!cardsOnly && '@3xl/dt:hidden', 'relative')} aria-busy={!!loading}>
        <BusyLine on={refreshing} />
        {firstLoad && !error ? <CardRowsSkeleton rows={6} /> : errorView ?? (shown.length === 0 ? emptyView : (
          <ul className={cx('list-none m-0 p-0 transition-opacity duration-150', refreshing && 'opacity-55')}>
            {pickCol && pickable.length > 0 && (
              <li className="flex items-center gap-3 px-4 py-2 [border-bottom:1px_solid_var(--color-line-soft)] bg-page">
                <input type="checkbox" aria-label="Tick every row on this page" className="w-5 h-5" checked={allOnPage} onChange={togglePage}
                  ref={el => { if (el) el.indeterminate = !allOnPage && someOnPage; }} />
                <span className="text-meta text-muted-ink">Tick this page</span>
              </li>
            )}
            {shown.map(r => {
              const k = rowKey(r);
              const on = picked.has(k);
              const below = isTableShown ? null : renderBelow?.(r);
              return (
                <li key={k} className={cx('flex flex-wrap items-start [border-bottom:1px_solid_var(--color-line-soft)]', on ? 'bg-gold-tint' : toneClass(r))}>
                  {pickCol && (
                    <label className="pl-4 pt-[15px] flex-none">
                      {canPick(r) ? <input type="checkbox" aria-label="Tick this row" className="w-5 h-5" checked={on} onChange={() => toggleOne(r)} /> : <span className="block w-5" />}
                    </label>
                  )}
                  <div role={onRowClick ? 'button' : undefined} tabIndex={onRowClick ? 0 : undefined}
                    onClick={onRowClick ? () => onRowClick(r) : undefined} onKeyDown={onRowClick ? e => { if (e.key === 'Enter') onRowClick(r); } : undefined}
                    className={cx('flex-1 min-w-0 py-3 px-4 text-left', onRowClick && 'cursor-pointer')}>
                    {renderCard ? renderCard(r) : <DefaultCard columns={visible} r={r} />}
                  </div>
                  {below && <div className="basis-full min-w-0 px-3 pb-3">{below}</div>}
                </li>
              );
            })}
          </ul>
        ))}
        {totalRow && !firstLoad && !errorView && shown.length > 0 && (
          <div className="flex items-center justify-between gap-3 px-4 py-3 bg-muted text-copy font-semibold text-ink">
            <span className="min-w-0">{totalRow.label}</span>
            <span className="tabular-nums whitespace-nowrap">{Object.values(totalRow.cells)}</span>
          </div>
        )}
      </div>

      {size > 0 && total > 0 && (server || total > size) && (
        <PageControls page={page} pageSize={size} total={total} onPage={goPage} onSize={setSize}
          sizes={server?.sizes ?? [25, 50, 100, 200]} noun={total === 1 ? noun[0] : noun[1]} className="[border-top:1px_solid_var(--color-line)] max-md:px-4" />
      )}
      {footer}

      {/* Panels */}
      {panel === 'filters' && !inlineFiltersHost && createPortal(
        <DialogFrame label="Filters" onClose={closePanel} dirty={false} initialFocus="panel"
          className="fixed inset-0 z-[60] flex flex-col justify-end md:items-center md:justify-center md:p-6 bg-[var(--color-surface-scrim)] [animation:fade-in_var(--motion-standard)_var(--ease-out)_both]"
          panelClassName="relative w-full md:max-w-[600px] max-h-[92dvh] md:max-h-[calc(100dvh-48px)] flex flex-col bg-card rounded-t-[20px] md:rounded-card overflow-hidden [box-shadow:var(--shadow-overlay)]">
          <div className="flex-none flex flex-col px-5 pt-2.5 md:pt-4 pb-3 [border-bottom:1px_solid_var(--color-line)]">
            <span aria-hidden className="md:hidden w-[38px] h-1 rounded-full bg-line self-center mb-2.5" />
            <div className="flex items-center gap-3">
              <h2 className="m-0 flex-1 text-title leading-[1.3] font-semibold">Filters</h2>
              <CloseButton onClick={closePanel} className="max-md:w-11 max-md:h-11" />
            </div>
          </div>
          <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-5 py-4 flex flex-col gap-6">
            {sheetFilters.map(c => (
              <section key={c.key} aria-label={c.label} className="flex flex-col gap-3">
                <h3 className="m-0 pb-2 text-copy font-semibold [border-bottom:1px_solid_var(--color-line-soft)]">{c.label}</h3>
                <FilterEditor col={c} spec={filterOf(c)!} value={filterValue(c)} rows={rows ?? []} onChange={v => setFilter(c, v)} variant="sheet"
                  numberBounds={server || filterOf(c)?.kind !== 'number' ? null : numberBoundsOf(c, rows ?? [])} />
              </section>
            ))}
          </div>
          <div className="flex-none flex items-center justify-between gap-3 px-5 pt-3 pb-[calc(12px+env(safe-area-inset-bottom))] [border-top:1px_solid_var(--color-line)] bg-page">
            <Button variant="tertiary" className="max-md:!h-11" disabled={!anyFilter} disabledReason="No filter is on." onClick={clearEverything}>Clear all</Button>
            <Button variant="primary" className="max-md:!h-11 max-md:flex-1" onClick={closePanel}>
              {`Show ${fmtCount(total)} ${total === 1 ? noun[0] : noun[1]}`}
            </Button>
          </div>
        </DialogFrame>,
        document.body,
      )}

      {panel?.startsWith('col:') && (() => {
        const c = byKey.get(panel.slice(4));
        if (!c || !filterOf(c)) return null;
        return (
          <Floating anchor={headAnchor} open onClose={closePanel} width={290} label={`Filter ${c.label}`} live takeFocus>
            <div className="p-2.5 flex flex-col gap-2">
              <span className="text-meta font-semibold">{c.label}</span>
              <FilterEditor col={c} spec={filterOf(c)!} value={filterValue(c)} rows={rows ?? []} onChange={v => setFilter(c, v)} onDone={closePanel} autoFocus />
            </div>
          </Floating>
        );
      })()}

      <Floating anchor={colsBtn} fallback={moreBtn} open={panel === 'columns'} onClose={closePanel} width={300} align="right" label="Columns" live takeFocus>
        <ColumnsPanel defs={byKey} layout={layoutCols} onChange={setCols} onReset={() => setCols(mergeColumns(columns, null))} />
      </Floating>

      <Floating anchor={exportBtn} fallback={moreBtn} open={panel === 'export'} onClose={closePanel} width={300} align="right" label="Export" takeFocus>
        <div className="py-1">
          <PanelHeading>{server ? `All ${fmtCount(total)} matching ${noun[1]}` : `${fmtCount(processed.length)} ${processed.length === 1 ? noun[0] : noun[1]}`}{onExport ? '' : ` · ${plural(exportCols.length, 'column')}`}</PanelHeading>
          <PanelItem icon="FileSpreadsheet" label="Excel (.xlsx)" hint={onExport?.hint ?? 'Money as numbers in RM, dates as dates.'} onClick={() => { closePanel(); void doExport('xlsx'); }}
            disabledReason={total === 0 ? 'Nothing to export under these filters.' : undefined} />
          {!onExport && <PanelItem icon="FileText" label="CSV" hint="Opens in any spreadsheet. Money columns are in RM." onClick={() => { closePanel(); void doExport('csv'); }}
            disabledReason={total === 0 ? 'Nothing to export under these filters.' : undefined} />}
        </div>
      </Floating>

      <Floating anchor={bulkExportBtn} open={panel === 'bulkExport'} onClose={closePanel} width={260} align="right" label="Export ticked rows" takeFocus>
        <div className="py-1">
          <PanelItem icon="FileSpreadsheet" label="Excel (.xlsx)" onClick={() => { closePanel(); void doExport('xlsx', pickedRows); }} />
          {!onExport && <PanelItem icon="FileText" label="CSV" onClick={() => { closePanel(); void doExport('csv', pickedRows); }} />}
        </div>
      </Floating>

      {!noViews && (
        <Floating anchor={viewsBtn} fallback={moreBtn} open={panel === 'views'} onClose={closePanel} width={320} align="right" label="Saved views" live takeFocus>
          <ViewsPanel views={views} activeId={activeView} onApply={v => { setActiveView(v.id); applyLayout(v.layout); closePanel(); }}
            onSaveNew={() => { closePanel(); setSaving({ name: '', scope: 'mine', isDefault: false }); }}
            onUpdate={async v => {
              closePanel();
              const ok = await views.update(v.id, { layout: currentLayout() });
              if (ok) toast({ tone: 'success', title: `"${v.name}" updated.` });
            }}
            onReset={() => { setActiveView(null); applyLayout({ columns: mergeColumns(columns, null), sort: null, pageSize: null, filters: {} }); closePanel(); }} />
        </Floating>
      )}

      {saving && (
        <SaveViewDialog initial={saving} canShare={!!views.data?.canShare} onClose={() => setSaving(null)}
          onSave={async (name, scope, isDefault) => {
            const v = await views.create({ name, scope, isDefault, layout: currentLayout() });
            if (v) { setActiveView(v.id); setSaving(null); toast({ tone: 'success', title: `View "${v.name}" saved.`, body: scope === 'company' ? 'Everyone can now pick it under Views.' : 'Find it under Views on this table.' }); }
          }} />
      )}
    </>
  );

  const withChips = <TableFilterChipsContext.Provider value={tableFilterChips}>{body}</TableFilterChipsContext.Provider>;
  if (bare) return <div ref={setRootBox} className="@container/dt relative">{withChips}</div>;
  return <div ref={setRootBox} className="@container/dt relative bg-card border border-solid border-line rounded-card [overflow:clip] shrink-0">{withChips}</div>;
}

function AlertLine({ text }: { text: string | null }) {
  return text ? <span className={cx('max-w-full text-meta whitespace-pre-wrap [overflow-wrap:anywhere]', TONE.critical.text)}>{text}</span> : null;
}

const BARE_TYPES: ReadonlySet<ColumnType> = new Set(['date', 'datetime', 'money', 'number']);

/** A phone card from the columns: at most four facts (who or what, the amount, the state, the date that matters; other
 *  columns fill a missing one), and the rest of the row's columns behind "Show all details". Nothing the table shows is
 *  left out, and an empty value is not written. */
function DefaultCard<R>({ columns, r }: { columns: Column<R>[]; r: R }) {
  const [allOn, setAllOn] = useState(false);
  const { title, right, badge, meta, rest } = phoneCardFacts(columns.map((c, i) => ({
    column: c,
    type: typeOf(c),
    role: c.phone ?? (i === 0 ? 'title' : typeOf(c) === 'status' ? 'badge' : 'meta'),
    explicit: c.phone !== undefined,
    exported: !c.noExport,
    filled: typeOf(c) === 'status' ? !!statusFor(c, r) : hasValue(rawOf(c, r)) || (!c.value && !!c.render),
  })));
  const action = columns.find(c => c.phone === 'action');
  const act = action?.render ? action.render(r) : null;
  const face = (c: Column<R>) => (typeOf(c) === 'person' ? textOf(c, r) : cellFace(c, r));
  // A tap on the toggle or inside the details is not a tap on the row.
  const stop = (e: { stopPropagation: () => void }) => e.stopPropagation();
  return (
    <span className="flex flex-col gap-[3px] min-w-0">
      <span className="flex items-start justify-between gap-2">
        <span className="text-copy font-semibold min-w-0 overflow-hidden">{title ? cellFace(title, r) : null}</span>
        {right && <span className="text-copy font-medium tabular-nums whitespace-nowrap">{cellFace(right, r)}</span>}
      </span>
      {meta.length > 0 && (
        <span className="text-meta text-muted-ink flex flex-wrap gap-x-2 gap-y-px min-w-0">
          {meta.map((c, i) => (
            <span key={c.key} className="inline-flex items-center gap-1 min-w-0 max-w-full">
              {i > 0 && <span aria-hidden>·</span>}
              {/* A bare date or figure does not say what it is, so those carry their column's name. */}
              <span className={BARE_TYPES.has(typeOf(c)) ? 'flex-none' : 'sr-only'}>{c.label}: </span>
              <span className="min-w-0 overflow-hidden [&_*]:!text-meta">{face(c)}</span>
            </span>
          ))}
        </span>
      )}
      {badge && <span className="pt-[2px]">{cellFace(badge, r)}</span>}
      {columns.map(column => column.alert && <AlertLine key={column.key} text={column.alert(r)} />)}
      {act != null && act !== false && <span className="pt-2 flex">{act}</span>}
      {rest.length > 0 && (
        <span className="flex flex-col items-start" onKeyDown={stop}>
          <button type="button" aria-expanded={allOn} onClick={e => { stop(e); setAllOn(v => !v); }}
            className="min-h-11 -mb-2 px-0 bg-transparent border-none cursor-pointer font-sans text-meta font-semibold text-primary">
            {allOn ? 'Hide details' : 'Show all details'}
          </button>
          {allOn && (
            <span className="self-stretch flex flex-col gap-1 pt-2" onClick={stop}>
              {rest.map(c => (
                <span key={c.key} className="flex justify-between gap-3 text-meta">
                  <span className="text-muted-ink flex-none max-w-[45%]">{c.label}</span>
                  <span className="min-w-0 text-right [overflow-wrap:anywhere] [&_*]:!text-meta">{face(c)}</span>
                </span>
              ))}
            </span>
          )}
        </span>
      )}
    </span>
  );
}

/* ------------------------------------------------------------------ */
/* filters                                                             */
/* ------------------------------------------------------------------ */

function optionsFor<R>(c: Column<R>, spec: FilterSpec, rows: R[]): FilterOption[] {
  if (spec.options) return spec.options;
  const seen = new Map<string, string>();
  for (const r of rows) {
    const t = typeOf(c);
    const v = t === 'status' && !c.value ? textOf(c, r) : String(rawOf(c, r) ?? '');
    if (!v || seen.has(v)) continue;
    seen.set(v, t === 'status' ? (statusFor(c, r)?.label ?? v) : t === 'channel' ? channelLabel(v) : textOf(c, r) || v);
  }
  return [...seen].map(([value, label]) => ({ value, label })).sort((a, b) => collator.compare(a.label, b.label));
}

function describeFilter<R>(c: Column<R>, spec: FilterSpec, v: string, rows: R[]): string {
  if (spec.kind === 'text') return `contains "${v}"`;
  if (spec.kind === 'select') {
    const opts = optionsFor(c, spec, rows);
    const vals = v.split(',');
    const names = vals.map(x => opts.find(o => o.value === x)?.label ?? x);
    return names.length > 2 ? `${names.slice(0, 2).join(', ')} +${names.length - 2}` : names.join(', ');
  }
  const [a, b] = splitRange(v);
  if (spec.kind === 'date') {
    const f = (d: string) => fmtDate(d);
    return a && b ? (a === b ? f(a) : `${f(a)} – ${f(b)}`) : a ? `from ${f(a)}` : `until ${f(b)}`;
  }
  const money = typeOf(c) === 'money';
  const f = (n: string) => (money ? rm(Math.round(Number(n) * 100), { cents: false }) : fmtCount(Number(n)));
  return a && b ? `${f(a)} – ${f(b)}` : a ? `at least ${f(a)}` : `at most ${f(b)}`;
}

const SHEET_ORDER: Record<FilterKind, number> = { select: 0, text: 1, number: 2, date: 3 };
const SHEET_SEARCH_FROM = 12;
const RANGE_APPLY_DELAY_MILLISECONDS = 400;

export interface RangeBounds { lowest: number; highest: number }

function numberBoundsOf<R>(col: Column<R>, rows: R[]): RangeBounds | null {
  const scale = typeOf(col) === 'money' ? 100 : 1;
  const amounts = rows.map(row => rawOf(col, row)).filter(raw => raw !== null && raw !== undefined && raw !== '').map(Number).filter(Number.isFinite)
    .map(amount => amount / scale);
  const startingBounds = defaultFilter(col)?.bounds;
  if (startingBounds) amounts.push(startingBounds.lowest, startingBounds.highest);
  if (!amounts.length) return null;
  const lowest = Math.floor(Math.min(...amounts)), highest = Math.ceil(Math.max(...amounts));
  return highest > lowest ? { lowest, highest } : null;
}

const inlineFilterButtonClass = (isOn: boolean): string => cx(
  'h-[34px] max-md:h-11 inline-flex items-center gap-1.5 pl-2.5 pr-2 rounded-control border border-solid bg-card font-sans text-copy font-semibold whitespace-nowrap cursor-pointer',
  'outline-none focus-visible:[box-shadow:0_0_0_2px_var(--color-gold)]',
  isOn ? 'border-ink text-ink' : 'border-line text-ink-2 hover:bg-muted',
);

/* The one-row filter strip: one dropdown per filter, then a chip per thing picked, each removable on its own. */
function InlineFilter<R>({ col, spec, value, rows, onChange, numberBounds }: {
  col: Column<R>; spec: FilterSpec; value: string; rows: R[]; onChange: (v: string) => void; numberBounds: RangeBounds | null;
}): ReactElement {
  const [isOpen, setIsOpen] = useState(false);
  const box = useRef<HTMLButtonElement>(null);
  if (spec.kind === 'select') {
    const picked = new Set(value ? value.split(',') : []);
    const multi = spec.multi ?? !spec.param;
    const toggle = (one: string) => {
      if (!multi) { onChange(picked.has(one) ? '' : one); return; }
      const next = new Set(picked);
      if (next.has(one)) next.delete(one); else next.add(one);
      onChange([...next].join(','));
    };
    return <ChecklistFilter label={col.label} options={optionsFor(col, spec, rows)} picked={picked} onToggle={toggle} onClear={() => onChange('')} compact />;
  }
  return (
    <>
      <button ref={box} type="button" aria-haspopup="dialog" aria-expanded={isOpen} aria-label={`${col.label} filter${value ? ', on' : ''}`} onClick={() => setIsOpen(open => !open)}
        className={inlineFilterButtonClass(!!value)}>
        {col.label}
        <span className="min-w-5 h-5 grid place-items-center shrink-0">
          {value ? <span aria-hidden className="w-2 h-2 rounded-full bg-ink" /> : <Icon name="ChevronDown" size="sm" color="var(--color-muted-ink)" />}
        </span>
      </button>
      <Floating anchor={box} open={isOpen} onClose={() => setIsOpen(false)} label={col.label} width={360}>
        <div className="p-4 flex flex-col gap-3">
          <b className="text-copy">{col.label}</b>
          {spec.kind === 'text' ? <TextFilter value={value} onChange={onChange} label={col.label} autoFocus />
            : <FilterEditor col={col} spec={spec} value={value} rows={rows} onChange={onChange} variant="sheet" numberBounds={numberBounds} />}
        </div>
      </Floating>
    </>
  );
}

function FilterEditor<R>({ col, spec, value, rows, onChange, onDone, autoFocus, variant = 'popover', numberBounds = null }: {
  col: Column<R>; spec: FilterSpec; value: string; rows: R[]; onChange: (v: string) => void; onDone?: () => void; autoFocus?: boolean;
  variant?: 'popover' | 'sheet'; numberBounds?: RangeBounds | null;
}) {
  if (spec.kind === 'text') return <TextFilter value={value} onChange={onChange} onDone={onDone} autoFocus={autoFocus} label={col.label} />;
  if (spec.kind === 'select') {
    const opts = optionsFor(col, spec, rows);
    const multi = spec.multi ?? !spec.param;
    const on = new Set(value ? value.split(',') : []);
    const toggle = (picked: string) => {
      if (!multi) { onChange(on.has(picked) ? '' : picked); onDone?.(); return; }
      const next = new Set(on);
      if (next.has(picked)) next.delete(picked); else next.add(picked);
      onChange([...next].join(','));
    };
    if (variant !== 'popover' && spec.display === 'menu') return <ChecklistFilter label={col.label} options={opts} picked={on} onToggle={toggle} onClear={() => onChange('')} />;
    if (variant !== 'popover') return <FilterChips label={col.label} options={opts} picked={on} hint={spec.hint} onToggle={toggle} />;
    return (
      <div className="flex flex-col gap-px max-h-[280px] overflow-y-auto" role="group" aria-label={col.label}>
        {spec.hint && <span className="text-caption text-muted-ink px-1 pb-1">{spec.hint}</span>}
        {!opts.length && <span className="text-meta text-muted-ink px-1 py-2">Nothing to pick from in this list.</span>}
        {opts.map(o => (
          <label key={o.value} className="flex items-center gap-2 px-2 py-[7px] rounded-[8px] cursor-pointer hover:bg-muted text-copy">
            <input type={multi ? 'checkbox' : 'radio'} name={`dt-${col.key}`} checked={on.has(o.value)} className="w-4 h-4 cursor-pointer"
              onChange={() => toggle(o.value)} />
            <span className="min-w-0 overflow-hidden text-ellipsis whitespace-nowrap">{typeOf(col) === 'channel' ? <ChannelCell channel={o.value} /> : o.label}</span>
            {o.count != null && <span className="ml-auto text-meta text-muted-ink tabular-nums">{fmtCount(o.count)}</span>}
          </label>
        ))}
        {on.size > 0 && <button type="button" onClick={() => onChange('')} className="self-start mt-1 text-meta text-muted-ink bg-transparent border-none cursor-pointer underline px-2">Any {col.label.toLowerCase()}</button>}
      </div>
    );
  }
  if (variant !== 'popover') return <LiveRangeFilter kind={spec.kind} money={typeOf(col) === 'money'} label={col.label} bounds={numberBounds} hint={spec.hint} value={value} onChange={onChange} />;
  return <RangeFilter kind={spec.kind} money={typeOf(col) === 'money'} hint={spec.hint} value={value} onChange={onChange} onDone={onDone} />;
}

function FilterChips({ label, options, picked, hint, onToggle }: {
  label: string; options: { value: string; label: string; count?: number | null }[]; picked: Set<string>; hint?: string; onToggle: (value: string) => void;
}): ReactElement {
  const [search, setSearch] = useState('');
  const needle = search.trim().toLowerCase();
  const shownOptions = needle ? options.filter(o => o.label.toLowerCase().includes(needle)) : options;
  const isLongList = options.length > SHEET_SEARCH_FROM;
  return (
    <div className="flex flex-col gap-2.5">
      {hint && <span className="text-caption text-muted-ink">{hint}</span>}
      {isLongList && (
        <input type="search" value={search} onChange={e => setSearch(e.target.value)} placeholder={`Find ${label.toLowerCase()}`} aria-label={`Find ${label.toLowerCase()}`}
          className="block w-full max-w-[320px] box-border h-10 max-md:h-11 px-3 border border-solid border-line rounded-control outline-none bg-card text-ink font-sans text-copy max-md:text-[16px]" />
      )}
      {!options.length && <span className="text-meta text-muted-ink">Nothing to pick from in this list.</span>}
      <div role="group" aria-label={label} className="flex flex-wrap gap-2">
        {shownOptions.map(o => {
          const isPicked = picked.has(o.value);
          return (
            <button key={o.value} type="button" aria-pressed={isPicked} onClick={() => onToggle(o.value)}
              className={cx('inline-flex items-center gap-1.5 max-md:min-h-11 max-w-full rounded-full border border-solid font-sans cursor-pointer',
                'min-h-9 px-3.5 text-copy',
                isPicked ? 'bg-black border-black text-white' : 'bg-card border-line text-ink hover:bg-muted')}>
              {isPicked ? <Icon name="Check" size="sm" /> : <span aria-hidden className="w-3.5 h-3.5 rounded-full border border-solid border-[var(--color-line-strong)] shrink-0" />}
              <span className="min-w-0 overflow-hidden text-ellipsis whitespace-nowrap">{o.label}</span>
              {o.count != null && <span className={cx('text-meta tabular-nums', isPicked ? 'text-white/75' : 'text-muted-ink')}>{fmtCount(o.count)}</span>}
            </button>
          );
        })}
        {needle && !shownOptions.length && <span className="text-meta text-muted-ink">No {label.toLowerCase()} matches "{search.trim()}".</span>}
      </div>
    </div>
  );
}

function ChecklistFilter({ label, options, picked, onToggle, onClear, compact = false }: {
  label: string; options: FilterOption[]; picked: Set<string>; onToggle: (value: string) => void; onClear: () => void;
  /** The one-row strip: the button names the filter and counts, the chips say what is picked. */
  compact?: boolean;
}): ReactElement {
  const [isOpen, setIsOpen] = useState(false);
  const [search, setSearch] = useState('');
  const box = useRef<HTMLButtonElement>(null);
  const needle = search.trim().toLowerCase();
  const shownOptions = needle ? options.filter(o => `${o.group ?? ''} ${o.label}`.toLowerCase().includes(needle)) : options;
  const pickedLabels = options.filter(o => picked.has(o.value)).map(o => o.label);
  const summary = pickedLabels.length === 0 ? `Any ${label.toLowerCase()}` : pickedLabels.length <= 2 ? pickedLabels.join(', ') : `${pickedLabels.slice(0, 2).join(', ')} +${pickedLabels.length - 2}`;
  const close = (): void => { setIsOpen(false); setSearch(''); };
  let lastGroup: string | undefined;
  return (
    <div className={compact ? 'shrink-0' : 'w-full max-w-[360px]'}>
      <button ref={box} type="button" aria-haspopup="listbox" aria-expanded={isOpen} aria-label={`${label}: ${summary}`} onClick={() => setIsOpen(open => !open)}
        className={compact ? inlineFilterButtonClass(picked.size > 0)
          : cx('h-9 max-md:h-11 w-full flex items-center gap-2 pl-3 pr-2 rounded-control border border-solid bg-card font-sans text-copy text-left cursor-pointer', picked.size ? 'border-ink text-ink' : 'border-line text-muted-ink')}>
        <span className={compact ? '' : 'flex-1 min-w-0 truncate'}>{compact ? label : summary}</span>
        <span className="min-w-5 h-5 grid place-items-center shrink-0">
          {picked.size > 0
            ? <span className="box-border min-w-[18px] h-[18px] px-[5px] grid place-items-center rounded-full bg-primary text-on-primary text-caption font-semibold tabular-nums">{picked.size}</span>
            : <Icon name="ChevronDown" size="sm" color="var(--color-muted-ink)" />}
        </span>
      </button>
      <Floating anchor={box} open={isOpen} onClose={close} label={label} width={Math.max(box.current?.offsetWidth ?? 0, 280)}>
        <div className="flex items-center gap-2 px-3 h-10 [border-bottom:1px_solid_var(--color-line-soft)]">
          <Icon name="Search" size="sm" color="var(--color-muted-ink)" />
          <input autoFocus value={search} onChange={e => setSearch(e.target.value)} onKeyDown={e => { if (e.key === 'Escape') { e.preventDefault(); close(); box.current?.focus(); } }}
            placeholder={`Search ${label.toLowerCase()}`} aria-label={`Search ${label.toLowerCase()}`}
            className="flex-1 min-w-0 border-none outline-none bg-transparent font-sans text-copy max-md:text-[16px] text-ink" />
        </div>
        <div role="listbox" aria-multiselectable aria-label={label} className="max-h-[320px] overflow-y-auto py-1">
          {!shownOptions.length && <div className="px-3 py-3 text-meta text-muted-ink">No match for "{search.trim()}".</div>}
          {shownOptions.map(option => {
            const heading = option.group && option.group !== lastGroup ? option.group : null;
            lastGroup = option.group;
            const isPicked = picked.has(option.value);
            return (
              <div key={option.value}>
                {heading && <div className="px-3 pt-2 pb-1 text-caption font-semibold uppercase tracking-[0.06em] text-muted-ink">{heading}</div>}
                <button type="button" role="option" aria-selected={isPicked} onClick={() => onToggle(option.value)}
                  className={cx('w-[calc(100%-8px)] mx-1 px-2.5 min-h-9 max-md:min-h-11 rounded-control flex items-center gap-2 border-none bg-transparent font-sans text-copy text-ink text-left cursor-pointer hover:bg-muted', isPicked && 'font-semibold')}>
                  <span aria-hidden className={cx('w-4 h-4 grid place-items-center rounded-[4px] border border-solid shrink-0', isPicked ? 'bg-ink border-ink text-card' : 'border-[var(--color-line-strong)]')}>
                    {isPicked && <Icon name="Check" size="sm" />}
                  </span>
                  <span className="flex-1 min-w-0 truncate">{option.label}</span>
                </button>
              </div>
            );
          })}
        </div>
        {picked.size > 0 && (
          <div className="flex justify-end px-2 py-1.5 [border-top:1px_solid_var(--color-line-soft)]">
            <Button size="sm" variant="tertiary" onClick={onClear}>Clear</Button>
          </div>
        )}
      </Floating>
    </div>
  );
}

function TextFilter({ value, onChange, onDone, autoFocus, label }: { value: string; onChange: (v: string) => void; onDone?: () => void; autoFocus?: boolean; label: string }) {
  const [text, setText] = useState(value);
  const last = useRef(value);
  useEffect(() => { if (value !== last.current) { setText(value); last.current = value; } }, [value]);
  useEffect(() => {
    if (text === last.current) return;
    const t = setTimeout(() => { last.current = text; onChange(text.trim()); }, 300);
    return () => clearTimeout(t);
  }, [text]); // eslint-disable-line react-hooks/exhaustive-deps
  const latest = useRef({ text, onChange });
  latest.current = { text, onChange };
  useEffect(() => () => { if (latest.current.text !== last.current) latest.current.onChange(latest.current.text.trim()); }, []);
  return (
    <input type="search" value={text} autoFocus={autoFocus} placeholder="Contains…" aria-label={`${label} contains`}
      onChange={e => setText(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') { last.current = text; onChange(text.trim()); onDone?.(); } }}
      className="block w-full box-border h-9 max-md:h-11 max-md:text-[16px] px-3 border border-solid border-line rounded-control outline-none bg-card text-ink font-sans text-copy" />
  );
}

/** One end of a range filter. The filter keeps its value as text ("12.30", "2026-10-01") so saved views stay readable. */
function RangeEnd({ kind, money, label, value, onChange, min, error }: { kind: 'date' | 'number'; money: boolean; label: string; value: string; onChange: (v: string) => void; min?: string; error?: string }) {
  if (kind === 'date') return <DateField label={label} value={value} min={min} error={error} onChange={onChange} />;
  if (money) return <MoneyInput label={label} allowNegative error={error} valueSen={parseScaled(value, 2)} onChangeSen={v => onChange(v == null ? '' : formatScaled(v, 2, { grouping: false, fixed: false }))} />;
  return <NumberInput label={label} decimals={3} allowNegative error={error} value={value.trim() === '' || !Number.isFinite(Number(value)) ? null : Number(value)} onChange={v => onChange(v == null ? '' : String(v))} />;
}

const isBackwardsRange = (kind: 'date' | 'number', from: string, to: string): boolean =>
  !!(from && to && (kind === 'date' ? to < from : Number(to) < Number(from)));

function RangeEnds({ kind, money, from, to, onFrom, onTo }: {
  kind: 'date' | 'number'; money: boolean; from: string; to: string; onFrom: (v: string) => void; onTo: (v: string) => void;
}): ReactElement {
  const unit = money ? ' (RM)' : '';
  const isBackwards = isBackwardsRange(kind, from, to);
  return (
    <div className="grid grid-cols-2 gap-3">
      <RangeEnd kind={kind} money={money} label={kind === 'date' ? 'From' : `Min${unit}`} value={from} onChange={onFrom} />
      <RangeEnd kind={kind} money={money} label={kind === 'date' ? 'To' : `Max${unit}`} value={to} onChange={onTo}
        min={kind === 'date' ? from || undefined : undefined} error={isBackwards ? (kind === 'date' ? 'Before the start.' : 'Below the minimum.') : undefined} />
    </div>
  );
}

const SLIDER_INPUT = cx(
  'absolute inset-0 w-full h-full m-0 p-0 appearance-none bg-transparent pointer-events-none outline-none',
  '[&::-webkit-slider-runnable-track]:bg-transparent [&::-moz-range-track]:bg-transparent',
  '[&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:pointer-events-auto [&::-webkit-slider-thumb]:cursor-grab',
  '[&::-webkit-slider-thumb]:w-6 [&::-webkit-slider-thumb]:h-6 max-md:[&::-webkit-slider-thumb]:w-7 max-md:[&::-webkit-slider-thumb]:h-7',
  '[&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-ink [&::-webkit-slider-thumb]:border-2 [&::-webkit-slider-thumb]:border-solid [&::-webkit-slider-thumb]:border-card',
  '[&::-moz-range-thumb]:pointer-events-auto [&::-moz-range-thumb]:cursor-grab [&::-moz-range-thumb]:w-6 [&::-moz-range-thumb]:h-6 max-md:[&::-moz-range-thumb]:w-7 max-md:[&::-moz-range-thumb]:h-7',
  '[&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:bg-ink [&::-moz-range-thumb]:border-2 [&::-moz-range-thumb]:border-solid [&::-moz-range-thumb]:border-card',
  '[&:focus-visible::-webkit-slider-thumb]:[box-shadow:0_0_0_3px_color-mix(in_srgb,var(--color-border-focus)_45%,transparent)]',
  '[&:focus-visible::-moz-range-thumb]:[box-shadow:0_0_0_3px_color-mix(in_srgb,var(--color-border-focus)_45%,transparent)]',
);

function RangeSlider({ label, money, bounds, from, to, onFrom, onTo }: {
  label: string; money: boolean; bounds: RangeBounds; from: string; to: string; onFrom: (v: string) => void; onTo: (v: string) => void;
}): ReactElement {
  const { lowest, highest } = bounds;
  const clampToBounds = (amount: number): number => Math.min(highest, Math.max(lowest, amount));
  const fromAmount = from === '' ? lowest : clampToBounds(Number(from));
  const toAmount = to === '' ? highest : clampToBounds(Number(to));
  const percentOf = (amount: number): number => ((amount - lowest) / (highest - lowest)) * 100;
  const formatAmount = (amount: number): string => (money ? rm(amount * 100, { cents: false }) : fmtCount(amount));
  const unitName = label.toLowerCase();
  return (
    <div className="flex flex-col gap-1">
      <div className="flex justify-between text-copy font-medium tabular-nums">
        <span>{formatAmount(fromAmount)}</span>
        <span>{formatAmount(toAmount)}{to === '' && '+'}</span>
      </div>
      <div className="relative h-11 md:h-9">
        <div aria-hidden className="absolute inset-x-3 max-md:inset-x-3.5 top-1/2 -translate-y-1/2 h-1 rounded-full bg-line">
          <div className="absolute inset-y-0 rounded-full bg-ink" style={{ left: `${percentOf(fromAmount)}%`, right: `${100 - percentOf(toAmount)}%` }} />
        </div>
        <input type="range" min={lowest} max={highest} step={1} value={fromAmount} aria-label={`Lowest ${unitName}`} aria-valuetext={formatAmount(fromAmount)}
          className={SLIDER_INPUT} style={{ zIndex: percentOf(fromAmount) > 50 ? 2 : 1 }}
          onChange={event => { const amount = Math.min(Number(event.target.value), toAmount); onFrom(amount <= lowest ? '' : String(amount)); }} />
        <input type="range" min={lowest} max={highest} step={1} value={toAmount} aria-label={`Highest ${unitName}`} aria-valuetext={formatAmount(toAmount)}
          className={SLIDER_INPUT} style={{ zIndex: 1 }}
          onChange={event => { const amount = Math.max(Number(event.target.value), fromAmount); onTo(amount >= highest ? '' : String(amount)); }} />
      </div>
    </div>
  );
}

function LiveRangeFilter({ kind, money, label, bounds, hint, value, onChange }: {
  kind: 'date' | 'number'; money: boolean; label: string; bounds: RangeBounds | null; hint?: string; value: string; onChange: (v: string) => void;
}): ReactElement {
  const [savedFrom, savedTo] = splitRange(value);
  const [from, setFrom] = useState(savedFrom), [to, setTo] = useState(savedTo);
  useEffect(() => { setFrom(savedFrom); setTo(savedTo); }, [savedFrom, savedTo]);
  const pendingValue = useRef<string | null>(null);
  const latestOnChange = useRef(onChange);
  latestOnChange.current = onChange;
  useEffect(() => {
    const nextValue = from || to ? `${from}~${to}` : '';
    if (nextValue === value || isBackwardsRange(kind, from, to)) { pendingValue.current = null; return; }
    pendingValue.current = nextValue;
    const timer = setTimeout(() => { pendingValue.current = null; latestOnChange.current(nextValue); }, RANGE_APPLY_DELAY_MILLISECONDS);
    return () => clearTimeout(timer);
  }, [from, to]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => { if (pendingValue.current !== null) latestOnChange.current(pendingValue.current); }, []);
  return (
    <div className="flex flex-col gap-4">
      {hint && <span className="text-meta text-muted-ink">{hint}</span>}
      {kind === 'number' && bounds && (
        <RangeSlider label={label} money={money} bounds={bounds} from={from} to={to} onFrom={setFrom} onTo={setTo} />
      )}
      <RangeEnds kind={kind} money={money} from={from} to={to} onFrom={setFrom} onTo={setTo} />
      <button type="button" onClick={() => { setFrom(''); setTo(''); }} aria-hidden={!(from || to)} tabIndex={from || to ? 0 : -1}
        className={cx('self-start min-h-9 max-md:min-h-11 -mt-2 text-meta text-muted-ink bg-transparent border-none cursor-pointer underline px-0', !(from || to) && 'invisible')}>
        Any {kind === 'date' ? 'date' : 'amount'}
      </button>
    </div>
  );
}

function RangeFilter({ kind, money, hint, value, onChange, onDone }: { kind: 'date' | 'number'; money: boolean; hint?: string; value: string; onChange: (v: string) => void; onDone?: () => void }) {
  const [a0, b0] = splitRange(value);
  const [a, setA] = useState(a0), [b, setB] = useState(b0);
  useEffect(() => { setA(a0); setB(b0); }, [a0, b0]);
  const bad = isBackwardsRange(kind, a, b);
  return (
    <form className="flex flex-col gap-2" onSubmit={e => { e.preventDefault(); if (!bad) { onChange(a || b ? `${a}~${b}` : ''); onDone?.(); } }}>
      {hint && <span className="text-caption text-muted-ink">{hint}</span>}
      <RangeEnds kind={kind} money={money} from={a} to={b} onFrom={setA} onTo={setB} />
      <div className="flex justify-between gap-2">
        <Button type="button" size="sm" variant="tertiary" onClick={() => { setA(''); setB(''); onChange(''); onDone?.(); }}>Clear</Button>
        <Button type="submit" size="sm" variant="primary" disabled={bad} disabledReason="The end is before the start.">Apply</Button>
      </div>
    </form>
  );
}

/* ------------------------------------------------------------------ */
/* columns and views panels                                            */
/* ------------------------------------------------------------------ */

function ColumnsPanel<R>({ defs, layout, onChange, onReset }: {
  defs: Map<string, Column<R>>; layout: TableLayout['columns']; onChange: (l: TableLayout['columns']) => void; onReset: () => void;
}) {
  const list = layout.filter(l => defs.has(l.key));
  const move = (i: number, by: number) => {
    const j = i + by;
    if (j < 0 || j >= list.length) return;
    const next = [...list];
    [next[i], next[j]] = [next[j], next[i]];
    onChange(next);
  };
  const shownCount = list.filter(l => !l.hidden).length;
  return (
    <div className="py-1">
      <PanelHeading>Show and order columns</PanelHeading>
      <ul className="list-none m-0 px-1 py-0">
        {list.map((l, i) => {
          const c = defs.get(l.key)!;
          const locked = c.hideable === false || (!l.hidden && shownCount === 1);
          return (
            <li key={l.key} className="flex items-center gap-1 rounded-[8px] hover:bg-muted pl-2">
              <label className={cx('flex items-center gap-2 flex-1 min-w-0 py-[7px] text-copy', locked ? 'cursor-default' : 'cursor-pointer')}>
                <input type="checkbox" className="w-4 h-4" checked={!l.hidden} disabled={locked}
                  onChange={() => onChange(list.map(x => (x.key === l.key ? { ...x, hidden: !x.hidden } : x)))} />
                <span className={cx('min-w-0 overflow-hidden text-ellipsis whitespace-nowrap', l.hidden && 'text-muted-ink')}>{c.label || c.key}</span>
              </label>
              <button type="button" aria-label={`Move ${c.label} up`} disabled={i === 0} onClick={() => move(i, -1)}
                className="w-7 h-7 grid place-items-center rounded-[6px] border-none bg-transparent cursor-pointer text-muted-ink hover:text-ink disabled:opacity-30 disabled:cursor-default"><Icon name="ChevronUp" size="sm" /></button>
              <button type="button" aria-label={`Move ${c.label} down`} disabled={i === list.length - 1} onClick={() => move(i, 1)}
                className="w-7 h-7 grid place-items-center rounded-[6px] border-none bg-transparent cursor-pointer text-muted-ink hover:text-ink disabled:opacity-30 disabled:cursor-default"><Icon name="ChevronDown" size="sm" /></button>
            </li>
          );
        })}
      </ul>
      <div className="px-2 pt-1 pb-1"><Button size="sm" variant="tertiary" onClick={onReset}>Standard columns</Button></div>
    </div>
  );
}

function ViewsPanel({ views, activeId, onApply, onSaveNew, onUpdate, onReset }: {
  views: ReturnType<typeof useTableViews>; activeId: string | null;
  onApply: (v: SavedView) => void; onSaveNew: () => void; onUpdate: (v: SavedView) => void; onReset: () => void;
}) {
  const d = views.data;
  const canShare = !!d?.canShare;
  const active = activeId ? [...(d?.mine ?? []), ...(d?.company ?? [])].find(v => v.id === activeId) : null;
  const editable = (v: SavedView) => v.scope === 'mine' || canShare;
  const [confirming, setConfirming] = useState<string | null>(null);
  const row = (v: SavedView) => (
    <li key={v.id} className={cx('flex items-center gap-1 rounded-[8px] pl-1', v.id === activeId ? 'bg-muted' : 'hover:bg-muted')}>
      <button type="button" onClick={() => onApply(v)} className="flex-1 min-w-0 flex items-center gap-2 px-2 py-2 bg-transparent border-none cursor-pointer text-left font-sans">
        <Icon name={v.id === activeId ? 'Check' : 'Bookmark'} size="sm" color={v.id === activeId ? 'var(--color-ink)' : 'var(--color-muted-ink)'} />
        <span className="text-copy font-medium min-w-0 overflow-hidden text-ellipsis whitespace-nowrap">{v.name}</span>
        {v.isDefault && <span className="text-caption text-[var(--color-gold-ink)] font-semibold whitespace-nowrap">{v.scope === 'company' ? 'Company default' : 'Default'}</span>}
      </button>
      {editable(v) && (
        <>
          <button type="button" title={v.isDefault ? 'Stop opening this view first' : v.scope === 'company' ? 'Open this view first for everyone without a default of their own' : 'Open this view first'}
            aria-label={v.isDefault ? `Stop using ${v.name} as the default` : `Use ${v.name} as the default`}
            onClick={() => void views.update(v.id, { isDefault: !v.isDefault })}
            className="w-7 h-7 grid place-items-center rounded-[6px] border-none bg-transparent cursor-pointer text-muted-ink hover:text-ink">
            <Icon name="Star" size="sm" color={v.isDefault ? 'var(--color-gold)' : undefined} />
          </button>
          {confirming === v.id ? (
            <button type="button" onClick={() => { setConfirming(null); void views.remove(v.id); }}
              title={v.scope === 'company' ? 'It disappears for everyone.' : undefined}
              className="h-7 px-2 rounded-[6px] border-none bg-danger text-white text-meta font-medium cursor-pointer whitespace-nowrap">Delete</button>
          ) : (
            <button type="button" title="Delete this view" aria-label={`Delete ${v.name}`} onClick={() => setConfirming(v.id)}
              className="w-7 h-7 grid place-items-center rounded-[6px] border-none bg-transparent cursor-pointer text-muted-ink hover:text-danger">
              <Icon name="Trash2" size="sm" />
            </button>
          )}
        </>
      )}
    </li>
  );
  return (
    <div className="py-1">
      {!d && views.loading && <div className="px-3 py-3 text-meta text-muted-ink">Loading views…</div>}
      {views.error && !d && <div className="px-3 py-3 text-meta text-danger">{views.error}</div>}
      {d && (
        <>
          <PanelHeading>My views</PanelHeading>
          {d.mine.length ? <ul className="list-none m-0 px-1 py-0">{d.mine.map(row)}</ul> : <div className="px-3 pb-2 text-meta text-muted-ink">None saved yet.</div>}
          <PanelHeading>Company views</PanelHeading>
          {d.company.length ? <ul className="list-none m-0 px-1 py-0">{d.company.map(row)}</ul>
            : <div className="px-3 pb-2 text-meta text-muted-ink">{canShare ? 'None yet. Save one and share it with the company.' : 'Management has not shared any.'}</div>}
        </>
      )}
      <div className="[border-top:1px_solid_var(--color-line-soft)] mt-1 pt-1">
        <PanelItem icon="Plus" label="Save current view…" hint="Columns, sort, filters and rows per page." onClick={onSaveNew} />
        {active && editable(active) && <PanelItem icon="Save" label={`Update "${active.name}"`} hint="With the columns and filters on screen now." onClick={() => onUpdate(active)} />}
        <PanelItem icon="RotateCcw" label="Standard view" hint="Every column, no filters, the usual order." onClick={onReset} />
      </div>
    </div>
  );
}

function SaveViewDialog({ initial, canShare, onClose, onSave }: {
  initial: { name: string; scope: 'mine' | 'company'; isDefault: boolean }; canShare: boolean; onClose: () => void;
  onSave: (name: string, scope: 'mine' | 'company', isDefault: boolean) => Promise<void>;
}) {
  const [name, setName] = useState(initial.name);
  const [scope, setScope] = useState(initial.scope);
  const [isDefault, setIsDefault] = useState(initial.isDefault);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape' && !busy) onClose(); };
    document.addEventListener('keydown', k);
    return () => document.removeEventListener('keydown', k);
  }, [busy, onClose]);
  return (
    <div className="fixed inset-0 z-[80] grid place-items-center bg-[var(--color-surface-scrim)] p-4 sm:p-6" onMouseDown={e => { if (e.target === e.currentTarget && !busy) onClose(); }}>
      <form role="dialog" aria-modal="true" aria-label="Save view" className="w-full max-w-[420px] bg-card rounded-card border border-solid border-line shadow-[var(--shadow-overlay)] flex flex-col"
        onSubmit={async e => { e.preventDefault(); if (!name.trim()) return; setBusy(true); await onSave(name.trim(), scope, isDefault); setBusy(false); }}>
        <div className="px-[22px] pt-[18px] pb-2">
          <h2 className="m-0 text-title font-semibold">Save view</h2>
          <p className="m-0 mt-1 text-meta text-muted-ink">Keeps the columns, their order, the sort, the filters and rows per page. Saving under an existing name replaces it.</p>
        </div>
        <div className="px-[22px] py-3 flex flex-col gap-3">
          <Field label="Name" value={name} onChange={e => setName(e.target.value)} placeholder="e.g. Check-ins this week" maxLength={80} autoFocus required />
          {canShare && (
            <div role="radiogroup" aria-label="Who sees it" className="grid grid-cols-2 gap-1 p-1 rounded-control bg-muted">
              {([['mine', 'Only me'], ['company', 'Whole company']] as const).map(([k, l]) => (
                <button key={k} type="button" role="radio" aria-checked={scope === k} onClick={() => setScope(k)}
                  className={cx('h-9 rounded-[8px] border-none font-sans text-meta cursor-pointer', scope === k ? 'bg-card font-semibold text-ink shadow-sm' : 'bg-transparent text-muted-ink')}>{l}</button>
              ))}
            </div>
          )}
          <label className="flex items-start gap-2 text-copy cursor-pointer">
            <input type="checkbox" className="w-4 h-4 mt-[2px]" checked={isDefault} onChange={e => setIsDefault(e.target.checked)} />
            <span>{scope === 'company' ? 'Company default: opens first for everyone who has no default of their own' : 'Open this view first on this table'}</span>
          </label>
        </div>
        <div className="px-[22px] py-[14px] [border-top:1px_solid_var(--color-line)] flex justify-end gap-2">
          <Button type="button" size="sm" variant="secondary" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button type="submit" size="sm" variant="primary" loading={busy} disabled={!name.trim()} disabledReason="Give the view a name.">Save view</Button>
        </div>
      </form>
    </div>
  );
}

/** Phones only: one button opening the less-used table tools in a bottom sheet. */
function PhoneMoreMenu({ items, btnRef }: { items: { icon: string; label: string; go: () => void }[]; btnRef: RefObject<HTMLButtonElement> }) {
  const [open, setOpen] = useState(false);
  return (
    <span className="md:hidden @max-3xl/tb:inline">
      <button ref={btnRef} type="button" onClick={() => setOpen(true)} aria-label="More table tools" aria-haspopup="menu"
        className="h-9 w-9 max-md:h-11 max-md:w-11 grid place-items-center rounded-control border border-solid border-line bg-card text-ink cursor-pointer">
        <Icon name="Ellipsis" size="sm" />
      </button>
      {open && (
        <div role="dialog" aria-modal aria-label="Table tools" className="fixed inset-0 z-[70] flex flex-col justify-end">
          <div onClick={() => setOpen(false)} className="absolute inset-0 bg-[var(--color-surface-scrim)]" />
          <div role="menu" className="relative bg-card rounded-t-[20px] pt-2.5 pb-[calc(16px+env(safe-area-inset-bottom))] px-4 flex flex-col">
            <span aria-hidden className="w-[38px] h-1 rounded-full bg-line self-center mb-3" />
            {items.map(it => (
              <button key={it.label} type="button" role="menuitem" onClick={() => { setOpen(false); it.go(); }}
                className="min-h-12 flex items-center gap-3 px-1 border-0 [border-bottom:1px_solid_var(--color-line-soft)] bg-transparent cursor-pointer text-left text-copy text-ink">
                <Icon name={it.icon} size="sm" /><span className="flex-1">{it.label}</span>
              </button>
            ))}
          </div>
        </div>
      )}
    </span>
  );
}
