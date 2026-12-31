// SearchableSelect — a drop-in, type-to-filter replacement for a native
// <select> (owner 2026-07-27, "全部下拉的 option 都要加上搜索功能"). Built for the
// PO editor's long option lists (Fabrics has dozens of rows) but generic: it
// takes the SAME { value, label } options the <select> rendered and filters
// them client-side, so no server plumbing and identical write semantics
// (onChange(value) === the old onChange(e.target.value)).
//
// Behaviour, matching this codebase's proven pickers (SoLineCard's fabric
// combobox): the menu is body-portalled so it escapes a card's overflow clip
// and is pinned under the input on scroll/resize; the SELECTED label always
// shows when closed (a saved value never blanks); an empty search shows every
// option, so a short list still just opens-and-picks.

import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useAnchoredPanel, anchoredPanelStyle } from "../../../lib/anchoredPanel";
import styles from "./SearchableSelect.module.css";

export type SearchableSelectOption = { value: string; label: string };

/**
 * How many options reach the DOM at once. The menu is 280px tall — about ten
 * visible rows — so rendering the whole list builds thousands of pixels of <li>
 * inside it and rebuilds them on every keystroke. One page, extended on scroll.
 *
 * HOOKKA measured the identical component on their prod (2026-08-01): opening a
 * 360-option product picker cost a 1,383ms main-thread task and took the DOM
 * from 906 to 2,354 nodes, with another 1,024ms on the next keystroke.
 */
const OPTION_PAGE = 60;

