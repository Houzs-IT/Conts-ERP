import { useEffect, useRef, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { followBox } from '../lib/stickyScrollbar';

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
