import { useEffect, useState, type ReactNode, type RefObject } from "react";

const CELL_PAD_X = 24;

export function VisibleWidth({ scrollRef, children }: { scrollRef: RefObject<HTMLElement | null>; children: ReactNode }) {
  const [width, setWidth] = useState<number | null>(null);
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const measure = () => setWidth(Math.max(0, el.clientWidth - CELL_PAD_X));
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [scrollRef]);
  return (
    <div className="sticky left-3 break-words" style={width != null ? { width } : undefined}>
      {children}
    </div>
  );
}
