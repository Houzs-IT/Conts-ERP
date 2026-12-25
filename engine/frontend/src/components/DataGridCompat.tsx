/**
 * The retired SCM DataGrid's props, rendered by DataTable (one-table plan,
 * owner 2026-09-25: "整个系统统一用 data table").
 *
 * 37 list files spoke DataGrid. Rewriting ~500 column definitions by hand is
 * where transcription bugs come from, so the translation lives HERE, once: a
 * page swaps `DataGrid` for `DataGridCompat` and keeps its columns. Every page
 * then renders the same component, with one set of behaviours (freeze, resize,
 * funnels, layouts). The rules below reproduce what DataGrid did for each
 * field, so a page reads the same values it always did.
 */
import { useMemo, type CSSProperties, type ReactNode } from "react";
import { DataTable, type Column } from "./DataTable";
import type { DataTableProps } from "./dataTableTypes";
import type { DataTableLineExport, ExportCell } from "./dataTableLineExport";
import { gridLayoutToTableLayout } from "./dataTableLegacyGridLayout";
import type { LayoutSeed } from "../lib/tableLayouts";
import { isoForExport } from "../vendor/shared/format";

export type GridColumn<T> = {
  key: string;
  label: string;
  group?: string;
  accessor: (row: T) => ReactNode;
  /** Default width in px. */
  width?: number;
  minWidth?: number;
  align?: "left" | "right";
  sortable?: boolean;
  groupable?: boolean;
  sortFn?: (a: T, b: T) => number;
  /* Nullable on purpose: DataGrid pages were found returning undefined for
     some rows, and a crash here takes the whole list down. */
  groupValue?: (row: T) => string | null | undefined;
  searchValue?: (row: T) => string | null | undefined;
  exportValue?: (row: T) => string | number;
  exportFormat?: "money" | "rate";
  exportLabel?: string;
  filterValue?: (row: T) => string | null | undefined;
  filterType?: "date" | "number" | "numbering" | "enum" | "text";
  dateValue?: (row: T) => string | null | undefined;
  numberValue?: (row: T) => number | null | undefined;
  defaultHidden?: boolean;
  /** On a `serverSort` grid: the server orders this column, so the grid leaves the rows in the order they came. */
  serverSortable?: boolean;
  /** Server counts for this column's funnel, over every matching row (DataTable `filterCounts`). */
  filterCounts?: readonly (readonly [string, number])[];
};

export type GridContextMenuItem = {
  label?: string;
  onClick?: () => void;
  danger?: boolean;
  divider?: boolean;
};

export type DataGridCompatProps<T> = {
  rows: T[];
  columns: GridColumn<T>[];
  /** The DataGrid's storageKey. Becomes the table id, and its saved layouts
   *  are carried over on first open. */
  storageKey: string;
  rowKey: (row: T) => string;
  searchPlaceholder?: string;
  /** Known cap on the rows the page loaded (search hint). */
  loadedSearchLimit?: number;
  hideSearch?: boolean;
  exportName?: string;
  onRowClick?: (row: T) => void;
  onRowDoubleClick?: (row: T) => void;
  rowStyle?: (row: T) => CSSProperties | undefined;
  /** Row class, e.g. `dt-row-cancelled` for a cancelled document (lib/scm cancelledRowClass). */
  getRowClassName?: (row: T) => string | undefined;
  /** Show the first N rows with a "Load more" affordance instead of the whole
   *  set (search / filters / sort still run over everything). */
  initialRowLimit?: number;
  /** Enable drag-to-reorder; called with the new order of the displayed rows
   *  (only while no column sort is active). See DataTable.onRowReorder. */
  onRowReorder?: (orderedKeys: string[]) => void;
  onFilteredRowsChange?: (rows: T[]) => void;
  toolbar?: ReactNode;
  focusSearchNonce?: number;
  groupBanner?: boolean;
  /** Rows grouped under a heading by this column (DataTable `groupBy`). */
  groupBy?: DataTableProps<T>["groupBy"];
  emptyMessage?: string;
  isLoading?: boolean;
  contextMenu?: (row: T) => GridContextMenuItem[];
  expandable?: {
    renderExpansion: (row: T) => ReactNode;
    rowExpansionKey?: (row: T) => string;
  };
  selectable?: {
    selectedKeys: Set<string>;
    onToggle: (key: string) => void;
    onToggleAll: (keys: string[], allSelected: boolean) => void;
    isDisabled?: (key: string) => boolean;
    checkboxOnly?: boolean;
  };
  embedded?: boolean;
  defaultSort?: (a: T, b: T) => number;
  sortForSessionOnly?: boolean;
  /** Page seeds written in DataGrid's layout rules; converted here. */
  layoutPresets?: LayoutSeed[];
  overlayHidden?: readonly string[];
  onUserAdjustColumns?: () => void;
  scrollToRow?: { key: string; nonce: number } | null;
  /** Server-paged grid: `serverSortable` columns are sorted by the server, reported through `onSortChange`. */
  serverSort?: boolean;
  onSortChange?: (sort: { key: string; dir: "asc" | "desc" } | null) => void;
  /** The grid's funnel state, for a server-paged page to send to its query. */
  onColFiltersChange?: (colFilters: Record<string, string[]>) => void;
  /** Export every row the server filter matches (DataTable `exportLines`). */
  exportLines?: DataTableLineExport<T, never>;
  mobileCard?: DataTableProps<T>["mobileCard"];
};

