import { FilterX } from "lucide-react";
import { cn } from "../lib/utils";

export function ResetFiltersButton({
  active,
  onReset,
  className,
  label = "Reset",
}: {
  active: boolean;
  onReset: () => void;
  className?: string;
  label?: string;
}) {
  if (!active) return null;
  return (
    <button
      type="button"
      onClick={onReset}
      className={cn(
        "inline-flex items-center gap-1 rounded-md border border-border bg-surface px-2.5 py-1.5 text-[12px] font-medium text-ink-secondary transition-colors hover:border-accent/50 hover:text-accent",
        className
      )}
      title="Clear all filters and search"
    >
      <FilterX size={13} />
      {label}
    </button>
  );
}
