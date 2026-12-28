export function followBox(box: HTMLElement, bar: HTMLElement, fill: HTMLElement, view: HTMLElement | null): () => void {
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
