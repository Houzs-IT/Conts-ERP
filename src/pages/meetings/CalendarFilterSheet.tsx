import type { ReactNode } from "react";
import { X } from "lucide-react";
import { DialogFrame } from "./kit";

type CalendarFilterSheetProps = {
  isShown: boolean;
  onClose: () => void;
  query: string;
  onQueryChange: (value: string) => void;
  children: ReactNode;
};

export function CalendarFilterSheet({ isShown, onClose, query, onQueryChange, children }: CalendarFilterSheetProps) {
  if (!isShown) return null;
  return (
    <DialogFrame label="Calendar filters" onClose={onClose} dirty={false} initialFocus="panel"
      className="fixed inset-0 z-50 flex items-end justify-center bg-[var(--color-surface-scrim)] lg:hidden"
      panelClassName="relative flex max-h-[85dvh] w-full flex-col gap-3.5 overflow-auto overscroll-contain rounded-t-2xl bg-card p-4 pt-2 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-2xl motion-safe:animate-[sheet-in_220ms_ease-out]">
      <span className="mx-auto mb-1 h-1 w-10 rounded-full bg-line" aria-hidden="true" />
      <div className="flex items-center justify-between">
        <h2 className="text-heading font-semibold text-ink">Filters</h2>
        <button type="button" aria-label="Close filters" className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-full text-ink-2 hover:bg-muted" onClick={onClose}><X size={20} /></button>
      </div>
      <input aria-label="Search meetings" placeholder="Search meetings" className="h-11 w-full flex-none rounded-full border border-line bg-muted px-4 text-heading sm:hidden" value={query} onChange={(event) => onQueryChange(event.target.value)} />
      {children}
    </DialogFrame>
  );
}
