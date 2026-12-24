import { Pin, PinOff } from "lucide-react";

export function keysThrough(columns: readonly { key: string; alwaysVisible?: boolean }[], key: string): string[] {
  const at = columns.findIndex((c) => c.key === key);
  return at < 0 ? [] : columns.slice(0, at + 1).filter((c) => !c.alwaysVisible).map((c) => c.key);
}

export function DataTableFreezeItems({ className, anyFrozen, onFreezeUpTo, onUnfreezeAll }: {
  className: string;
  anyFrozen: boolean;
  onFreezeUpTo: () => void;
  onUnfreezeAll: () => void;
}) {
  return (
    <>
      <button type="button" className={className} onClick={onFreezeUpTo}>
        <Pin size={13} className="shrink-0 text-ink-muted" />
        Freeze up to here
      </button>
      {anyFrozen && (
        <button type="button" className={className} onClick={onUnfreezeAll}>
          <PinOff size={13} className="shrink-0 text-ink-muted" />
          Unfreeze all
        </button>
      )}
    </>
  );
}
