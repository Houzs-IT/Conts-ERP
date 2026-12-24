import type { CSSProperties, ReactNode } from "react";
import type { CSVColumn } from "../lib/csv";
import type { LayoutSeed } from "../lib/tableLayouts";
import type { DataTableLineExport, ExportCell, ExportFormat } from "./dataTableLineExport";

export interface Column<T, L = never> {
  key: string;
  label: string;
  exportLabel?: string;
  width?: string;
  align?: "left" | "right" | "center";
  className?: string;
  render: (row: T) => ReactNode;
  renderHeader?: () => ReactNode;
  getValue?: (row: T) => string | number | boolean | null | undefined;
  sortValue?: (row: T) => string | number | boolean | null | undefined;
  sortCompare?: (a: T, b: T) => number;
  filterType?: "date" | "number";
  dateValue?: (row: T) => string | null | undefined;
  numberValue?: (row: T) => number | null | undefined;
  searchValue?: (row: T) => string | null | undefined;
  exportValue?: (row: T) => ExportCell;
  lineValue?(row: T, line: L): ExportCell;
  exportFormat?: ExportFormat;
  getFilterValues?: (row: T) => (string | number | null | undefined)[];
  filterSeedValues?: readonly string[];
  filterCounts?: readonly (readonly [string, number])[];
  filterLabel?: (value: string) => string;
  alwaysVisible?: boolean;
  disableSort?: boolean;
  neverSort?: boolean;
  defaultHidden?: boolean;
  /**
   * @deprecated The funnel now shows on EVERY column that has `getValue`
   * (owner 2026-07-24: "所有list的headers都需要有filter功能"). This flag is
   * no longer the gate and is kept only so existing `filterable` call sites
   * keep compiling. To turn the funnel OFF for one column, use `disableFilter`.
   */
  filterable?: boolean;
  disableFilter?: boolean;
  group?: string;
  headerGroup?: string;
  total?: (rows: T[]) => ReactNode;
  description?: string;
}

export interface ColumnLayoutPreset {
  id: string;
  label: string;
  hint?: string;
  columns: string[];
  companyCode?: string;
  isDefault?: boolean;
}

export interface DataTableProps<T, L = never> {
  tableId?: string;
  onDisplayKeys?: (keys: string[]) => void;
  layoutFamily?: string;
  layoutSeedId?: string;
  persistFilters?: boolean;
  persistSort?: boolean;
  layoutPresets?: ColumnLayoutPreset[];
  documentLabel?: string;
  columns: Column<T, L>[];
  rows: T[] | null;
  loading?: boolean;
  error?: string | null;
  emptyLabel?: string;
  onRowClick?: (row: T) => void;
  onRowDoubleClick?: (row: T) => void;
  getRowKey: (row: T) => string | number;
  getRowClassName?: (row: T) => string | undefined;
  getRowStyle?: (row: T) => CSSProperties | undefined;
  initialRowLimit?: number;
  pageSize?: number;
  pageSizeOptions?: number[];
  onPageSizeChange?: (pageSize: number) => void;
  defaultSort?: (a: T, b: T) => number;
  onRowReorder?: (orderedKeys: string[]) => void;
  groupBanner?: boolean;
  legacyGridKey?: string;
  layoutSeeds?: LayoutSeed[];
  overlayHidden?: readonly string[];
  onUserAdjustColumns?: () => void;
  scrollToRow?: { key: string; nonce: number } | null;
  embedded?: boolean;
  exportName?: string;
  exportLabel?: string;
  onExport?: (columns: CSVColumn<T>[]) => void;
  exportLines?: DataTableLineExport<T, L>;
  exportXlsx?: boolean;
  toolbarExtra?: React.ReactNode;
  onColFiltersChange?: (colFilters: Record<string, string[]>) => void;
  onImport?: (file: File) => void;
  caption?: string;
  udfTable?: string;
  udfTableLabel?: string;
  search?: {
    value: string;
    onChange: (next: string) => void;
    placeholder?: string;
    searching?: boolean;
    searchingLabel?: string;
    countPending?: boolean;
    scope?: "server" | "loaded";
    totalRecords?: number;
    loadedLimit?: number;
    debounceMs?: number;
  };
  clientSearch?: {
    placeholder?: string;
    loadedLimit?: number;
  };
  focusSearchNonce?: number;
  resetFilters?: {
    active: boolean;
    onReset: () => void;
    label?: string;
  };
  serverSort?: boolean;
  onSortChange?: (sort: { key: string; dir: "asc" | "desc" } | null) => void;
  mobileCard?: {
    primary?: string;
    cells?: string[];
    layout?: "stack" | "grid-2";
    hideLabels?: boolean;
    labels?: "side" | "top";
    badge?: string;
    subtitle?: string;
  };
  expandable?: {
    render: (row: T) => ReactNode;
    rowKey?: (row: T) => string;
    expandedIds?: Set<string>;
    onExpandedChange?: (next: Set<string>) => void;
  };
  onFilteredRowsChange?: (rows: T[]) => void;
  selection?: {
    selectedIds: Set<string>;
    onToggle: (id: string) => void;
    onToggleAll: (keys: string[], allSelected: boolean) => void;
    isDisabled?: (id: string) => boolean;
    toggleOnRowClick?: boolean;
    rowLabel?: (row: T) => string;
  };
  contextMenu?: (
    row: T
  ) => Array<{
    label: string;
    onClick: () => void;
    danger?: boolean;
    divider?: boolean;
  }>;
  groupBy?: {
    key: string;
    label?: (val: string) => string;
  };
  fixedColumnWidths?: boolean;
  lockedLayout?: boolean;
  frozenColumns?: readonly string[];
}

export type SortDir = "asc" | "desc";
export interface SortState {
  key: string;
  dir: SortDir;
}