/** A ReactNode cell as text: strings and numbers only, as DataGrid read it. */
const cellText = (v: ReactNode): string =>
  typeof v === "string" || typeof v === "number" ? String(v) : "";

/** DataGrid's value for grouping/sorting: groupValue, then searchValue, then text. */
function sortText<T>(c: GridColumn<T>, row: T): string {
  if (c.groupValue) return c.groupValue(row) ?? "";
  if (c.searchValue) return c.searchValue(row) ?? "";
  return cellText(c.accessor(row));
}

/** DataGrid's funnel value: filterValue, groupValue, the cell text, else searchValue. */
function filterText<T>(c: GridColumn<T>, row: T): string {
  if (c.filterValue) return String(c.filterValue(row) ?? "");
  if (c.groupValue) return String(c.groupValue(row) ?? "");
  const text = cellText(c.accessor(row));
  if (text) return text;
  return String((c.searchValue ? c.searchValue(row) : "") ?? "");
}

/** DataGrid's header-sort fallback: numeric when both sides are numbers. */
function defaultCompare<T>(c: GridColumn<T>): (a: T, b: T) => number {
  return (a, b) => {
    const va = cellText(c.accessor(a)) || sortText(c, a);
    const vb = cellText(c.accessor(b)) || sortText(c, b);
    const na = Number(va);
    const nb = Number(vb);
    if (Number.isFinite(na) && Number.isFinite(nb) && va !== "" && vb !== "") return na - nb;
    return va.localeCompare(vb);
  };
}

/** DataGrid's export cell: exportValue, filterValue, rendered text, groupValue.
 *  Never searchValue, which bundles several tokens. Dates leave as ISO. */
function exportCell<T>(c: GridColumn<T>, row: T): ExportCell {
  if (c.exportValue) return isoForExport(c.exportValue(row));
  if (c.filterValue) return isoForExport(c.filterValue(row) ?? "");
  const rendered = cellText(c.accessor(row)).trim();
  if (rendered) return isoForExport(rendered);
  if (c.groupValue) return isoForExport(c.groupValue(row) ?? "");
  return "";
}

