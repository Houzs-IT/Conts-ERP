import type { ReactNode } from "react";
import { cn } from "../lib/utils";

interface Props {
  label: string;
  value: ReactNode;
  subtitle?: ReactNode;
  tone?: "default" | "success" | "warning" | "error";
  onClick?: () => void;
  active?: boolean;
  rail?: string;
  /**
   * The number is NOT KNOWN YET (first load, or a search/filter whose results
   * have not come back). Renders an explicit unknown marker instead of `value`.
   *
   * This exists because an aggregate computed from an empty-because-unloaded row
   * set is a real-looking zero: "Inventory Value RM 0.00" mid-search reads as a
   * fact, and an operator will act on it. A figure the app cannot vouch for must
   * never be rendered as a figure — least of all a money one.
   */
  pending?: boolean;
  failed?: boolean;
  onRetry?: () => void;
  compact?: boolean;
}

export function StatCard({ label, value, subtitle, tone = "default", onClick, active, rail, pending: pendingProp, failed, onRetry, compact }: Props) {
  const pending = pendingProp || failed;
  const clickable = failed ? undefined : onClick;
  const Tag = clickable ? "button" : "div";
  return (
    <Tag
      onClick={clickable}
      type={clickable ? "button" : undefined}
      aria-pressed={clickable ? !!active : undefined}
      className={cn(
        "dc-glass group relative h-full overflow-hidden rounded-lg border border-border bg-surface text-left shadow-stone transition-all duration-200 hover:-translate-y-px hover:shadow-slab",
        compact ? "min-w-36 flex-1 px-3 py-2.5 sm:min-w-44 sm:flex-none sm:px-4" : "px-4 py-4 sm:px-5 sm:py-5",
        clickable &&
          "cursor-pointer hover:border-primary/40 focus:outline-none focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-primary/30",
        active && "border-primary/60 bg-primary-soft/50 ring-1 ring-primary/30"
      )}
    >
      {rail && (
        <span className={cn("pointer-events-none absolute left-0 top-0 h-full w-1 rounded-l-lg", rail)} />
      )}

      <span
        className={cn(
          "pointer-events-none absolute left-0 top-0 h-px w-full bg-gradient-to-r from-transparent to-transparent transition-opacity duration-300 group-hover:via-accent",
          active ? "via-accent" : "via-accent/40"
        )}
      />

      <div className={compact ? "text-[11.5px] font-medium text-ink-muted" : "text-[10px] font-semibold uppercase tracking-brand text-ink-muted"}>
        {label}
      </div>
      <div
        className={cn(
          "font-display font-extrabold leading-none tracking-tight",
          compact ? "mt-1.5 text-[17px]" : "mt-2 text-[22px] sm:mt-3 sm:text-[26px]",
          pending && "text-ink-muted",
          !pending && tone === "default" && "text-ink",
          !pending && tone === "success" && "text-synced",
          !pending && tone === "warning" && "text-warning-text",
          !pending && tone === "error" && "text-err"
        )}
        aria-busy={pending || undefined}
        data-pending={pending ? "true" : undefined}
      >
        {pending ? <span title={failed ? "Could not load" : "Not loaded yet"}>&mdash;</span> : value}
      </div>
      {failed ? (
        <div role="alert" className="mt-2 flex flex-wrap items-center gap-x-2 text-[11px] font-medium text-err">
          <span>Couldn't load</span>
          {onRetry && (
            <button type="button" onClick={onRetry} className="font-semibold text-primary underline-offset-2 hover:underline">
              Retry
            </button>
          )}
        </div>
      ) : subtitle && (
        <div className={cn("text-[11px] font-medium text-ink-secondary", compact ? "mt-1" : "mt-2")}>
          {pending ? "Loading…" : subtitle}
        </div>
      )}
    </Tag>
  );
}