/** Extend the window by one page, never past the end. Pure, so it is testable
 *  without a DOM. */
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
  noMatch,
}: {
  value: string;
  onChange: (value: string) => void;
  options: SearchableSelectOption[];
  disabled?: boolean;
  placeholder?: string;
  /** Applied to the input so it matches the surrounding form controls. */
  className?: string;
  invalid?: boolean;
  ariaLabel?: string;
  /** Hover tooltip (e.g. why a field is locked). Falls back to the selected label. */
  title?: string;
  /** Emptying the box and leaving it clears the value (onChange("")) instead of restoring it. Not with server search. */
  clearable?: boolean;
  /** SERVER SEARCH: the caller searches with the typed term and passes back the matches as `options`, which are then
      shown as they are (no second filter here: the server matches fields the label does not show). */
  onSearchChange?: (term: string) => void;
  /** Server search in flight: the menu says so instead of "No match". */
  searching?: boolean;
  /** What the menu says when nothing matches the typed text, in place of "No match" (the City picker: NotOnList). */
  noMatch?: (typed: string) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [hasTypedSearch, setHasTypedSearch] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(closeTimerRef.current), []);
  // Pin the portalled menu to the input, tracking scroll/resize, and FLIP it
  // above when the room below cannot hold it. Portalling alone only escapes the
  // card's clip — measured on prod's New Sales Order, the City menu still ran
  // 111px past the bottom of the window, where `position: fixed` puts it out of
  // reach of any scroll.
  const menuPos = useAnchoredPanel(wrapRef, open && !disabled, 280);

  // The label to show when closed — the selected option's, verbatim.
  const selectedLabel = useMemo(
    () => options.find((o) => o.value === value)?.label ?? "",
    [options, value],
  );

  // Client-side filter: empty search → every option (short lists still work).
  // FILTERING stays over the full list; only what reaches the DOM is capped.
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q || !hasTypedSearch || onSearchChange) return options;
    return options.filter(
      (o) => o.label.toLowerCase().includes(q) || o.value.toLowerCase().includes(q),
    );
  }, [options, search, hasTypedSearch, onSearchChange]);

  // How many of `filtered` are rendered. Rewound whenever the term or the open
  // state changes — DURING RENDER, not in an effect, so no frame ever shows the
  // previous term's scroll depth against the new term's results.
  const [shown, setShown] = useState(OPTION_PAGE);
  const [highlighted, setHighlighted] = useState(-1);
  const listId = useId();
  const highlightedRef = useRef<HTMLLIElement>(null);
  const windowKey = `${open ? "o" : "c"}:${search}`;
  const [lastWindowKey, setLastWindowKey] = useState(windowKey);
  if (windowKey !== lastWindowKey) {
    setLastWindowKey(windowKey);
    setShown(OPTION_PAGE);
    // Server search: the rows on screen still answer the previous term, so Enter must not pick one unseen.
    setHighlighted(open && hasTypedSearch && search.trim() && !onSearchChange ? 0 : -1);
  }
  const visible = filtered.slice(0, Math.max(shown, highlighted + 1));
  const hiddenCount = filtered.length - visible.length;
  useEffect(() => {
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- jsdom has no scrollIntoView
    highlightedRef.current?.scrollIntoView?.({ block: "nearest" });
  }, [highlighted, windowKey]);
  const hasHighlight = highlighted >= 0 && highlighted < visible.length;
  const optionId = (index: number): string => `${listId}-${index}`;

  const openMenu = (input: HTMLInputElement): void => {
    setOpen(true);
    /* A server search starts from the newest rows: the selected label as a search term would match only itself. */
    setSearch(onSearchChange ? "" : selectedLabel);
    setHasTypedSearch(false);
    onSearchChange?.("");
    input.select();
  };

  const pickOption = (option: SearchableSelectOption): void => {
    onChange(option.value);
    setSearch("");
    setOpen(false);
  };

  const moveHighlight = (step: 1 | -1): void => {
    if (filtered.length === 0) return;
    const start = filtered.findIndex((o) => o.value === value);
    const next = highlighted < 0 ? Math.max(start, 0) : highlighted + step;
    setHighlighted(Math.min(Math.max(next, 0), filtered.length - 1));
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>): void => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (open) moveHighlight(e.key === "ArrowDown" ? 1 : -1);
      else openMenu(e.currentTarget);
    } else if (open && e.key === "Enter" && hasHighlight) {
      e.preventDefault();
      e.stopPropagation();
      pickOption(visible[highlighted]);
    } else if (open && e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      setSearch("");
      setOpen(false);
    }
  };

  return (
    <div ref={wrapRef} style={{ position: "relative" }}>
      <input
        type="text"
        className={className}
        aria-label={ariaLabel}
        // Closed → the selected label; open → the live search term.
        value={open ? search : selectedLabel}
        placeholder={open && onSearchChange && selectedLabel ? selectedLabel : selectedLabel ? undefined : placeholder}
        disabled={disabled}
        /* House rule (owner 2026-08-09): opening a picker must KEEP the
           current value in view — seed the search with it, select-all so
           typing replaces. Blur without a pick restores via the value
           binding. Same non-lossy pattern as Divan/Gap native selects. */
        onFocus={(e) => openMenu(e.currentTarget)}
        onClick={(e) => {
          if (!open) openMenu(e.currentTarget);
        }}
        onKeyDown={handleKeyDown}
        autoComplete="off"
        aria-autocomplete="list"
        aria-haspopup="listbox"
        aria-controls={open ? listId : undefined}
        aria-activedescendant={open && hasHighlight ? optionId(highlighted) : undefined}
        onBlur={() => {
          if (clearable && open && !onSearchChange && value && !search.trim()) onChange("");
          clearTimeout(closeTimerRef.current);
          closeTimerRef.current = setTimeout(() => setOpen(false), 150);
        }}
        onChange={(e) => {
          // Typing after a pick or Esc, with the label showing, searches for what was typed, not the label plus it.
          const typed = e.target.value;
          const term = !open && selectedLabel && typed.startsWith(selectedLabel) ? typed.slice(selectedLabel.length) : typed;
          setSearch(term);
          setHasTypedSearch(true);
          onSearchChange?.(term);
          setOpen(true);
        }}
        title={title ?? (selectedLabel || undefined)}
        style={invalid && !disabled ? { borderColor: "var(--c-festive-b, #B8331F)" } : undefined}
      />
      {open && !disabled && menuPos &&
        createPortal(
          <ul
            id={listId}
            role="listbox"
            aria-label={ariaLabel}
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
              // One page ahead of the viewport, so the extension lands before
              // the operator reaches the bottom.
              if (el.scrollHeight - el.scrollTop - el.clientHeight < 160) {
                setShown((s) => nextOptionWindow(s, filtered.length));
              }
            }}
          >
            {filtered.length > 0 ? (
              visible.map((o, index) => {
                const isSel = o.value === value;
                return (
                  <li
                    key={o.value}
                    ref={index === highlighted ? highlightedRef : undefined}
                    id={optionId(index)}
                    role="option"
                    aria-selected={isSel}
                    className={styles.option}
                    data-highlighted={index === highlighted || undefined}
                    // onMouseDown + preventDefault so the input doesn't blur-close
                    // before the pick lands.
                    onMouseDown={(e) => {
                      e.preventDefault();
                      pickOption(o);
                    }}
                  >
                    {o.label}
                  </li>
                );
              })
            ) : (
              <li style={{ padding: "6px 10px", color: "var(--fg-muted, #888)", fontSize: "var(--fs-13, 13px)" }}>
                {searching ? "Searching…" : noMatch ? noMatch(search) : <>No match{search.trim() ? ` for "${search.trim()}"` : ""}.</>}
              </li>
            )}
            {hiddenCount > 0 && (
              // Without this the list looks complete at 60 and the operator
              // types a term they could have scrolled to.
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
