import { Fragment, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import Icon from './Icon';
import { Floating } from './DataTableParts';
import { cx } from '../lib/design-tokens';
import { CONTROL, type SelectOption } from './NativeSelect';

export { Select, type SelectOption } from './NativeSelect';

const COLLATOR = new Intl.Collator('en', { numeric: true });
const PLAIN = new Intl.Collator();
const PAGE = 60;


const GROUP_HEAD = 'px-3 pt-2.5 pb-1 text-meta font-bold uppercase tracking-[0.06em] text-ink';
const GROUP_RULE = 'mt-1.5 border-0 border-t border-solid border-line';

export function SearchSelect({ value, onChange, options, label, showLabel, allLabel, placeholder = 'Search', className, buttonClassName, menuWidth, renderOption, shortLabel, size = 'sm' }: {
  value: string; onChange: (v: string) => void; options: SelectOption[]; label: string;
  showLabel?: boolean; allLabel?: string; placeholder?: string; className?: string;
  menuWidth?: number;
  buttonClassName?: string;
  shortLabel?: (o: SelectOption) => string;
  renderOption?: (o: SelectOption) => ReactNode;
  size?: 'sm' | 'md';
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [active, setActive] = useState(0);
  const [limit, setLimit] = useState(PAGE);
  const button = useRef<HTMLButtonElement>(null);
  const listId = useId();

  const sorted = useMemo(() => [...options].sort((a, b) =>
    COLLATOR.compare(a.group ?? '', b.group ?? '') || COLLATOR.compare(a.label, b.label)), [options]);
  const shown = useMemo(() => {
    const t = q.trim().toLowerCase();
    const hits = t ? sorted.filter(o => `${o.group ?? ''} ${o.label} ${o.hint ?? ''} ${o.keywords ?? ''}`.toLowerCase().includes(t)) : sorted;
    const bare = t.replace(/^\+/, '');
    const exact = (o: SelectOption) => o.keywords?.toLowerCase() === bare || o.hint?.toLowerCase().replace(/^\+/, '') === bare;
    if (t) hits.sort((a, b) => Number(exact(b)) - Number(exact(a)));
    return allLabel && !t ? [{ value: '', label: allLabel }, ...hits] : hits;
  }, [sorted, q, allLabel]);
  const current = options.find(o => o.value === value);

  useEffect(() => {
    if (!open) return;
    const at = Math.max(0, shown.findIndex(o => o.value === value));
    setActive(at);
    setLimit(Math.max(PAGE, at + PAGE));
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setActive(0); setLimit(PAGE); }, [q]);
  const drawn = shown.slice(0, Math.max(limit, active + 1));
  const onListScroll = (e: React.UIEvent<HTMLDivElement>) => {
    const el = e.currentTarget;
    if (drawn.length < shown.length && el.scrollTop + el.clientHeight >= el.scrollHeight - 120) setLimit(n => n + PAGE);
  };

  const close = () => { setOpen(false); setQ(''); };
  const choose = (o?: SelectOption) => { if (!o || o.disabled) return; onChange(o.value); button.current?.dispatchEvent(new Event('change', { bubbles: true })); close(); };
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') { e.preventDefault(); close(); button.current?.focus(); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); setActive(a => Math.min(a + 1, shown.length - 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive(a => Math.max(a - 1, 0)); }
    else if (e.key === 'Enter') { e.preventDefault(); choose(shown[active]); }
    else if (e.key === 'Tab') { close(); button.current?.focus(); }
  };

  let lastGroup: string | undefined;
  return (
    <div className={cx('relative flex flex-col gap-1.5 min-w-0', className)}>
      <span className={showLabel ? 'text-meta font-medium text-muted-ink' : 'absolute w-px h-px overflow-hidden [clip:rect(0_0_0_0)]'}>{label}</span>
      <button ref={button} type="button" aria-haspopup="listbox" aria-expanded={open} aria-label={`${label}: ${current?.label ?? allLabel ?? 'none'}`}
        onClick={() => setOpen(v => !v)}
        className={cx(CONTROL, 'w-full flex items-center gap-2 pl-3 pr-2 text-left', size === 'md' && 'h-10', buttonClassName)}>
        <span className={cx('flex-1 min-w-0 truncate', !current && !/^All/.test(allLabel ?? '') && 'text-muted-ink')}>{current ? (shortLabel?.(current) ?? current.label) : (allLabel ?? 'Choose')}</span>
        <Icon name="ChevronDown" size="sm" color="var(--color-muted-ink)" />
      </button>
      <Floating anchor={button} open={open} onClose={close} label={label}
        width={Math.max(button.current?.offsetWidth ?? 0, menuWidth ?? (size === 'md' ? 0 : 260))}>
          <div className="flex items-center gap-2 px-3 h-10 [border-bottom:1px_solid_var(--color-line-soft)]">
            <Icon name="Search" size="sm" color="var(--color-muted-ink)" />
            <input autoFocus value={q} onChange={e => setQ(e.target.value)} onKeyDown={onKey} placeholder={placeholder}
              role="combobox" aria-controls={listId} aria-expanded aria-activedescendant={shown[active] ? `${listId}-${active}` : undefined}
              className="flex-1 min-w-0 border-none outline-none bg-transparent font-sans text-copy text-ink" />
          </div>
          <div id={listId} role="listbox" aria-label={label} className="max-h-[300px] overflow-y-auto py-1" onScroll={onListScroll}>
            {shown.length === 0 && <div className="px-3 py-3 text-meta text-muted-ink">No match for "{q.trim()}".</div>}
            {drawn.map((o, i) => {
              const head = o.group && o.group !== lastGroup ? o.group : null;
              lastGroup = o.group;
              return (
                <div key={`${o.value}-${i}`}>
                  {head && <div className={cx(GROUP_HEAD, i > 0 && GROUP_RULE)}>{head}</div>}
                  <div id={`${listId}-${i}`} role="option" aria-selected={o.value === value} aria-disabled={o.disabled}
                    onMouseEnter={() => setActive(i)} onMouseDown={e => { e.preventDefault(); choose(o); }}
                    className={cx('mx-1 px-2.5 py-[7px] rounded-control flex items-center gap-2 text-copy cursor-pointer',
                      i === active ? 'bg-muted' : '', o.value === value ? 'font-semibold' : '', o.disabled && 'text-faint cursor-not-allowed')}>
                    <span className="flex-1 min-w-0 truncate">{renderOption ? renderOption(o) : o.label}</span>
                    {o.hint && <span className="text-caption text-muted-ink flex-none">{o.hint}</span>}
                    {o.value === value && <Icon name="Check" size="sm" />}
                  </div>
                </div>
              );
            })}
          </div>
      </Floating>
    </div>
  );
}

export function ComboInput({ value, onChange, options, label, placeholder, maxLength = 80, error }: {
  value: string; onChange: (v: string) => void; options: SelectOption[]; label: string;
  placeholder?: string; maxLength?: number; error?: string;
}) {
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState(false);
  const [active, setActive] = useState(-1);
  const field = useRef<HTMLDivElement>(null);
  const id = useId();
  const listId = `${id}-list`;

  const shown = useMemo(() => {
    const t = typed ? value.trim().toLowerCase() : '';
    const sorted = [...options].sort((a, b) => PLAIN.compare(a.group ?? '', b.group ?? '') || PLAIN.compare(a.label, b.label));
    return t ? sorted.filter(o => `${o.group ?? ''} ${o.label}`.toLowerCase().includes(t)) : sorted;
  }, [options, value, typed]);

  useEffect(() => { setActive(-1); }, [value]);
  useEffect(() => { if (active >= 0) document.getElementById(`${listId}-${active}`)?.scrollIntoView({ block: 'nearest' }); }, [active, listId]);

  const show = () => { setTyped(false); setActive(-1); setOpen(true); };
  const pick = (o: SelectOption) => { onChange(o.value); setOpen(false); };
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); if (!open) { setOpen(true); setActive(0); } else setActive(a => Math.min(a + 1, shown.length - 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive(a => Math.max(a - 1, 0)); }
    else if (e.key === 'Enter' && open) { e.preventDefault(); if (shown[active]) pick(shown[active]); else setOpen(false); }
    else if (e.key === 'Escape' && open) { e.preventDefault(); setOpen(false); }
    else if (e.key === 'Tab') setOpen(false);
  };

  let lastGroup: string | undefined;
  return (
    <div className="flex flex-col gap-1.5 min-w-0">
      <label htmlFor={id} className="text-meta font-medium text-muted-ink">{label}</label>
      <div ref={field} className="relative flex items-center min-w-0">
        <input id={id} value={value} placeholder={placeholder} maxLength={maxLength} autoComplete="off"
          role="combobox" aria-autocomplete="list" aria-expanded={open} aria-controls={listId}
          aria-activedescendant={open && active >= 0 ? `${listId}-${active}` : undefined}
          aria-invalid={!!error || undefined} aria-describedby={error ? `${id}-error` : undefined}
          onChange={e => { onChange(e.target.value); setTyped(true); setOpen(true); }}
          onClick={() => { if (!open) show(); }} onKeyDown={onKey}
          className="field-input" style={{ paddingRight: 36 }} />
        <button type="button" tabIndex={-1} aria-label={`Show ${label.toLowerCase()} suggestions`} onMouseDown={e => e.preventDefault()}
          onClick={() => (open ? setOpen(false) : show())}
          className="absolute right-1 w-8 h-8 grid place-items-center bg-transparent border-none cursor-pointer text-muted-ink">
          <Icon name="ChevronDown" size="sm" />
        </button>
      </div>
      <Floating anchor={field} open={open && shown.length > 0} onClose={() => setOpen(false)} label={label}
        width={field.current?.offsetWidth} maxHeight={260}>
        <div id={listId} role="listbox" aria-label={label} className="py-1">
          {shown.map((o, i) => {
            const head = o.group && o.group !== lastGroup ? o.group : null;
            lastGroup = o.group;
            return (
              <Fragment key={`${o.value}-${i}`}>
                {head && <div className={cx(GROUP_HEAD, i > 0 && GROUP_RULE)}>{head}</div>}
                <div id={`${listId}-${i}`} role="option" aria-selected={o.value === value}
                  onMouseEnter={() => setActive(i)} onMouseDown={e => { e.preventDefault(); pick(o); }}
                  className={cx('mx-1 px-2.5 py-[7px] rounded-control flex items-center gap-2 text-copy cursor-pointer', i === active && 'bg-muted', o.value === value && 'font-semibold')}>
                  <span className="flex-1 min-w-0 truncate">{o.label}</span>
                  {o.value === value && <Icon name="Check" size="sm" />}
                </div>
              </Fragment>
            );
          })}
        </div>
      </Floating>
      {error && <span id={`${id}-error`} className="text-meta text-danger">{error}</span>}
    </div>
  );
}

