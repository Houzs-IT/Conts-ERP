/**
 * Which saved answers (lib/snapshots.ts) are on screen right now, and the lock that keeps every action disabled while
 * any is (owner, 12 Nov 2026, rule 2): a snapshot is shown so the page is not blank, but nobody books, blocks,
 * assigns, marks done or records a payment against it. Only once every read on the page has its fresh answer do the
 * actions open, and by then the page already shows that answer (a job someone else took shows as taken first).
 *
 * The lock is global and needs no code in a screen:
 *  - Button (components/Button.tsx) shows itself disabled with the tooltip "Refreshing…".
 *  - installActionGuard() stops a click on any other button, checkbox or select on the page, and gives it the same
 *    tooltip; tokens.css greys them out (html[data-snapshot-shown]).
 *  - Navigation that changes nothing (the menus, tabs, filters, pagers, the Retry button) is marked data-live and
 *    stays usable.
 * The calendar's drag-to-book and drag-to-move check snapshotLocked() themselves (CalendarPage).
 */
import { useSyncExternalStore } from 'react';

export interface ShownSnapshot { savedAt: number; failed: boolean; retry: () => void }

const shown = new Map<number, ShownSnapshot>();
const listeners = new Set<() => void>();
let nextId = 1;
let version = 0;

function changed() {
  version++;
  if (typeof document !== 'undefined') document.documentElement.toggleAttribute('data-snapshot-shown', shown.size > 0);
  listeners.forEach(l => l());
}

export const snapshotSlot = () => nextId++;

export function showSnapshot(id: number, s: ShownSnapshot) { shown.set(id, s); changed(); }

export function hideSnapshot(id: number) { if (shown.delete(id)) changed(); }

export const snapshotLocked = () => shown.size > 0;

export function snapshotState(): { savedAt: number; failed: boolean } | null {
  if (!shown.size) return null;
  let savedAt = Infinity, failed = false;
  for (const s of shown.values()) { savedAt = Math.min(savedAt, s.savedAt); failed ||= s.failed; }
  return { savedAt, failed };
}

export function retrySnapshots() { [...shown.values()].filter(s => s.failed).forEach(s => s.retry()); }

export function subscribeSnapshots(fn: () => void) { listeners.add(fn); return () => { listeners.delete(fn); }; }

export function useSnapshotView(): number {
  return useSyncExternalStore(subscribeSnapshots, () => version, () => version);
}

export function useSnapshotLock(): boolean {
  useSnapshotView();
  return snapshotLocked();
}

export const REFRESHING = 'Refreshing…';

const ACTION = 'button, [role="button"], [role="menuitem"], [role="switch"], [role="checkbox"], input[type="checkbox"], input[type="radio"], input[type="submit"], select';

interface ElementLike { closest(selector: string): ElementLike | null }

export function lockedControl<T extends ElementLike>(target: T | null): T | null {
  if (!snapshotLocked() || !target || typeof target.closest !== 'function') return null;
  const control = target.closest(ACTION) as T | null;
  if (!control) return null;
  if (!control.closest('[data-app-main], [role="dialog"], [aria-modal="true"]')) return null;
  if (control.closest('[data-live], [role="tablist"], [role="tab"], nav')) return null;
  return control;
}

export function installActionGuard(doc: Document = document) {
  const stop = (e: Event) => {
    if (!lockedControl(e.target as Element | null)) return;
    e.preventDefault();
    e.stopImmediatePropagation();
  };
  doc.addEventListener('click', stop, true);
  doc.addEventListener('change', stop, true);
  doc.addEventListener('submit', e => {
    const form = e.target as Element | null;
    if (!snapshotLocked() || !form || typeof form.closest !== 'function' || form.closest('[data-live]')) return;
    if (!form.closest('[data-app-main], [role="dialog"], [aria-modal="true"]')) return;
    e.preventDefault();
    e.stopImmediatePropagation();
  }, true);
  doc.addEventListener('mouseover', e => {
    const c = lockedControl(e.target as HTMLElement | null) as HTMLElement | null;
    if (!c || c.dataset.snapshotTitle !== undefined) return;
    c.dataset.snapshotTitle = c.getAttribute('title') ?? '';
    c.setAttribute('title', REFRESHING);
  }, true);
  subscribeSnapshots(() => {
    if (snapshotLocked()) return;
    doc.querySelectorAll<HTMLElement>('[data-snapshot-title]').forEach(c => {
      const own = c.dataset.snapshotTitle;
      if (own) c.setAttribute('title', own); else c.removeAttribute('title');
      delete c.dataset.snapshotTitle;
    });
  });
}
