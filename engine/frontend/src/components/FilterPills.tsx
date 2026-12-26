import { cn } from "../lib/utils";

interface Pill<T extends string> {
  value: T;
  label: string;
  /**
   * Optional count badge after the label. CALLER-SUPPLIED, deliberately: on a
   * client-filtered list (Amendments — the whole ≤500-row population is
   * loaded) counting the loaded rows is honest, but on a server-filtered /
   * paginated list the loaded page is NOT the population — pass the backend's
   * status-counts aggregate (the `statusCounts` shape the GRN/SO/DO/PI/SI
   * list endpoints already return), never a count of what happens to be
   * loaded.
   */
  count?: number;
  /**
   * Optional money in this state, in sen, shown after the count as "· RM 15,631"
   * (TODO item 5, Hookka 5aff2b333). Server-aggregated over the SAME rows as the
   * count. Left out (or 0) shows nothing: callers leave it off Cancelled and any
   * state whose documents carry no price, so no tab reads "RM 0".
   */
  moneySen?: number;
}

/** Whole ringgit for a tab: the cents add noise at a glance. */
export const pillMoney = (sen: number): string => `RM ${Math.round(sen / 100).toLocaleString("en-MY")}`;

interface Props<T extends string> {
  options: Pill<T>[];
  value: T;
  onChange: (v: T) => void;
}

/**
 * In-page filter chip group. Visually paired with <TabStrip/> — both
 * use brass as the active colour, but FilterPills stays compact and
 * self-contained (rounded slab) so it reads as "filter the current
 * view" while TabStrip reads as "switch views".
 *
 * Labels show as the caller spells them (sentence case, from
 * status-pill.ts for a status): a tab in capitals read as a raw status
 * code ("DRAFT 2 SENT 0"), experience walk 26 Dec 2026.
 */
export function FilterPills<T extends string>({ options, value, onChange }: Props<T>) {
  return (
    // Outer track is the visible "slab"; the inner scroller is what
    // actually owns the buttons. When the option set is short the
    // group stays inline-sized; when it overflows (long label set on
    // a phone) it scrolls horizontally inside the slab without
    // bleeding into the layout. max-w-full prevents the inline-flex
    // from forcing parent width.
    <div className="dc-glass inline-block max-w-full overflow-hidden rounded-md border border-border bg-surface shadow-stone align-middle">
      <div
        className={cn(
          "no-scrollbar flex items-center gap-0.5 overflow-x-auto p-1",
          "[&>*]:shrink-0"
        )}
      >
        {options.map((opt) => {
          const active = opt.value === value;
          return (
            <button
              key={opt.value}
              onClick={() => onChange(opt.value)}
              className={cn(
                "whitespace-nowrap rounded px-3.5 py-1.5 text-[11px] font-semibold transition-all duration-150 max-sm:min-h-11",
                active
                  ? "bg-primary text-white shadow-sm"
                  : "text-ink-secondary hover:bg-primary-soft hover:text-primary"
              )}
            >
              {opt.label}
              {typeof opt.count === "number" && (
                <span
                  className={cn(
                    "ml-1.5 inline-block rounded-full px-1.5 py-px text-[10px] font-bold tabular-nums align-middle",
                    active ? "bg-white/20 text-white" : "bg-bg text-ink-muted"
                  )}
                >
                  {opt.count}
                </span>
              )}
              {typeof opt.moneySen === "number" && opt.moneySen !== 0 && (
                <span className={cn("ml-1.5 font-money tabular-nums", active ? "text-white/85" : "text-ink-muted")}>
                  · {pillMoney(opt.moneySen)}
                </span>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}
/* cache-rotate 2026-07-31: see StatusDot.tsx — same edge-poisoned-URL
   incident; comment rotates this chunk's hash to a clean URL. */
