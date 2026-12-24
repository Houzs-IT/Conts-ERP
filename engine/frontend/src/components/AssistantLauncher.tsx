import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useLocation } from "react-router-dom";
import { useAuth } from "../auth/AuthContext";
import { canUseAssistant } from "../auth/assistantAccess";
import { cn } from "../lib/utils";
import { useAssistantPanel } from "./AssistantPanelContext";
import {
  DISC_SIZE_PX,
  DRAG_THRESHOLD_PX,
  assistantLauncherStorageKey,
  clampOffset,
  readStoredOffset,
  type Offset,
} from "./assistantLauncherPosition";

export function AssistantLauncher() {
  const { user } = useAuth();
  const { toggle } = useAssistantPanel();
  const location = useLocation();

  const btnRef = useRef<HTMLButtonElement | null>(null);
  const [pos, setPos] = useState<Offset>(() =>
    clampOffset(
      readStoredOffset(),
      DISC_SIZE_PX,
      DISC_SIZE_PX,
      window.innerWidth,
      window.innerHeight,
    ),
  );
  const latestPos = useRef(pos);
  useEffect(() => {
    latestPos.current = pos;
  }, [pos]);

  const gesture = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    startRight: number;
    startBottom: number;
    moved: boolean;
  } | null>(null);
  const suppressClick = useRef(false);

  const discSize = () => {
    const r = btnRef.current?.getBoundingClientRect();
    return { w: r?.width || DISC_SIZE_PX, h: r?.height || DISC_SIZE_PX };
  };

  useEffect(() => {
    const onResize = () => {
      const { w, h } = discSize();
      setPos((p) => clampOffset(p, w, h, window.innerWidth, window.innerHeight));
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  const onPointerDown = useCallback((e: React.PointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0 && e.pointerType === "mouse") return;
    suppressClick.current = false;
    btnRef.current?.setPointerCapture(e.pointerId);
    gesture.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      startRight: pos.right,
      startBottom: pos.bottom,
      moved: false,
    };
  }, [pos]);

  const onPointerMove = useCallback((e: React.PointerEvent<HTMLButtonElement>) => {
    const g = gesture.current;
    if (!g || g.pointerId !== e.pointerId) return;
    const dx = e.clientX - g.startX;
    const dy = e.clientY - g.startY;
    if (!g.moved && Math.hypot(dx, dy) < DRAG_THRESHOLD_PX) return;
    g.moved = true;
    const { w, h } = discSize();
    setPos(
      clampOffset(
        { right: g.startRight - dx, bottom: g.startBottom - dy },
        w,
        h,
        window.innerWidth,
        window.innerHeight,
      ),
    );
  }, []);

  const endGesture = useCallback((e: React.PointerEvent<HTMLButtonElement>) => {
    const g = gesture.current;
    if (!g || g.pointerId !== e.pointerId) return;
    try {
      btnRef.current?.releasePointerCapture(e.pointerId);
    } catch {
      // capture may already be gone (e.g. pointercancel) — harmless
    }
    if (g.moved) {
      suppressClick.current = true;
      try {
        const key = assistantLauncherStorageKey();
        if (key) localStorage.setItem(key, JSON.stringify(latestPos.current));
      } catch {
        // quota / privacy mode — the disc simply won't remember; not fatal
      }
    }
    gesture.current = null;
  }, []);

  const onClick = useCallback(() => {
    if (suppressClick.current) {
      suppressClick.current = false;
      return;
    }
    toggle();
  }, [toggle]);

  if (!user || !canUseAssistant(user)) return null;
  if (location.pathname.startsWith("/driver")) return null;

  if (typeof document === "undefined") return null;

  const node = (
    <button
      ref={btnRef}
      type="button"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endGesture}
      onPointerCancel={endGesture}
      onClick={onClick}
      aria-label="Open Assistant"
      title="Assistant — drag to reposition"
      style={{ right: pos.right, bottom: pos.bottom, touchAction: "none" }}
      className={cn(
        "fixed z-40 inline-flex h-14 w-14 items-center justify-center rounded-full",
        "border border-border bg-surface-dim shadow-slab",
        "cursor-grab active:cursor-grabbing select-none touch-none",
        "transition-transform duration-200 hover:scale-105 hover:bg-border-subtle active:scale-95",
        "focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/50",
      )}
    >
      <span className="pointer-events-none relative inline-flex h-[45px] w-[45px]">
        <img
          src="/assistant-bot.png"
          alt=""
          draggable={false}
          className="h-full w-full select-none"
        />
        <span aria-hidden className="hz-bot-lid" style={{ left: "29.2%", top: "47.8%" }} />
        <span aria-hidden className="hz-bot-lid" style={{ left: "58.5%", top: "47.8%" }} />
      </span>
    </button>
  );

  return createPortal(node, document.body);
}

export default AssistantLauncher;
