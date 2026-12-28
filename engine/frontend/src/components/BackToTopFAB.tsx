import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useLocation } from "react-router-dom";
import { ArrowUp } from "lucide-react";
import { cn } from "../lib/utils";

const SCROLL_THRESHOLD = 80;

export function BackToTopFAB() {
  const [visible, setVisible] = useState(false);
  const scrollElRef = useRef<HTMLElement | null>(null);
  const location = useLocation();

  useEffect(() => {
    const main = document.querySelector("main");
    scrollElRef.current = main;
    if (!main) return;
    const onScroll = () => setVisible(main.scrollTop > SCROLL_THRESHOLD);
    onScroll();
    main.addEventListener("scroll", onScroll, { passive: true });
    return () => main.removeEventListener("scroll", onScroll);
  }, []);

  useEffect(() => {
    setVisible(false);
  }, [location.pathname]);

  if (location.pathname.startsWith("/driver")) return null;
  if (!visible) return null;

  const scrollToTop = () => {
    scrollElRef.current?.scrollTo({ top: 0, behavior: "smooth" });
  };

  const node = (
    <button
      onClick={scrollToTop}
      aria-label="Back to top"
      title="Back to top"
      className={cn(
        "fixed z-40 inline-flex h-9 w-9 items-center justify-center rounded-lg",
        "border border-border/70 bg-surface/70 text-ink-muted backdrop-blur-sm",
        "transition-[color,background-color,border-color,transform] duration-200 hover:bg-surface hover:text-primary hover:border-primary/40 active:scale-[0.96]",
        "right-4 bottom-[calc(9.5rem+env(safe-area-inset-bottom))]",
        "lg:right-5 lg:bottom-[76px]",
      )}
    >
      <ArrowUp size={16} strokeWidth={2.4} />
    </button>
  );

  if (typeof document === "undefined") return null;
  return createPortal(node, document.body);
}
