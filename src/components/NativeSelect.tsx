import { useId, useMemo } from 'react';
import Icon from './Icon';
import { cx } from '../lib/design-tokens';

export interface SelectOption {
  value: string; label: string; group?: string; hint?: string; disabled?: boolean;
  /** The native list's text colour for this row, e.g. a status colour (browsers that do not colour options ignore it). */
  color?: string;
  /** Extra words the search matches but the row never shows, e.g. a country's letter code (MY). */
  keywords?: string;
}

export const CONTROL = 'h-9 rounded-control border border-solid border-line bg-card text-ink font-sans text-copy cursor-pointer';

/**
 * The styled dropdown every filter bar uses. It stays a native <select> underneath, so phones get their
 * own picker and keyboards work, but it looks the same everywhere: 36px, 13px text, one chevron.
 * `label` is always given; `showLabel` prints it above, otherwise it is for screen readers only.
 */
export function Select({ value, onChange, options, label, showLabel, placeholder, className, disabled, size = 'sm' }: {
  value: string; onChange: (v: string) => void; options: SelectOption[]; label: string;
  showLabel?: boolean; placeholder?: string; className?: string; disabled?: boolean; size?: 'sm' | 'md' | 'lg';
}) {
  const id = useId();
  const groups = useMemo(() => {
    const m = new Map<string, SelectOption[]>();
    for (const o of options) { const k = o.group ?? ''; if (!m.has(k)) m.set(k, []); m.get(k)!.push(o); }
    return [...m.entries()];
  }, [options]);
  return (
    <div className={cx('flex flex-col gap-1.5 min-w-0', className)}>
      <label htmlFor={id} className={showLabel ? 'text-meta font-medium text-muted-ink' : 'absolute w-px h-px overflow-hidden [clip:rect(0_0_0_0)]'}>{label}</label>
      <div className="relative flex items-center min-w-0">
        <select id={id} value={value} disabled={disabled} onChange={e => onChange(e.target.value)}
          className={cx(CONTROL, 'w-full appearance-none pl-3 pr-8 truncate disabled:cursor-not-allowed disabled:text-faint', size === 'md' && 'h-10', size === 'lg' && 'h-11 font-semibold')}>
          {placeholder !== undefined && <option value="">{placeholder}</option>}
          {groups.map(([g, opts]) => g
            ? <optgroup key={g} label={g}>{opts.map(o => <option key={o.value} value={o.value} disabled={o.disabled} style={o.color ? { color: o.color } : undefined}>{o.label}</option>)}</optgroup>
            : opts.map(o => <option key={o.value} value={o.value} disabled={o.disabled} style={o.color ? { color: o.color } : undefined}>{o.label}</option>))}
        </select>
        <Icon name="ChevronDown" size="sm" color="var(--color-muted-ink)" style={{ position: 'absolute', right: 10, pointerEvents: 'none' }} />
      </div>
    </div>
  );
}