export function ComboSelect({ value, onChange, options, label, placeholder = 'Type to search', onQueryChange }: {
  value: string; onChange: (v: string) => void; options: SelectOption[]; label: string; placeholder?: string;
  onQueryChange?: (query: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState<string | null>(null);
  const [active, setActive] = useState(0);
  const [limit, setLimit] = useState(PAGE);
  const field = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const id = useId();
  const listId = `${id}-list`;
  const current = options.find(o => o.value === value);

  const sorted = useMemo(() => [...options].sort((a, b) =>
    COLLATOR.compare(a.group ?? '', b.group ?? '') || COLLATOR.compare(a.label, b.label)), [options]);
  const shown = useMemo(() => {
    const words = (query ?? '').trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return sorted;
    return sorted.filter(o => {
      const text = `${o.group ?? ''} ${o.label} ${o.hint ?? ''} ${o.keywords ?? ''}`.toLowerCase();
      return words.every(word => text.includes(word));
    });
  }, [sorted, query]);
  const drawn = shown.slice(0, Math.max(limit, active + 1));

  useEffect(() => { setActive(0); setLimit(PAGE); }, [query]);
  useEffect(() => { if (open) document.getElementById(`${listId}-${active}`)?.scrollIntoView({ block: 'nearest' }); }, [active, open, listId]);

  const openList = () => { setOpen(true); setActive(Math.max(0, sorted.findIndex(o => o.value === value))); };
  const close = () => { setOpen(false); setQuery(null); onQueryChange?.(''); };
  const choose = (option?: SelectOption) => { if (!option || option.disabled) return; onChange(option.value); close(); };
  const onListScroll = (e: React.UIEvent<HTMLDivElement>) => {
    const box = e.currentTarget;
    if (drawn.length < shown.length && box.scrollTop + box.clientHeight >= box.scrollHeight - 120) setLimit(n => n + PAGE);
  };
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); if (!open) openList(); else setActive(a => Math.min(a + 1, shown.length - 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive(a => Math.max(a - 1, 0)); }
    else if (e.key === 'Enter' && open) { e.preventDefault(); choose(shown[active]); }
    else if (e.key === 'Escape' && open) { e.preventDefault(); close(); }
    else if (e.key === 'Tab') close();
  };

  let lastGroup: string | undefined;
  return (
    <div className="flex flex-col gap-1.5 min-w-0">
      <label htmlFor={id} style={{ fontSize: 'var(--text-small)', fontWeight: 600, color: 'var(--color-text-secondary)' }}>{label}</label>
      <div ref={field} className="relative flex items-center min-w-0">
        <input ref={input} id={id} value={query ?? current?.label ?? ''} placeholder={current?.label ?? placeholder} autoComplete="off"
          role="combobox" aria-autocomplete="list" aria-expanded={open} aria-controls={listId}
          aria-activedescendant={open && shown[active] ? `${listId}-${active}` : undefined}
          onFocus={e => { e.currentTarget.select(); openList(); }}
          onClick={() => { if (!open) openList(); }}
          onChange={e => { setQuery(e.target.value); onQueryChange?.(e.target.value); setOpen(true); }}
          onKeyDown={onKey}
          className="field-input" style={{ paddingRight: 36 }} />
        <button type="button" tabIndex={-1} aria-label={`Show ${label.toLowerCase()} list`} onMouseDown={e => e.preventDefault()}
          onClick={() => { if (open) close(); else { input.current?.focus(); openList(); } }}
          className="absolute right-1 w-8 h-8 grid place-items-center bg-transparent border-none cursor-pointer text-muted-ink">
          <Icon name="ChevronDown" size="sm" />
        </button>
      </div>
      <Floating anchor={field} open={open} onClose={close} label={label} width={field.current?.offsetWidth} maxHeight={300}>
        <div id={listId} role="listbox" aria-label={label} className="max-h-[300px] overflow-y-auto py-1" onScroll={onListScroll}>
          {shown.length === 0 && <div className="px-3 py-3 text-meta text-muted-ink">No match for "{(query ?? '').trim()}".</div>}
          {drawn.map((o, i) => {
            const head = o.group && o.group !== lastGroup ? o.group : null;
            lastGroup = o.group;
            return (
              <Fragment key={`${o.value}-${i}`}>
                {head && <div className={cx(GROUP_HEAD, i > 0 && GROUP_RULE)}>{head}</div>}
                <div id={`${listId}-${i}`} role="option" aria-selected={o.value === value} aria-disabled={o.disabled}
                  onMouseEnter={() => setActive(i)} onMouseDown={e => { e.preventDefault(); choose(o); }}
                  className={cx('mx-1 px-2.5 py-[7px] max-md:min-h-11 rounded-control flex items-center gap-2 text-copy cursor-pointer',
                    i === active && 'bg-muted', o.value === value && 'font-semibold', o.disabled && 'text-faint cursor-not-allowed')}>
                  <span className="flex-1 min-w-0 truncate">{o.label}</span>
                  {o.hint && <span className="text-caption text-muted-ink flex-none">{o.hint}</span>}
                  {o.value === value && <Icon name="Check" size="sm" />}
                </div>
              </Fragment>
            );
          })}
        </div>
      </Floating>
    </div>
  );
}

export interface MenuItem { key: string; label: string; hint?: string; icon?: string; danger?: boolean; disabledReason?: string; onSelect: () => void }

export function Menu({ trigger, items, label, align = 'right' }: { trigger: ReactNode; items: MenuItem[]; label: string; align?: 'left' | 'right' }) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  return (
    <div className="relative inline-flex">
      <button ref={button} type="button" aria-haspopup="menu" aria-expanded={open} aria-label={label} onClick={() => setOpen(v => !v)}
        className="inline-flex items-center gap-1 p-0 bg-transparent border-none cursor-pointer font-sans">
        {trigger}
      </button>
      <Floating anchor={button} open={open} onClose={() => setOpen(false)} label={label} width={280} align={align}>
        <div role="menu" aria-label={label} className="py-1"
          onKeyDown={e => { if (e.key === 'Tab') { setOpen(false); button.current?.focus(); } }}>
          {items.map((it, i) => {
            const off = !!it.disabledReason;
            return (
              <Fragment key={it.key}>
              {it.danger && i > 0 && !items[i - 1].danger && <div role="separator" className="my-1 mx-1 h-px bg-line-soft" />}
              <button type="button" role="menuitem" aria-disabled={off} title={it.disabledReason}
                onClick={() => { if (off) return; setOpen(false); it.onSelect(); }}
                className={cx('w-full flex items-start gap-2.5 px-3 py-2 bg-transparent border-none text-left font-sans',
                  off ? 'cursor-not-allowed' : 'cursor-pointer hover:bg-muted')}>
                {it.icon && <span className={cx('mt-px', off ? 'text-faint' : it.danger ? 'text-danger' : 'text-ink-2')}><Icon name={it.icon} size="sm" /></span>}
                <span className="flex flex-col gap-px min-w-0">
                  <span className={cx('text-copy font-medium', off ? 'text-faint' : it.danger ? 'text-danger' : 'text-ink')}>{it.label}</span>
                  {(it.disabledReason || it.hint) && <span className="text-meta text-muted-ink">{it.disabledReason ?? it.hint}</span>}
                </span>
              </button>
              </Fragment>
            );
          })}
        </div>
      </Floating>
    </div>
  );
}
