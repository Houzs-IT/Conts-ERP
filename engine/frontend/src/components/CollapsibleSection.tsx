import { type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ChevronDown, ChevronRight } from 'lucide-react';

const PARAM = 'open';

export function useOpenSections(defaultOpen: string[] = []): {
  isOpen: (key: string) => boolean;
  toggle: (key: string) => void;
  ensureOpen: (key: string) => void;
  setAll: (keys: string[]) => void;
} {
  const [params, setParams] = useSearchParams();
  const raw = params.get(PARAM);
  const open = new Set(raw === null ? defaultOpen : raw.split(',').filter(Boolean));

  const write = (next: Set<string>) => {
    const p = new URLSearchParams(params);
    p.set(PARAM, [...next].join(','));
    setParams(p, { replace: true });
  };

  return {
    isOpen: (key) => open.has(key),
    toggle: (key) => {
      const next = new Set(open);
      if (next.has(key)) next.delete(key); else next.add(key);
      write(next);
    },
    ensureOpen: (key) => {
      if (open.has(key)) return;
      write(new Set(open).add(key));
    },
    setAll: (keys) => write(new Set(keys)),
  };
}

export const CollapsibleSection = ({ id, title, hint, count, open, onToggle, children }: {
  id: string;
  title: string;
  hint?: string;
  count?: ReactNode;
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
}) => (
  <section id={id} className="overflow-hidden rounded-lg border border-border bg-surface">
    <div className="flex items-center gap-2.5 px-4 py-3">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        aria-controls={`${id}-body`}
        className="flex flex-1 items-center gap-2.5 text-left transition-colors hover:text-primary"
      >
        <span className="text-ink-muted">
          {open ? <ChevronDown size={16} strokeWidth={1.75} /> : <ChevronRight size={16} strokeWidth={1.75} />}
        </span>
        <span className="font-display text-[12.5px] font-bold uppercase tracking-brand text-primary">{title}</span>
        {hint && <span className="hidden text-[11.5px] text-ink-muted sm:inline">{hint}</span>}
      </button>
      {count != null && <span className="shrink-0 text-[11.5px] text-ink-muted">{count}</span>}
    </div>
    {open && (
      <div id={`${id}-body`} className="border-t border-border px-4 py-4">
        {children}
      </div>
    )}
  </section>
);

export default CollapsibleSection;
