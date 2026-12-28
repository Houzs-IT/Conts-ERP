import type { ReactNode } from 'react';
import { ChevronDown, ChevronRight, Trash2 } from 'lucide-react';

const SMALL_ICON = { size: 14, strokeWidth: 1.75 } as const;

export const PO_LINE_CONTROL = 'h-11 text-xs md:h-8';
export const PO_LINE_REMARK_CONTROL = 'min-h-11 !py-2.5 text-xs sm:!py-[13px] md:min-h-8 md:!py-[7px]';
export const PO_LINE_IDENTITY_GRID = 'grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-12';
export const PO_LINE_PRICING_GRID = 'grid grid-cols-2 gap-2.5 lg:grid-cols-12';

export type PoLineSummary = {
  itemCode: string;
  description: string;
  qty: number;
  unitPriceLabel: string;
};

export const PoLineFieldLabel = ({ children }: { children: ReactNode }) => (
  <span className="text-[length:var(--fs-11)] font-semibold uppercase leading-tight tracking-wider text-ink-muted">{children}</span>
);

export const PoLineField = ({ label, className = '', children }: { label: ReactNode; className?: string; children: ReactNode }) => (
  <label className={`flex min-w-0 flex-col gap-1 ${className}`}>
    <PoLineFieldLabel>{label}</PoLineFieldLabel>
    {children}
  </label>
);

export const PoLineCategoryBadge = ({ label }: { label: string }) => (
  <span className="shrink-0 rounded-full bg-accent-soft px-2 py-0.5 text-[length:var(--fs-11)] font-bold tracking-wider text-accent-ink">
    {label}
  </span>
);

export const PoLineRemoveButton = ({ lineNumber, onRemove }: { lineNumber: number; onRemove: () => void }) => (
  <button
    type="button"
    onClick={onRemove}
    title="Remove line"
    aria-label={`Remove line ${lineNumber}`}
    className="inline-flex min-h-11 min-w-11 shrink-0 cursor-pointer items-center justify-center rounded-md bg-transparent text-err hover:bg-err-bg md:min-h-8 md:min-w-8"
  >
    <Trash2 size={16} strokeWidth={1.75} aria-hidden />
  </button>
);

const PoLineSummaryText = ({ summary }: { summary: PoLineSummary }) => (
  <span className="flex min-w-0 basis-full items-baseline gap-2 text-xs md:basis-auto md:flex-1">
    <span className="shrink-0 font-semibold text-ink" style={{ fontFamily: 'var(--font-mono)' }}>
      {summary.itemCode || 'No item'}
    </span>
    <span className="min-w-0 truncate text-ink-muted">{summary.description || 'No description'}</span>
    <span className="shrink-0 tabular-nums text-ink-secondary">
      {summary.qty} × {summary.unitPriceLabel}
    </span>
  </span>
);

export const PoLineHeader = ({
  lineNumber,
  isCollapsed,
  onToggleCollapsed,
  badges,
  summary,
  totalLabel,
  removeButton,
}: {
  lineNumber: number;
  isCollapsed: boolean;
  onToggleCollapsed: () => void;
  badges: ReactNode;
  summary: PoLineSummary;
  totalLabel: string;
  removeButton: ReactNode;
}) => (
  <div className={`flex items-center justify-between gap-2 px-3 py-2 ${isCollapsed ? '' : 'border-b border-border'}`}>
    <button
      type="button"
      onClick={onToggleCollapsed}
      aria-expanded={!isCollapsed}
      aria-label={isCollapsed
        ? `Line ${lineNumber}, ${summary.itemCode || 'no item'}. Expand to edit`
        : `Collapse line ${lineNumber}`}
      className="-ml-1 flex min-h-11 min-w-0 flex-1 cursor-pointer flex-wrap items-center gap-x-2 gap-y-0.5 bg-transparent pl-1 text-left md:min-h-8"
    >
      <span className="inline-flex shrink-0 items-center gap-1.5 text-xs font-bold tracking-wider text-ink-muted">
        {isCollapsed ? <ChevronRight {...SMALL_ICON} aria-hidden /> : <ChevronDown {...SMALL_ICON} aria-hidden />}
        LINE {lineNumber}
      </span>
      {badges}
      {isCollapsed && <PoLineSummaryText summary={summary} />}
    </button>
    <div className="flex shrink-0 items-center gap-2">
      <span className="text-sm font-semibold tabular-nums text-ink">{totalLabel}</span>
      {removeButton}
    </div>
  </div>
);

export const PoLineCardFrame = ({ header, children }: { header: ReactNode; children: ReactNode }) => (
  <div className="flex min-w-0 flex-col rounded-[var(--radius-lg)] border border-border bg-surface">
    {header}
    {children}
  </div>
);

export const PoLineCardBody = ({ children }: { children: ReactNode }) => (
  <div className="flex min-w-0 flex-col gap-2.5 p-3">{children}</div>
);