export function gridColumnToTableColumn<T>(c: GridColumn<T>, serverSort = false): Column<T> {
  const sortable = c.sortable !== false;
  const sortSpec = !sortable
    ? { disableSort: true, neverSort: true }
    : serverSort && c.serverSortable ? {} : { sortCompare: c.sortFn ?? defaultCompare(c) };
  return {
    key: c.key,
    label: c.label,
    group: c.group,
    align: c.align,
    width: c.width != null ? `${c.width}px` : undefined,
    render: c.accessor,
    getValue: (r) => filterText(c, r),
    ...sortSpec,
    filterCounts: c.filterCounts,
    searchValue: c.searchValue ?? ((r) => cellText(c.accessor(r))),
    exportValue: (r) => exportCell(c, r),
    exportFormat: c.exportFormat,
    exportLabel: c.exportLabel || c.label || c.key,
    ...(c.filterType === "date" ? { filterType: "date" as const, dateValue: c.dateValue } : {}),
    ...(c.filterType === "number" ? { filterType: "number" as const, numberValue: c.numberValue } : {}),
    defaultHidden: c.defaultHidden,
  };
}

export function DataGridCompat<T>({
  rows,
  columns,
  storageKey,
  rowKey,
  searchPlaceholder = "Search…",
  loadedSearchLimit,
  hideSearch = false,
  exportName,
  onRowClick,
  onRowDoubleClick,
  rowStyle,
  getRowClassName,
  onFilteredRowsChange,
  toolbar,
  focusSearchNonce,
  groupBanner = true,
  groupBy,
  emptyMessage = "No data.",
  isLoading = false,
  contextMenu,
  expandable,
  selectable,
  embedded = false,
  defaultSort,
  sortForSessionOnly = false,
  layoutPresets,
  overlayHidden,
  onUserAdjustColumns,
  scrollToRow,
  initialRowLimit,
  onRowReorder,
  serverSort = false,
  onSortChange,
  onColFiltersChange,
  exportLines,
  mobileCard,
}: DataGridCompatProps<T>) {
  const tableColumns = useMemo(() => columns.map((c) => gridColumnToTableColumn(c, serverSort)), [columns, serverSort]);
  const layoutSeeds = useMemo(
    () => layoutPresets?.map((s) => ({ ...s, layout: gridLayoutToTableLayout(s.layout, columns) })),
    [layoutPresets, columns],
  );
  return (
    <DataTable<T>
      tableId={storageKey}
      mobileCard={mobileCard}
      legacyGridKey={storageKey}
      columns={tableColumns}
      rows={rows}
      loading={isLoading}
      emptyLabel={emptyMessage}
      getRowKey={rowKey}
      onRowClick={onRowClick}
      onRowDoubleClick={onRowDoubleClick}
      getRowStyle={rowStyle}
      getRowClassName={getRowClassName}
      initialRowLimit={initialRowLimit}
      onRowReorder={onRowReorder}
      onFilteredRowsChange={onFilteredRowsChange}
      toolbarExtra={toolbar}
      clientSearch={
        hideSearch || embedded ? undefined : { placeholder: searchPlaceholder, loadedLimit: loadedSearchLimit }
      }
      focusSearchNonce={focusSearchNonce}
      exportName={exportName ?? storageKey}
      exportXlsx
      exportLines={exportLines}
      serverSort={serverSort}
      onSortChange={onSortChange}
      onColFiltersChange={onColFiltersChange}
      groupBanner={groupBanner && !embedded}
      groupBy={groupBy}
      embedded={embedded}
      defaultSort={defaultSort}
      persistSort={!sortForSessionOnly}
      layoutSeeds={layoutSeeds}
      overlayHidden={overlayHidden}
      onUserAdjustColumns={onUserAdjustColumns}
      scrollToRow={scrollToRow}
      contextMenu={
        contextMenu
          ? (row) =>
              contextMenu(row).map((it) => ({
                label: it.label ?? "",
                onClick: it.onClick ?? (() => undefined),
                danger: it.danger,
                divider: it.divider,
              }))
          : undefined
      }
      expandable={
        expandable ? { render: expandable.renderExpansion, rowKey: expandable.rowExpansionKey } : undefined
      }
      selection={
        selectable
          ? {
              selectedIds: selectable.selectedKeys,
              onToggle: selectable.onToggle,
              onToggleAll: selectable.onToggleAll,
              isDisabled: selectable.isDisabled,
              toggleOnRowClick: !selectable.checkboxOnly,
            }
          : undefined
      }
    />
  );
}
