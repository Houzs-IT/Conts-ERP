import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { TONE } from '../lib/vocabulary';
import type { Tone } from '../lib/types';
import { TOP_CENTRE, toastPlace } from '../lib/toastPlace';

interface Toast { id: number; tone: Tone; title: string; body?: string }

function openDrawer(): { left: number; headerBottom: number | null } | null {
  const drawers = document.querySelectorAll<HTMLElement>('[data-side-drawer]');
  const drawer = drawers[drawers.length - 1];
  if (!drawer) return null;
  const head = drawer.querySelector<HTMLElement>('header, .sticky');
  return { left: drawer.getBoundingClientRect().left, headerBottom: head ? head.getBoundingClientRect().bottom : null };
}

const Ctx = createContext<{ push: (t: Omit<Toast, 'id'>) => void } | null>(null);

/** A toast is never the only record of something the user must revisit. */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<Toast[]>([]);
  const [place, setPlace] = useState<CSSProperties>(TOP_CENTRE);
  // Placed before the first paint of a toast, so it never shows over the drawer and then jumps.
  useLayoutEffect(() => { if (items.length) setPlace(toastPlace(openDrawer())); }, [items.length]);
  // Each toast's dismiss timer, cleared if the provider goes away first (Houzs 16717662f): no state set after unmount.
  const timers = useRef(new Set<number>());
  useEffect(() => () => { timers.current.forEach(t => window.clearTimeout(t)); timers.current.clear(); }, []);

  const push = useCallback((t: Omit<Toast, 'id'>) => {
    const id = Date.now() + Math.random();
    setItems(xs => [...xs, { ...t, id }]);
    const timer = window.setTimeout(() => { timers.current.delete(timer); setItems(xs => xs.filter(x => x.id !== id)); }, 5200);
    timers.current.add(timer);
  }, []);

  useEffect(() => {
    const onFail = (e: Event) => push({ tone: 'critical', title: 'That change was not saved.', body: String((e as CustomEvent).detail ?? 'Try again in a moment.') });
    window.addEventListener('conts:save-failed', onFail);
    return () => window.removeEventListener('conts:save-failed', onFail);
  }, [push]);

  return (
    <Ctx.Provider value={{ push }}>
      {children}
      <div
        aria-live="polite"
        // Top centre: clear of the right-hand drawers and their action buttons, which a bottom-right toast covered.
        style={{ position: 'fixed', transform: 'translateX(-50%)', zIndex: 80, display: 'flex', flexDirection: 'column', gap: 9, alignItems: 'center', width: 'max-content', maxWidth: 'calc(100vw - 32px)', ...place }}
      >
        {items.map(t => (
          <div
            key={t.id}
            style={{
              display: 'flex', flexDirection: 'column', gap: 4, minWidth: 'min(290px, calc(100vw - 32px))', maxWidth: 'min(390px, calc(100vw - 32px))', boxSizing: 'border-box',
              padding: '13px 15px', borderRadius: 'var(--radius-card)',
              background: 'var(--color-surface-card)', border: '1px solid var(--color-border-default)',
              borderLeft: `3px solid ${TONE[t.tone].fg}`, boxShadow: 'var(--shadow-overlay)',
              animation: 'toast-in var(--motion-standard) var(--ease-out) both',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 14 }}>
              <span style={{ fontSize: 13, fontWeight: 600, color: TONE[t.tone].fg }}>{t.title}</span>
              <button
                onClick={() => setItems(xs => xs.filter(x => x.id !== t.id))}
                aria-label="Dismiss"
                style={{ background: 'none', border: 'none', padding: 0, cursor: 'pointer', color: 'var(--color-text-muted)', display: 'flex' }}
              >
                <X size={14} strokeWidth={1.75} />
              </button>
            </div>
            {t.body && <span style={{ fontSize: 12, color: 'var(--color-text-muted)', textWrap: 'pretty' }}>{t.body}</span>}
          </div>
        ))}
      </div>
    </Ctx.Provider>
  );
}

export function useToast() {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error('useToast must be used inside ToastProvider');
  return ctx.push;
}
