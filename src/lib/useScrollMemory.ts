import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react';
import { useNavigationType } from 'react-router-dom';

const KEY = 'conts.scroll';
type Saved = Record<string, Record<string, number>>;

function read(): Saved {
  try { return JSON.parse(sessionStorage.getItem(KEY) ?? '{}') as Saved; } catch { return {}; }
}
function write(all: Saved) {
  try { sessionStorage.setItem(KEY, JSON.stringify(all)); } catch { /* storage blocked: positions simply are not kept */ }
}

function snapshot(main: HTMLElement): Record<string, number> {
  const pos: Record<string, number> = { main: main.scrollTop };
  main.querySelectorAll<HTMLElement>('[data-keep-scroll]').forEach(el => { if (el.scrollTop) pos[el.dataset.keepScroll!] = el.scrollTop; });
  return pos;
}

export function useScrollMemory(ref: RefObject<HTMLElement | null>, path: string) {
  const navType = useNavigationType();
  const shown = useRef(path);

  useEffect(() => {
    const main = ref.current;
    if (!main) return;
    let t = 0;
    let last: Record<string, number> | null = null;
    const save = () => { if (!last) return; const all = read(); all[path] = last; write(all); last = null; };
    const onScroll = () => { if (shown.current !== path) return; last = snapshot(main); window.clearTimeout(t); t = window.setTimeout(save, 150); };
    main.addEventListener('scroll', onScroll, { passive: true, capture: true });
    return () => { window.clearTimeout(t); main.removeEventListener('scroll', onScroll, { capture: true }); save(); };
  }, [ref, path]);

  useLayoutEffect(() => {
    const main = ref.current;
    if (!main) return;
    shown.current = path;
    const want = navType === 'POP' ? read()[path] : undefined;
    main.scrollTop = 0;

    const focusMain = () => {
      const a = document.activeElement;
      if (!a || a === document.body || !a.isConnected) main.focus({ preventScroll: true });
    };
    const ft = window.setTimeout(focusMain, 0);

    if (!want) return () => window.clearTimeout(ft);
    let stopped = false;
    const stop = () => { stopped = true; };
    const opts = { passive: true, capture: true } as const;
    main.addEventListener('wheel', stop, opts);
    main.addEventListener('touchstart', stop, opts);
    window.addEventListener('keydown', stop, opts);
    const started = Date.now();
    let raf = 0;
    const tick = () => {
      if (stopped) return;
      let done = true;
      for (const [k, top] of Object.entries(want)) {
        const el = k === 'main' ? main : main.querySelector<HTMLElement>(`[data-keep-scroll="${CSS.escape(k)}"]`);
        if (!el) { done = false; continue; }
        if (Math.abs(el.scrollTop - top) > 1) {
          el.scrollTop = top;
          if (Math.abs(el.scrollTop - top) > 1) done = false;
        }
      }
      if (!done && Date.now() - started < 4000) raf = requestAnimationFrame(tick);
    };
    tick();
    return () => {
      window.clearTimeout(ft);
      cancelAnimationFrame(raf);
      main.removeEventListener('wheel', stop, opts);
      main.removeEventListener('touchstart', stop, opts);
      window.removeEventListener('keydown', stop, opts);
    };
  }, [ref, path, navType]);
}
