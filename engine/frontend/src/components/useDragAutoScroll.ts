import { useEffect, useRef } from "react";

export function useDragAutoScroll(
  getScroller: () => HTMLElement | null,
  edge = 56,
  step = 14,
) {
  const ref = useRef<{ dir: -1 | 0 | 1; timer: number | null }>({ dir: 0, timer: null });
  const stop = () => {
    if (ref.current.timer != null) window.clearInterval(ref.current.timer);
    ref.current = { dir: 0, timer: null };
  };
  const at = (clientY: number) => {
    const wrap = getScroller();
    if (!wrap) return;
    const rect = wrap.getBoundingClientRect();
    const dir: -1 | 0 | 1 = clientY < rect.top + edge ? -1 : clientY > rect.bottom - edge ? 1 : 0;
    if (dir === ref.current.dir) return;
    stop();
    if (dir !== 0) ref.current = { dir, timer: window.setInterval(() => { wrap.scrollTop += dir * step; }, 16) };
  };
  useEffect(() => () => { if (ref.current.timer != null) window.clearInterval(ref.current.timer); }, []);
  return { at, stop };
}
