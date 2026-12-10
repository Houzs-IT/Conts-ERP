/** A box that scrolls sideways keeps its left-right scroll bar in sight (chew, 2 Dec 2026, on the Unit report: the
 *  table is taller than the screen below the tiles, so its own bar sat below the fold while the wheel moved its rows).
 *
 *  `bar` is a fixed element holding one child, `fill`. It is laid over the bottom of `view` (the page's scroller, the
 *  shell's main area) with the box's inner width and the box's scroll width, so it scrolls exactly as far: dragging
 *  it moves the box, and it follows the box. It shows only while the box scrolls sideways, some of its rows are in
 *  sight and its own bar is below the bottom of the view. Where scroll bars only appear while scrolling (a trackpad
 *  setting), the box's bar takes no room and none is shown: a swipe already moves the table sideways.
 *  Returns the clean-up. */
export function followBox(box: HTMLElement, bar: HTMLElement, fill: HTMLElement, view: HTMLElement | null): () => void {
  // Each side's scroll event comes a frame after its scrollLeft is set. Without telling an echo of our own setting from
  // a real scroll, the bar's late echo set the box back to where it was a frame ago, mid-way through a wheel or trackpad
  // scroll, cutting its smooth scrolling short every frame: the table stuttered sideways (chew, 10 Dec 2026).
  const echo = new Map<HTMLElement, number>();
  const sync = (from: HTMLElement, to: HTMLElement) => {
    const was = echo.get(from);
    echo.delete(from);
    if (was !== undefined && Math.abs(from.scrollLeft - was) < 1) return;
    if (Math.abs(to.scrollLeft - from.scrollLeft) >= 1) { to.scrollLeft = from.scrollLeft; echo.set(to, to.scrollLeft); }
  };
  const place = () => {
    const cs = getComputedStyle(box);
    const borderTop = parseFloat(cs.borderTopWidth) || 0, borderBottom = parseFloat(cs.borderBottomWidth) || 0;
    const borderLeft = parseFloat(cs.borderLeftWidth) || 0;
    /** The box's own bar: its height less the inside and the borders. */
    const thick = box.offsetHeight - box.clientHeight - borderTop - borderBottom;
    const r = box.getBoundingClientRect();
    const end = view ? view.getBoundingClientRect().bottom : window.innerHeight;
    const show = thick > 0 && box.scrollWidth > box.clientWidth + 1 && r.bottom - borderBottom > end + 1 && r.top + 120 < end;
    bar.style.visibility = show ? 'visible' : 'hidden';
    if (!show) return;
    bar.style.left = `${r.left + borderLeft}px`;
    bar.style.width = `${box.clientWidth}px`;
    bar.style.bottom = `${window.innerHeight - end}px`;
    bar.style.height = `${thick + 1}px`;
    fill.style.width = `${box.scrollWidth}px`;
    sync(box, bar);
  };
  let frame = 0;
  const later = () => { if (!frame) frame = requestAnimationFrame(() => { frame = 0; place(); }); };
  const fromBox = () => sync(box, bar);
  const fromBar = () => sync(bar, box);

  // The box's size, and its table's: a wider table (another detail level, a month loading) scrolls further.
  const sizes = new ResizeObserver(later);
  const watch = () => {
    sizes.disconnect();
    sizes.observe(box);
    for (const child of Array.from(box.children)) sizes.observe(child);
  };
  const swaps = new MutationObserver(() => { watch(); later(); });
  watch();
  swaps.observe(box, { childList: true });
  box.addEventListener('scroll', fromBox, { passive: true });
  bar.addEventListener('scroll', fromBar, { passive: true });
  const scroller: HTMLElement | Window = view ?? window;
  scroller.addEventListener('scroll', later, { passive: true });
  window.addEventListener('resize', later);
  place();
  return () => {
    cancelAnimationFrame(frame);
    sizes.disconnect();
    swaps.disconnect();
    box.removeEventListener('scroll', fromBox);
    bar.removeEventListener('scroll', fromBar);
    scroller.removeEventListener('scroll', later);
    window.removeEventListener('resize', later);
  };
}
