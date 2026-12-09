// The few pieces the Meetings page needs from the app, kept in one file so the other page files stay copies of the
// Houzs IT Hub's (frontend/src/pages/meetings), which it shares with Houzs ERP and Hookka ERP:
//   TabStrip  - The Conts' own sub-tabs (TabBar, gold underline).
//   DialogFrame - The Conts' dialog behaviour (focus trap, Escape, backdrop), used for the phone filter sheet.
//   DateField, TimeField, NumberInput - The Conts' inputs (src/components/inputs), never a raw <input type="date|time|number">.
//   api, openLoadedTab - kit-api.ts, calls to the /api/meetings relay.
import { useCallback, useSyncExternalStore, type ReactNode } from "react";
import { X } from "lucide-react";
import { TabBar } from "../../components/TabBar";
import { DateField as ContsDateField, TimeField as ContsTimeField, NumberInput } from "../../components/inputs";
import { cx } from "../../lib/design-tokens";
import { refreshMeetingsUnread } from "../../lib/meetingsUnread";

export { NumberInput };
export { DialogFrame } from "../../components/Modal";
export { api, openLoadedTab } from "./kit-api";

export const cn = cx;

export const errorText = (error: unknown, fallback?: string): string => (error instanceof Error ? error.message : fallback ?? String(error));

// Tailwind's sm and lg breakpoints, for code that has to know the layout in JS.
export const PHONE_QUERY = "(max-width: 639px)"; // ds-allow-hardcode
const DESKTOP_QUERY = "(min-width: 1024px)"; // ds-allow-hardcode

export function useMediaQuery(query: string): boolean {
  const subscribe = useCallback((onChange: () => void) => {
    const mediaQueryList = window.matchMedia(query);
    mediaQueryList.addEventListener("change", onChange);
    return () => mediaQueryList.removeEventListener("change", onChange);
  }, [query]);
  return useSyncExternalStore(subscribe, () => window.matchMedia(query).matches, () => false);
}

export const useIsDesktop = (): boolean => useMediaQuery(DESKTOP_QUERY);

export const prefersReducedMotion = (): boolean => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

export const useRefreshMeetingsUnread = (): (() => void) => refreshMeetingsUnread;

const text = (node: ReactNode): string => (typeof node === "string" || typeof node === "number" ? String(node) : "");

export function TabStrip<T extends string>(props: { value: T; onChange: (value: T) => void; options: { value: T; label: ReactNode }[]; className?: string }) {
  return (
    <div className={props.className}>
      <TabBar id="meetings" label="Meetings pages" tabs={props.options.map((option) => ({ key: option.value, label: text(option.label) }))} value={props.value} onChange={props.onChange} />
    </div>
  );
}

export function DateField(props: { value: string; onChange: (value: string) => void; fullWidth?: boolean; min?: string; "aria-label"?: string }) {
  return <ContsDateField value={props.value} onChange={props.onChange} min={props.min} aria-label={props["aria-label"]} style={props.fullWidth ? { width: "100%" } : undefined} />;
}

export function TimeField(props: { value: string; onChange: (value: string) => void; "aria-label"?: string }) {
  return <ContsTimeField value={props.value} onChange={props.onChange} aria-label={props["aria-label"]} />;
}

export function RemovableChip({ label, removeLabel, onRemove, className }: { label: ReactNode; removeLabel: string; onRemove: () => void; className?: string }) {
  return (
    <span className={cn("inline-flex h-7 items-center gap-1 rounded-full bg-primary-soft pl-2.5 pr-1 text-meta text-primary-ink", className)}>
      {label}
      <button type="button" aria-label={removeLabel} className="tap inline-flex items-center justify-center rounded-full p-0.5" onClick={onRemove}><X size={13} /></button>
    </span>
  );
}
