import { cn } from "../lib/utils";

export interface TabOption<V extends string> {
  value: V;
  label: string;
  show?: boolean;
  count?: number;
}

interface Props<V extends string> {
  value: V;
  onChange: (next: V) => void;
  options: TabOption<V>[];
  className?: string;
}

export function TabStrip<V extends string>({
  value,
  onChange,
  options,
  className,
}: Props<V>) {
  const visible = options.filter((o) => o.show !== false);
  return (
    <div
      className={cn(
        "mb-4 w-fit max-w-full rounded-lg border border-border bg-surface px-1",
        className
      )}
    >
      <div
        className={cn(
          "no-scrollbar flex items-center gap-1 overflow-x-auto",
          "[&>*]:shrink-0"
        )}
      >
        {visible.map((t) => {
          const active = t.value === value;
          return (
            <button
              key={t.value}
              onClick={() => onChange(t.value)}
              className={cn(
                "relative -mb-px flex items-center gap-2 whitespace-nowrap border-b-2 px-4 py-2.5 text-[12px] font-semibold transition-colors",
                active
                  ? "border-primary text-primary"
                  : "border-transparent text-ink-secondary hover:text-ink"
              )}
            >
              {t.label}
              {t.count != null && t.count > 0 && (
                <span
                  className={cn(
                    "box-border inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-full border px-[5px] text-[11px] font-semibold tabular-nums",
                    active
                      ? "border-primary bg-primary text-white"
                      : "border-ink-muted bg-transparent text-ink-secondary"
                  )}
                >
                  {t.count}
                </span>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}
