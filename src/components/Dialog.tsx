import { createContext, useCallback, useContext, useEffect, useRef, type ReactNode, type WheelEvent } from 'react';
import { cx } from '../lib/design-tokens';
import { holdUnsavedWork } from '../lib/unsavedWork';
import { useConfirm } from './ConfirmDialog';

function scrollUnder(e: WheelEvent<HTMLDivElement>) {
  const strip = e.currentTarget;
  const scale = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? window.innerHeight : 1;
  let dy = e.deltaY * scale;
  let dx = e.deltaX * scale;
  const under = document.elementsFromPoint(e.clientX, e.clientY).find(el => !strip.parentElement!.contains(el));
  for (let el = under as HTMLElement | null; el && (dy || dx); el = el.parentElement) {
    const cs = getComputedStyle(el);
    const canY = /(auto|scroll)/.test(cs.overflowY) && el.scrollHeight > el.clientHeight;
    const canX = /(auto|scroll)/.test(cs.overflowX) && el.scrollWidth > el.clientWidth;
    if (!canY && !canX) continue;
    const top = el.scrollTop, left = el.scrollLeft;
    el.scrollBy({ top: canY ? dy : 0, left: canX ? dx : 0 });
    if (el.scrollTop !== top) dy = 0;
    if (el.scrollLeft !== left) dx = 0;
  }
}

const DrawerDirtyContext = createContext<(() => () => void) | null>(null);

export function useDrawerDirty(dirty: boolean): void {
  const hold = useContext(DrawerDirtyContext);
  useEffect(() => {
    if (!dirty) return;
    const releaseTab = holdUnsavedWork();
    const releaseDrawer = hold?.();
    return () => { releaseTab(); releaseDrawer?.(); };
  }, [dirty, hold]);
}

const DRAWER_SIZE = { md: 520, lg: 780, xl: 1040 } as const;

export function Drawer({ open, onClose, children, width = 480, size, labelledBy, dirty }: { open: boolean; onClose: () => void; children: ReactNode; width?: number; size?: keyof typeof DRAWER_SIZE; labelledBy?: string; dirty?: boolean | 'typed' }) {
  const panel = useRef<HTMLDivElement>(null);
  const typed = useRef(false);
  const held = useRef(0);
  const [discard, ask] = useConfirm();
  const state = useRef({ onClose, dirty });
  state.current = { onClose, dirty };
  const hold = useCallback(() => {
    held.current++;
    let done = false;
    return () => { if (!done) { done = true; held.current--; } };
  }, []);
  useEffect(() => {
    const p = panel.current;
    if (!open || !p || labelledBy) return;
    const h = p.querySelector<HTMLElement>('h1, h2, h3');
    if (!h) return;
    if (!h.id) h.id = `drawer-title-${Math.random().toString(36).slice(2, 8)}`;
    p.setAttribute('aria-labelledby', h.id);
  });
  const requestClose = useCallback(async () => {
    const s = state.current;
    if (s.dirty === true || (s.dirty === 'typed' && typed.current) || held.current > 0) {
      const r = await ask({ title: 'Discard your changes?', body: 'What you typed here will not be saved.', confirmLabel: 'Discard', cancelLabel: 'Keep editing', danger: true });
      if (r === null) return;
    }
    state.current.onClose();
  }, [ask]);
  useEffect(() => {
    if (!open || dirty !== 'typed') return;
    const p = panel.current;
    if (!p) return;
    let release: (() => void) | null = null;
    const mark = (e: Event) => {
      if ((e.target as HTMLElement | null)?.closest?.('[data-dialog-ignore-dirty]')) return;
      typed.current = true;
      release ??= holdUnsavedWork();
    };
    p.addEventListener('input', mark);
    p.addEventListener('change', mark);
    return () => { p.removeEventListener('input', mark); p.removeEventListener('change', mark); release?.(); typed.current = false; };
  }, [open, dirty]);
  useEffect(() => (open && dirty === true ? holdUnsavedWork() : undefined), [open, dirty]);
  useEffect(() => {
    if (!open) return;
    const returnTo = document.activeElement as HTMLElement | null;
    if (!panel.current?.contains(document.activeElement)) panel.current?.focus();
    return () => { if (returnTo?.isConnected) returnTo.focus(); };
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.key !== 'Escape' && e.key !== 'Tab') || e.defaultPrevented) return;
      const dialogs = [...document.querySelectorAll('[role=dialog], [role=alertdialog]')];
      if (dialogs.length && dialogs[dialogs.length - 1] !== panel.current) return;
      if (e.key === 'Escape') { e.preventDefault(); void requestClose(); return; }
      const items = [...panel.current!.querySelectorAll<HTMLElement>('a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])')]
        .filter(el => el.offsetParent !== null);
      if (!items.length) return;
      const first = items[0], last = items[items.length - 1], at = document.activeElement;
      if (e.shiftKey && (at === first || at === panel.current)) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && at === last) { e.preventDefault(); first.focus(); }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, requestClose]);
  if (!open) return null;
  return (
    <div style={{
      position: 'fixed', inset: 0, zIndex: 50, display: 'flex', justifyContent: 'flex-end',
      background: 'var(--color-surface-scrim)', animation: 'fade-in var(--motion-standard) var(--ease-out) both',
    }}>
      <div onClick={() => void requestClose()} onWheel={scrollUnder} style={{ flex: 1 }} />
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby={labelledBy}
        tabIndex={-1}
        data-side-drawer
        className="ds-drawer-panel"
        style={{
          width: `min(${size ? DRAWER_SIZE[size] : width}px, 100%)`, height: '100%', overflowY: 'auto', overscrollBehavior: 'contain', outline: 'none',
          background: 'var(--color-surface-card)', boxShadow: 'var(--shadow-overlay)',
          display: 'flex', flexDirection: 'column', animation: 'rise var(--motion-slow) var(--ease-out) both',
        }}
      >
        <DrawerDirtyContext.Provider value={hold}>{children}</DrawerDirtyContext.Provider>
      </div>
      {discard}
    </div>
  );
}

export function DrawerTabs<K extends string>({ tabs, value, onChange, label, className }: {
  tabs: readonly { key: K; label: string }[]; value: K; onChange: (k: K) => void; label: string; className?: string;
}) {
  return (
    <div role="tablist" aria-label={label} className={cx('ds-drawer-tabs', className)}>
      {tabs.map(t => (
        <button key={t.key} type="button" role="tab" aria-selected={t.key === value} onClick={() => onChange(t.key)}>{t.label}</button>
      ))}
    </div>
  );
}
