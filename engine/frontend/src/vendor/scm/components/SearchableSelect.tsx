import { useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useAnchoredPanel, anchoredPanelStyle } from "../../../lib/anchoredPanel";

export type SearchableSelectOption = { value: string; label: string };

const OPTION_PAGE = 60;

export function nextOptionWindow(current: number, total: number, step = OPTION_PAGE): number {
  if (total <= 0) return 0;
  const safeCurrent = Math.max(0, Math.floor(current));
  const safeStep = Math.max(1, Math.floor(step));
  return Math.min(total, safeCurrent + safeStep);
}

export function SearchableSelect({
  value,
  onChange,
  options,
  disabled = false,
  placeholder = "Select…",
  className,
  invalid = false,
  ariaLabel,
  title,
  clearable = false,
  onSearchChange,
  searching = false,
}: {
  value: string;
  onChange: (value: string) => void;
  options: SearchableSelectOption[];
  disabled?: boolean;
  placeholder?: string;
  className?: string;
  invalid?: boolean;
  ariaLabel?: string;
  title?: string;
  clearable?: boolean;
  onSearchChange?: (term: string) => void;
  searching?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [hasTypedSearch, setHasTypedSearch] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const menuPos = useAnchoredPanel(wrapRef, open && !disabled, 280);

  const selectedLabel = useMemo(
    () => options.find((o) => o.value === value)?.label ?? "",
    [options, value],
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q || !hasTypedSearch || onSearchChange) return options;
    return options.filter(
      (o) => o.label.toLowerCase().includes(q) || o.value.toLowerCase().includes(q),
    );
  }, [options, search, hasTypedSearch, onSearchChange]);

  const [shown, setShown] = useState(OPTION_PAGE);
  const windowKey = `${open ? "o" : "c"}:${search}`;
  const [lastWindowKey, setLastWindowKey] = useState(windowKey);
  if (windowKey !== lastWindowKey) {
    setLastWindowKey(windowKey);
    setShown(OPTION_PAGE);
  }
  const visible = filtered.length > shown ? filtered.slice(0, shown) : filtered;
  const hiddenCount = filtered.length - visible.length;

  return (
    <div ref={wrapRef} style={{ position: "relative" }}>
      <input
        className={className}
        aria-label={ariaLabel}
        value={open ? search : selectedLabel}
        placeholder={open && onSearchChange && selectedLabel ? selectedLabel : selectedLabel ? undefined : placeholder}
        disabled={disabled}
        onFocus={(e) => {
          setOpen(true);
          setSearch(onSearchChange ? "" : (selectedLabel ?? ""));
          setHasTypedSearch(false);
          onSearchChange?.("");
          e.currentTarget.select();
        }}
        onBlur={() => {
          if (clearable && open && !onSearchChange && value && !search.trim()) onChange("");
          setTimeout(() => setOpen(false), 150);
        }}
        onChange={(e) => {
          setSearch(e.target.value);
          setHasTypedSearch(true);
          onSearchChange?.(e.target.value);
          setOpen(true);
        }}
        title={title ?? (selectedLabel || undefined)}
        style={invalid && !disabled ? { borderColor: "var(--c-festive-b, #B8331F)" } : undefined}
      />
      {open && !disabled && menuPos &&
        createPortal(
          <ul
            style={{
              ...anchoredPanelStyle(menuPos),
              overflowY: "auto",
              margin: 0,
              padding: 4,
              listStyle: "none",
              background: "var(--c-paper, #fff)",
              border: "1px solid var(--line, #dcdcd2)",
              borderRadius: 8,
              boxShadow: "0 10px 28px rgba(17, 20, 15, 0.14)",
            }}
            onScroll={(e) => {
              if (hiddenCount === 0) return;
              const el = e.currentTarget;
              if (el.scrollHeight - el.scrollTop - el.clientHeight < 160) {
                setShown((s) => nextOptionWindow(s, filtered.length));
              }
            }}
          >
            {filtered.length > 0 ? (
              visible.map((o) => {
                const isSel = o.value === value;
                return (
                  <li
                    key={o.value}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      onChange(o.value);
                      setSearch("");
                      setOpen(false);
                    }}
                    style={{
                      padding: "6px 10px",
                      borderRadius: 6,
                      cursor: "pointer",
                      fontSize: "var(--fs-13, 13px)",
                      color: "var(--c-ink, #1a1a1a)",
                      background: isSel ? "var(--c-cream, #f3f0e9)" : "transparent",
                      whiteSpace: "nowrap",
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                    }}
                    onMouseEnter={(e) => {
                      (e.currentTarget as HTMLElement).style.background = "var(--c-cream, #f3f0e9)";
                    }}
                    onMouseLeave={(e) => {
                      (e.currentTarget as HTMLElement).style.background = isSel
                        ? "var(--c-cream, #f3f0e9)"
                        : "transparent";
                    }}
                  >
                    {o.label}
                  </li>
                );
              })
            ) : (
              <li style={{ padding: "6px 10px", color: "var(--fg-muted, #888)", fontSize: "var(--fs-13, 13px)" }}>
                {searching ? "Searching…" : <>No match{search.trim() ? ` for "${search.trim()}"` : ""}.</>}
              </li>
            )}
            {hiddenCount > 0 && (
              <li
                aria-live="polite"
                style={{
                  padding: "6px 10px",
                  color: "var(--fg-muted, #888)",
                  fontSize: "var(--fs-12, 12px)",
                  borderTop: "1px solid var(--line, #dcdcd2)",
                  marginTop: 2,
                }}
              >
                {hiddenCount} more — keep scrolling, or type to narrow.
              </li>
            )}
          </ul>,
          document.body,
        )}
    </div>
  );
}
