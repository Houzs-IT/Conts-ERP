import { useEffect } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { cn } from "../lib/utils";

const DEFAULT_PER_PAGE = [25, 50, 100];

interface Props {
  page: number;
  pageSize: number;
  total: number;
  onPageChange: (page: number) => void;
  onPageSizeChange?: (size: number) => void;
  perPageOptions?: number[];
  allSize?: number;
  noun?: string;
}

export function ListPager({
  page,
  pageSize,
  total,
  onPageChange,
  onPageSizeChange,
  perPageOptions = DEFAULT_PER_PAGE,
  allSize,
}: Props) {
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const lastPageIndex = totalPages - 1;
  useEffect(() => {
    if (total > 0 && page > lastPageIndex) onPageChange(lastPageIndex);
  }, [total, page, lastPageIndex, onPageChange]);
  const start = total === 0 ? 0 : page * pageSize + 1;
  const end = Math.min((page + 1) * pageSize, total);
  const current = Math.min(page + 1, totalPages);

  return (
    <div className="mt-4 flex flex-wrap items-center gap-3 text-[11px] font-medium text-ink-secondary">
      <div className="flex flex-wrap items-center gap-3">
        <div className="flex items-center gap-1.5">
          <span className="font-mono text-ink">
            {start.toLocaleString()}–{end.toLocaleString()}
          </span>
          <span className="text-ink-muted">of</span>
          <span className="font-mono text-ink">{total.toLocaleString()}</span>
        </div>
        {onPageSizeChange && (
          <div className="flex items-center gap-1.5">
            <span className="hidden text-[10px] font-semibold uppercase tracking-wider text-ink-muted sm:inline">
              Show
            </span>
            <select
              value={pageSize}
              onChange={(e) => onPageSizeChange(Number(e.target.value))}
              aria-label="Rows per page"
              className="h-8 cursor-pointer rounded-md border border-border bg-surface pl-2 pr-6 text-[11px] font-semibold text-ink outline-none transition-colors hover:border-accent/50 focus:border-primary focus:ring-2 focus:ring-primary/20 sm:h-7"
            >
              {perPageOptions.map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
              {allSize != null && !perPageOptions.includes(allSize) && <option value={allSize}>All</option>}
            </select>
            <span className="hidden text-[10px] font-semibold uppercase tracking-wider text-ink-muted sm:inline">
              per page
            </span>
          </div>
        )}
      </div>
      <div className="flex items-center gap-1 sm:ml-1">
        <button
          type="button"
          disabled={page <= 0}
          onClick={() => onPageChange(page - 1)}
          aria-label="Previous page"
          className={cn(
            "flex h-11 w-11 items-center justify-center rounded-md border border-border bg-surface transition-colors sm:h-7 sm:w-7",
            page <= 0
              ? "text-ink-muted opacity-40"
              : "hover:border-accent/40 hover:bg-accent-soft/50 hover:text-accent",
          )}
        >
          <ChevronLeft size={14} />
        </button>
        <span className="px-3 font-mono text-[11px] text-ink">
          {current} <span className="text-ink-muted">/</span> {totalPages}
        </span>
        <button
          type="button"
          disabled={current >= totalPages}
          onClick={() => onPageChange(page + 1)}
          aria-label="Next page"
          className={cn(
            "flex h-11 w-11 items-center justify-center rounded-md border border-border bg-surface transition-colors sm:h-7 sm:w-7",
            current >= totalPages
              ? "text-ink-muted opacity-40"
              : "hover:border-accent/40 hover:bg-accent-soft/50 hover:text-accent",
          )}
        >
          <ChevronRight size={14} />
        </button>
      </div>
    </div>
  );
}
