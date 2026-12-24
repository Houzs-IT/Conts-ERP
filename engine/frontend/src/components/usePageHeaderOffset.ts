import { useEffect, useRef } from "react";

export function usePageHeaderOffset() {
  const hostRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const el = hostRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const publish = () => {
      const stickyTop = parseFloat(getComputedStyle(el).top);
      const offset = (Number.isFinite(stickyTop) ? stickyTop : 0) + el.offsetHeight;
      document.documentElement.style.setProperty("--page-header-offset", `${offset}px`);
    };
    publish();
    const ro = new ResizeObserver(publish);
    ro.observe(el);
    window.addEventListener("resize", publish);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", publish);
      document.documentElement.style.removeProperty("--page-header-offset");
    };
  }, []);
  return hostRef;
}
