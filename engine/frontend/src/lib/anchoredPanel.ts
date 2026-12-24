import { useLayoutEffect, useMemo, useState, type RefObject } from 'react';

const PANEL_GAP = 4;
const PANEL_MIN_H = 120;
const VIEWPORT_MARGIN = 8;

export type AnchoredPanelPos = {
  left: number;
  width: number;
  top?: number;
  bottom?: number;
  maxHeight: number;
};

export type AnchorRect = {
  top: number;
  bottom: number;
  left: number;
  width: number;
};

export function measureAnchoredPanel(
  anchor: AnchorRect,
  viewportHeight: number,
  maxHeight: number,
): AnchoredPanelPos {
  const below = viewportHeight - anchor.bottom - PANEL_GAP - VIEWPORT_MARGIN;
  const above = anchor.top - PANEL_GAP - VIEWPORT_MARGIN;
  const flipUp = below < Math.min(maxHeight, above);
  return {
    left: anchor.left,
    width: anchor.width,
    top: flipUp ? undefined : anchor.bottom + PANEL_GAP,
    bottom: flipUp ? viewportHeight - anchor.top + PANEL_GAP : undefined,
    maxHeight: Math.max(PANEL_MIN_H, Math.min(maxHeight, flipUp ? above : below)),
  };
}

export function measureFixedWidthPanel(
  anchor: { top: number; bottom: number; left: number },
  width: number,
  viewport: { width: number; height: number },
  maxHeight: number,
): AnchoredPanelPos {
  const pos = measureAnchoredPanel({ ...anchor, width }, viewport.height, maxHeight);
  const maxLeft = viewport.width - width - VIEWPORT_MARGIN;
  return { ...pos, left: Math.max(VIEWPORT_MARGIN, Math.min(pos.left, maxLeft)) };
}

export function useFixedWidthPanel(
  anchor: { top: number; bottom: number; left: number } | null,
  width: number,
  maxHeight: number,
): AnchoredPanelPos | null {
  return useMemo(
    () => (anchor
      ? measureFixedWidthPanel(anchor, width, { width: window.innerWidth, height: window.innerHeight }, maxHeight)
      : null),
    [anchor, width, maxHeight],
  );
}

function samePos(a: AnchoredPanelPos | null, b: AnchoredPanelPos): boolean {
  return (
    a !== null &&
    a.left === b.left &&
    a.width === b.width &&
    a.top === b.top &&
    a.bottom === b.bottom &&
    a.maxHeight === b.maxHeight
  );
}

export function useAnchoredPanel(
  anchorRef: RefObject<HTMLElement | null>,
  open: boolean,
  maxHeight: number,
): AnchoredPanelPos | null {
  const [pos, setPos] = useState<AnchoredPanelPos | null>(null);

  useLayoutEffect(() => {
    if (!open) {
      setPos(null);
      return;
    }
    const update = () => {
      const el = anchorRef.current;
      if (!el) return;
      const next = measureAnchoredPanel(el.getBoundingClientRect(), window.innerHeight, maxHeight);
      setPos((prev) => (samePos(prev, next) ? prev : next));
    };
    update();
    window.addEventListener('scroll', update, true);
    window.addEventListener('resize', update);
    return () => {
      window.removeEventListener('scroll', update, true);
      window.removeEventListener('resize', update);
    };
  }, [anchorRef, open, maxHeight]);

  return pos;
}

export function anchoredPanelStyle(pos: AnchoredPanelPos): React.CSSProperties {
  return {
    position: 'fixed',
    left: pos.left,
    width: pos.width,
    top: pos.top ?? 'auto',
    bottom: pos.bottom ?? 'auto',
    maxHeight: pos.maxHeight,
    zIndex: 1000,
  };
}
