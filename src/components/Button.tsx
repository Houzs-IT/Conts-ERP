import type { AnchorHTMLAttributes, CSSProperties, ButtonHTMLAttributes, ReactNode } from 'react';
import { REFRESHING, useSnapshotLock } from '../lib/snapshotView';

type Variant = 'primary' | 'secondary' | 'outline' | 'tertiary' | 'ghost' | 'brand' | 'danger';
type Look = Exclude<Variant, 'outline' | 'ghost'>;
const LOOK: Record<Variant, Look> = { primary: 'primary', secondary: 'secondary', outline: 'secondary', tertiary: 'tertiary', ghost: 'tertiary', brand: 'brand', danger: 'danger' };
type Size = 'sm' | 'md' | 'touch';

interface Props extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'> {
  variant?: Variant;
  size?: Size;
  loading?: boolean;
  icon?: ReactNode;
  children: ReactNode;
  disabledReason?: string;
  live?: boolean;
}

const base: CSSProperties = {
  display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 8,
  fontFamily: 'var(--font-sans)', fontWeight: 600, whiteSpace: 'nowrap',
  borderRadius: 'var(--radius-control)', borderWidth: 1, borderStyle: 'solid', borderColor: 'transparent',
  cursor: 'pointer', transition: 'background var(--motion-fast) var(--ease-out), border-color var(--motion-fast) var(--ease-out), box-shadow var(--motion-fast) var(--ease-out), transform var(--motion-fast) var(--ease-out)',
  position: 'relative', isolation: 'isolate',
};

const sizes: Record<Size, CSSProperties> = {
  sm:    { height: 'var(--control-height-sm)', padding: '0 13px', fontSize: 13 },
  md:    { height: 'var(--control-height)',    padding: '0 16px', fontSize: 13 },
  touch: { minHeight: 'var(--control-height-touch)', padding: '0 18px', fontSize: 15 },
};

const variants: Record<Look, CSSProperties> = {
  primary:   { background: 'var(--color-primary)', color: 'var(--color-on-primary)', borderColor: 'var(--color-primary)' },
  secondary: { background: 'var(--color-surface-card)', color: 'var(--color-text-primary)', borderColor: 'var(--color-border-default)' },
  tertiary:  { background: 'transparent', color: 'var(--color-text-muted)' },
  brand:     { background: 'transparent', color: 'var(--color-text-accent)', borderColor: 'var(--color-brand-gold)' },
  danger:    { background: 'var(--color-critical-solid)', color: 'var(--color-on-danger-solid)' },
};

export function Button({
  variant = 'secondary', size = 'md', loading, icon, children, disabled: ownDisabled, disabledReason: ownReason, style, live, ...rest
}: Props) {
  const locked = useSnapshotLock() && !live && !ownDisabled;
  const disabled = ownDisabled || locked;
  const disabledReason = locked ? REFRESHING : ownReason;
  const isDisabled = disabled || loading;
  const busy = !!loading && !disabled;
  const look = LOOK[variant];
  return (
    <button
      {...rest}
      {...(live ? { 'data-live': '' } : {})}
      className={['ui-btn', rest.className].filter(Boolean).join(' ')}
      data-variant={look}
      disabled={isDisabled}
      aria-busy={busy || undefined}
      title={disabled ? disabledReason : rest.title}
      aria-describedby={disabled && disabledReason ? undefined : rest['aria-describedby']}
      style={{
        ...base, ...sizes[size], ...variants[look],
        ...(busy
          ? { cursor: 'progress', opacity: 0.88 }
          : isDisabled
          ? { background: 'var(--color-surface-muted)', color: 'var(--color-text-faint)', borderColor: 'transparent', cursor: 'not-allowed' }
          : {}),
        ...style,
      }}
    >
      {loading ? <Spinner /> : icon}
      <span>{children}</span>
    </button>
  );
}

export function ButtonLink({ variant = 'secondary', size = 'md', icon, children, style, className, ...rest }:
  Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'children'> & { variant?: Variant; size?: Size; icon?: ReactNode; children: ReactNode }) {
  return (
    <a {...rest} className={['ui-btn', className].filter(Boolean).join(' ')} data-variant={LOOK[variant]}
      style={{ ...base, ...sizes[size], ...variants[LOOK[variant]], boxSizing: 'border-box', textDecoration: 'none', ...style }}>
      {icon}
      <span>{children}</span>
    </a>
  );
}

function Spinner() {
  return (
    <span
      aria-hidden
      style={{
        width: 14, height: 14, flex: 'none', borderRadius: 'var(--radius-full)',
        borderWidth: 2, borderStyle: 'solid', borderColor: 'currentColor', borderRightColor: 'transparent', opacity: 0.85,
        animation: 'spin 700ms linear infinite',
      }}
    />
  );
}
