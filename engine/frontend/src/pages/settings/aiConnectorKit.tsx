import type { ReactNode } from "react";

/* Conts: the pieces every card on Settings > AI Connector shares (one page layout for every system, owner 14 Dec 2026). */

/** One switch row from GET /api/settings/ai-connector -> actions.list. */
export interface ActionSwitch {
  key: string;
  label: string;
  name: string;
  changes: string;
  needs: string;
  isHighRisk: boolean;
  enabled: boolean;
}
export interface ActionsState {
  enabled: boolean;
  perDay: number;
  perDayHigh: number;
  confirmMinutes: number;
  list: ActionSwitch[];
}

export const MAIN_SWITCH = "mcp.write.enabled";
export const SETTINGS_PATH = "/api/settings/ai-connector";

/** A card: title and one-line sub in a header with a bottom border, an optional right slot, then its body. */
export function Section({ title, sub, right, children, id }: { title: ReactNode; sub?: string; right?: ReactNode; children?: ReactNode; id?: string }) {
  return (
    <section id={id} className="overflow-hidden rounded-md border border-border bg-surface shadow-stone">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border px-4 py-3 sm:px-5">
        <div className="min-w-0 flex-[1_1_320px]">
          <h2 className="text-[13px] font-semibold text-ink">{title}</h2>
          {sub && <p className="mt-0.5 text-[11px] text-ink-muted">{sub}</p>}
        </div>
        {right}
      </div>
      {children}
    </section>
  );
}

export const Empty = ({ children }: { children: ReactNode }) => <p className="px-4 py-3 text-[12px] text-ink-muted sm:px-5">{children}</p>;

/** role="switch" so screen readers say on / off; the 40px tall button keeps the tap target big enough on phones. */
export function Switch({ label, checked, disabled, onChange }: { label: string; checked: boolean; disabled: boolean; onChange: (checked: boolean) => void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className="inline-flex h-10 shrink-0 items-center disabled:opacity-50"
    >
      <span className={`relative h-6 w-11 rounded-full transition-colors ${checked ? "bg-primary" : "bg-border-strong"}`}>
        <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-surface shadow transition-all ${checked ? "left-[22px]" : "left-0.5"}`} />
      </span>
    </button>
  );
}

export const errorText = (e: unknown) => (e instanceof Error && e.message ? e.message : "Something went wrong. Please try again.");
