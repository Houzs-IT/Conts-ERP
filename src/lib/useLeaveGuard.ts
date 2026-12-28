import { useContext, useEffect, useRef } from 'react';
import { UNSAFE_NavigationContext, parsePath, useLocation, type Navigator } from 'react-router-dom';
import { holdUnsavedWork } from './unsavedWork';

export interface Place { pathname: string; search: string }

export function leavesPlace(from: Place, to: Partial<Place>, params: readonly string[]): boolean {
  if (to.pathname && to.pathname !== from.pathname) return true;
  const a = new URLSearchParams(from.search), b = new URLSearchParams(to.search ?? '');
  return params.some(k => a.get(k) !== b.get(k));
}

function historyIndex(): number {
  const state: unknown = window.history.state;
  return typeof state === 'object' && state !== null && 'idx' in state && typeof state.idx === 'number' ? state.idx : 0;
}

let askOpenGuard: (() => Promise<boolean>) | null = null;

export async function confirmLeaving(): Promise<boolean> {
  return askOpenGuard?.() ?? true;
}

export function useLeaveGuard(dirty: boolean, confirmLeave: () => Promise<boolean>, params: readonly string[] = []): void {
  const { navigator } = useContext(UNSAFE_NavigationContext);
  const location = useLocation();
  const latest = useRef({ confirmLeave, params, location, index: 0 });
  useEffect(() => { latest.current = { confirmLeave, params, location, index: historyIndex() }; });

  useEffect(() => {
    if (!dirty) return;
    const releaseWork = holdUnsavedWork();
    const { push, replace } = navigator;
    const onPop = (e: PopStateEvent) => {
      const delta = historyIndex() - latest.current.index;
      if (delta === 0 || !leavesPlace(latest.current.location, window.location, latest.current.params)) return;
      e.stopImmediatePropagation();
      window.history.go(-delta);
      void (async () => { if (await ask()) window.history.go(delta); })();
    };
    const onUnload = (e: BeforeUnloadEvent) => e.preventDefault();
    const release = () => {
      navigator.push = push;
      navigator.replace = replace;
      window.removeEventListener('popstate', onPop, { capture: true });
      window.removeEventListener('beforeunload', onUnload);
      askOpenGuard = null;
      releaseWork();
    };
    const ask = async () => {
      const leave = await latest.current.confirmLeave();
      if (leave) release();
      return leave;
    };
    const guarded = (go: Navigator['push']): Navigator['push'] => (...args) => {
      const [to] = args;
      if (!leavesPlace(window.location, typeof to === 'string' ? parsePath(to) : to, latest.current.params)) { go(...args); return; }
      void (async () => { if (await ask()) go(...args); })();
    };
    navigator.push = guarded(push);
    navigator.replace = guarded(replace);
    window.addEventListener('popstate', onPop, { capture: true });
    window.addEventListener('beforeunload', onUnload);
    askOpenGuard = ask;
    return release;
  }, [dirty, navigator]);
}
