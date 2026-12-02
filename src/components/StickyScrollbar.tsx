import { useEffect, useRef, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { followBox } from '../lib/stickyScrollbar';

/** A sideways-scrolling box's left-right scroll bar, kept at the bottom of the page while the box's own bar is below
 *  the fold (src/lib/stickyScrollbar.ts). Render it beside the box, given the box's ref. It is a copy for the
 *  pointer: hidden from screen readers and out of the Tab order (Chrome makes a scroller with nothing focusable in it
 *  a Tab stop), as the box itself scrolls by keyboard. */
export function StickyScrollbar({ target }: { target: RefObject<HTMLElement> }) {
  const bar = useRef<HTMLDivElement>(null);
  const fill = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const box = target.current;
    if (!box || !bar.current || !fill.current) return;
    return followBox(box, bar.current, fill.current, box.closest<HTMLElement>('[data-app-main]'));
  }, [target]);
  return createPortal(
    <div ref={bar} aria-hidden tabIndex={-1} className="fixed invisible z-[10] overflow-x-auto overflow-y-hidden bg-card">
      <div ref={fill} className="h-px" />
    </div>,
    document.body,
  );
}
