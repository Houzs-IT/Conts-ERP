import { useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  useLocalities,
  statesInCountry,
  countryForState,
  distinctStates,
} from '../lib/localities-queries';
import { useAnchoredPanel, anchoredPanelStyle } from '../../../lib/anchoredPanel';
import styles from './StatePicker.module.css';
import { NotOnList } from './NotOnList';

const PRIMARY_COUNTRY = 'Malaysia' as const;
const UNGROUPED = 'Other' as const;

const PANEL_MAX_H = 280;

export const StatePicker = ({
  country = '',
  value,
  onChange,
  className,
  style,
  disabled,
  placeholder = '— pick state —',
  compact = false,
  selectClassName,
}: {
  country?: string;
  value: string;
  onChange: (nextState: string, derivedCountry: string | null) => void;
  className?: string;
  style?: React.CSSProperties;
  disabled?: boolean;
  placeholder?: string;
  compact?: boolean;
  selectClassName?: string;
}) => {
  const localities = useLocalities();
  const rows = localities.data ?? [];
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const isCountryPinned = country.trim().length > 0;

  const scoped = useMemo(
    () => (isCountryPinned ? statesInCountry(rows, country) : []),
    [rows, country, isCountryPinned],
  );
  const orderedGroups = useMemo<[string, string[]][]>(() => {
    if (isCountryPinned) return [];
    const byCountry = new Map<string, string[]>();
    for (const s of distinctStates(rows)) {
      const c = countryForState(rows, s) ?? UNGROUPED;
      const arr = byCountry.get(c);
      if (arr) arr.push(s);
      else byCountry.set(c, [s]);
    }
    return Array.from(byCountry.entries()).sort(([a], [b]) => {
      if (a === b) return 0;
      if (a === PRIMARY_COUNTRY) return -1;
      if (b === PRIMARY_COUNTRY) return 1;
      if (a === UNGROUPED) return 1;
      if (b === UNGROUPED) return -1;
      return a.localeCompare(b);
    });
  }, [rows, isCountryPinned]);

  const q = query.trim().toLowerCase();
  const match = (s: string) => !q || s.toLowerCase().includes(q);

  const filteredGroups = useMemo<[string, string[]][]>(() => {
    if (isCountryPinned) {
      const opts = scoped.filter(match);
      return opts.length ? [[country, opts]] : [];
    }
    return orderedGroups
      .map(([c, list]) => [c, list.filter(match)] as [string, string[]])
      .filter(([, list]) => list.length > 0);
  }, [isCountryPinned, scoped, orderedGroups, country, q]);
  const flat = useMemo(() => filteredGroups.flatMap(([, list]) => list), [filteredGroups]);

  const knownStates = useMemo(
    () => new Set(isCountryPinned ? scoped : distinctStates(rows)),
    [isCountryPinned, scoped, rows],
  );
  const orphanValue = value.trim().length > 0 && !knownStates.has(value);

  const handlePick = (nextState: string) => {
    if (!nextState) {
      onChange('', null);
      return;
    }
    const derived = countryForState(rows, nextState);
    onChange(nextState, derived);
  };

  const close = () => {
    setOpen(false);
    setQuery('');
    setActive(0);
  };
  const pick = (s: string) => {
    handlePick(s);
    close();
    inputRef.current?.blur();
  };

  const isEmpty = !localities.isLoading && rows.length === 0;
  const controlsDisabled = disabled || localities.isLoading || isEmpty;

  const panelPos = useAnchoredPanel(inputRef, open && !controlsDisabled, PANEL_MAX_H);

  const wrapCls = className ? `${styles.wrap} ${className}` : styles.wrap;

  if (compact) {
    return (
      <div className={wrapCls} style={style}>
        <select
          value={value}
          onChange={(e) => handlePick(e.target.value)}
          disabled={controlsDisabled}
          className={selectClassName ?? styles.select}
        >
          <option value="">
            {localities.isLoading ? 'Loading…' : isEmpty ? 'No states on the list yet' : placeholder}
          </option>
          {orphanValue && <option value={value}>{value}</option>}
          {orderedGroups.map(([c, list]) => (
            <optgroup key={c} label={c}>
              {list.map((s) => (
                <option key={`${c}-${s}`} value={s}>{s}</option>
              ))}
            </optgroup>
          ))}
        </select>
      </div>
    );
  }

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape') {
      close();
      inputRef.current?.blur();
      return;
    }
    if (!open && (e.key === 'ArrowDown' || e.key === 'Enter')) {
      setOpen(true);
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActive((i) => Math.min(i + 1, flat.length - 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((i) => Math.max(i - 1, 0));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const chosen = flat[active] ?? flat[0];
      if (chosen) pick(chosen);
    }
  };

  let flatIdx = -1;
  return (
    <div className={wrapCls} style={style}>
      <div className={styles.comboWrap}>
        <input
          ref={inputRef}
          type="text"
          role="combobox"
          aria-expanded={open}
          autoComplete="off"
          value={open ? query : value}
          placeholder={
            localities.isLoading
              ? 'Loading…'
              : isEmpty
                ? 'No states on the list yet'
                : open && value
                  ? value
                  : placeholder
          }
          disabled={controlsDisabled}
          className={selectClassName ?? styles.select}
          onFocus={(e) => {
            setOpen(true);
            setQuery(value ?? '');
            setActive(0);
            e.currentTarget.select();
          }}
          onChange={(e) => {
            setQuery(e.target.value);
            setOpen(true);
            setActive(0);
          }}
          onKeyDown={onKeyDown}
          onBlur={close}
        />
        {isEmpty && <div className={styles.emptyRow} role="note"><NotOnList kind="state" typed="" /></div>}
        {open && !controlsDisabled && panelPos && createPortal(
          <div
            className={styles.panel}
            role="listbox"
            style={anchoredPanelStyle(panelPos)}
          >
            {orphanValue && !q && (
              <div
                className={styles.optOrphan}
                onMouseDown={(e) => {
                  e.preventDefault();
                  pick(value);
                }}
              >
                {value}
                <span className={styles.orphanNote}>current — not in the maintained list</span>
              </div>
            )}
            {flat.length === 0 && <div className={styles.emptyRow}><NotOnList kind="state" typed={query} /></div>}
            {filteredGroups.map(([c, list]) => (
              <div key={c}>
                {!isCountryPinned && <div className={styles.groupLabel}>{c}</div>}
                {list.map((s) => {
                  flatIdx += 1;
                  const idx = flatIdx;
                  return (
                    <div
                      key={`${c}-${s}`}
                      role="option"
                      aria-selected={s === value}
                      className={[
                        styles.opt,
                        idx === active ? styles.optActive : '',
                        s === value ? styles.optCurrent : '',
                      ].join(' ')}
                      onMouseDown={(e) => {
                        e.preventDefault();
                        pick(s);
                      }}
                      onMouseEnter={() => setActive(idx)}
                    >
                      {s}
                    </div>
                  );
                })}
              </div>
            ))}
          </div>,
          document.body,
        )}
      </div>
    </div>
  );
};
