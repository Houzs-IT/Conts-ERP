import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

export type ComboOption = { value: string; label: string; group?: string };

const PANEL_MAX = 280;
const PANEL_MIN = 120;
const EDGE_GAP = 8;
const PANEL_MIN_W = 440;

type PanelPos = { up: boolean; maxH: number; left: number; width: number; top: number; bottom: number };

function measurePanel(input: HTMLElement): PanelPos {
  const r = input.getBoundingClientRect();
  const below = window.innerHeight - r.bottom - EDGE_GAP;
  const above = r.top - EDGE_GAP;
  const up = below < PANEL_MAX && above > below;
  const width = Math.min(Math.max(r.width, PANEL_MIN_W), window.innerWidth - EDGE_GAP * 2);
  return {
    up,
    maxH: Math.max(PANEL_MIN, Math.min(PANEL_MAX, up ? above : below)),
    left: Math.max(EDGE_GAP, Math.min(r.left, window.innerWidth - width - EDGE_GAP)),
    width,
    top: r.top,
    bottom: r.bottom,
  };
}

export function SearchCombo({
  options,
  value,
  onChange,
  className,
  fill = false,
  placeholder = '— type to search —',
  disabled,
  id,
  'aria-label': ariaLabel,
}: {
  options: ComboOption[];
  value: string;
  onChange: (value: string) => void;
  className?: string;
  fill?: boolean;
  placeholder?: string;
  disabled?: boolean;
  id?: string;
  'aria-label'?: string;
}) {
  const chosen = useMemo(() => options.find((o) => o.value === value) ?? null, [options, value]);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState<string | null>(null);
  const [highlight, setHighlight] = useState(0);
  const wrapRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const [pos, setPos] = useState<PanelPos | null>(null);
  useLayoutEffect(() => {
    if (!open) { setPos(null); return; }
    const el = inputRef.current;
    if (!el) return;
    const update = () => { setPos(measurePanel(el)); };
    update();
    window.addEventListener('scroll', update, true);
    window.addEventListener('resize', update);
    return () => {
      window.removeEventListener('scroll', update, true);
      window.removeEventListener('resize', update);
    };
  }, [open]);

  const shown = query ?? chosen?.label ?? '';

  const hits = useMemo(() => {
    const q = (query ?? '').trim().toLowerCase();
    if (!q) return options;
    const tokens = q.split(/\s+/);
    return options.filter((o) => {
      const hay = o.label.toLowerCase();
      return tokens.every((t) => hay.includes(t));
    });
  }, [options, query]);

  useEffect(() => { setHighlight(0); }, [query, open]);

  const listRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const el = listRef.current?.querySelector<HTMLElement>(`[data-hit="${highlight}"]`);
    if (el && typeof el.scrollIntoView === 'function') el.scrollIntoView({ block: 'nearest' });
  }, [highlight, open]);

  const close = (restore: boolean) => {
    setOpen(false);
    if (restore) setQuery(null);
  };
  const pick = (v: string) => {
    onChange(v);
    setQuery(null);
    setOpen(false);
  };

  const rows = useMemo(() => {
    const out: Array<{ t: 'head'; label: string } | { t: 'opt'; o: ComboOption; i: number }> = [];
    let lastGroup: string | undefined;
    hits.forEach((o, i) => {
      if (o.group && o.group !== lastGroup) { out.push({ t: 'head', label: o.group }); lastGroup = o.group; }
      out.push({ t: 'opt', o, i });
    });
    return out;
  }, [hits]);

  return (
    <div
      ref={wrapRef}
      style={{ position: 'relative', ...(fill ? { display: 'block', width: '100%' } : {}) }}
      onBlur={(e) => {
        if (!wrapRef.current?.contains(e.relatedTarget as Node | null)) close(true);
      }}
    >
      <input
        ref={inputRef}
        id={id}
        type="text"
        role="combobox"
        aria-expanded={open}
        aria-label={ariaLabel}
        autoComplete="off"
        className={className}
        style={fill ? { width: '100%' } : undefined}
        title={chosen?.label}
        placeholder={placeholder}
        disabled={disabled}
        value={shown}
        onFocus={(e) => { setOpen(true); e.target.select(); }}
        onChange={(e) => { setQuery(e.target.value); setOpen(true); }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            if (!open) { setOpen(true); setHighlight(0); }
            else setHighlight((h) => Math.min(h + 1, hits.length - 1));
          }
          else if (e.key === 'ArrowUp') { e.preventDefault(); setHighlight((h) => Math.max(h - 1, 0)); }
          else if (e.key === 'Enter') { if (open && hits[highlight]) { e.preventDefault(); pick(hits[highlight].value); } }
          else if (e.key === 'Escape') { close(true); }
        }}
      />
      {open && !disabled && pos && createPortal(
        <div
          ref={listRef}
          role="listbox"
          onMouseDown={(e) => { e.preventDefault(); }}
          style={{
            position: 'fixed', zIndex: 1000, left: pos.left, width: pos.width,
            ...(pos.up
              ? { bottom: window.innerHeight - pos.top + 2 }
              : { top: pos.bottom + 2 }),
            maxHeight: pos.maxH, overflowY: 'auto',
            background: 'var(--c-paper, #fff)', border: '1px solid var(--line, rgba(34,31,32,0.2))',
            borderRadius: 'var(--radius-md, 8px)', boxShadow: '0 8px 24px rgba(0,0,0,0.12)',
            fontSize: 'var(--fs-13)',
          }}
        >
          {rows.length === 0 && (
            <div style={{ padding: '8px 12px', color: 'var(--fg-muted, #777)' }}>No account matches &ldquo;{query}&rdquo;</div>
          )}
          {rows.map((r) => r.t === 'head' ? (
            <div key={`h-${r.label}`} style={{ padding: '6px 12px 2px', fontSize: 'var(--fs-11)', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.06em', color: 'var(--fg-muted, #777)' }}>
              {r.label}
            </div>
          ) : (
            <div
              key={r.o.value}
              role="option"
              data-hit={r.i}
              aria-selected={r.o.value === value}
              onMouseDown={(e) => { e.preventDefault(); pick(r.o.value); }}
              onMouseEnter={() => setHighlight(r.i)}
              title={r.o.label}
              style={{
                padding: '6px 12px', cursor: 'pointer',
                whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
                background: r.i === highlight ? 'var(--c-cream, #f5f1ea)' : 'transparent',
                fontWeight: r.o.value === value ? 600 : 400,
              }}
            >
              {r.o.label}
            </div>
          ))}
        </div>,
        document.body,
      )}
    </div>
  );
}
