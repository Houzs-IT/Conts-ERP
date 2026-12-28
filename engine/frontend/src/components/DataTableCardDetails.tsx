import { ChevronRight } from "lucide-react";
import { cn } from "../lib/utils";
import type { DataTableProps } from "./dataTableTypes";

/** A phone card's answer to the table's row arrow. */
export function DataTableCardDetails<T>({ row, expandable, open, onToggle }: {
  row: T;
  expandable: NonNullable<DataTableProps<T>["expandable"]>;
  open: boolean;
  onToggle: () => void;
}) {
  return (
    <div onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
      <button
        type="button"
        aria-expanded={open}
        onClick={onToggle}
        className="flex min-h-[44px] w-full items-center justify-center gap-1.5 border-t border-border-subtle text-[13px] font-semibold text-primary"
      >
        <ChevronRight size={15} className={cn("transition-transform", open && "rotate-90")} aria-hidden />
        {open ? "Hide items" : "Show items"}
      </button>
      {open && (
        <div className="overflow-x-auto border-t border-border-subtle bg-surface-dim/30 p-2 text-[13px] text-ink">
          {expandable.render(row)}
        </div>
      )}
    </div>
  );
}
