/** Follow a mouse press sideways until it is let go, wherever that happens. */
export function dragX(start: { clientX: number }, onMove: (dx: number) => void, onEnd: () => void) {
  const move = (e: MouseEvent) => onMove(e.clientX - start.clientX);
  const end = () => {
    window.removeEventListener("mousemove", move);
    window.removeEventListener("mouseup", end);
    window.removeEventListener("blur", end);
    onEnd();
  };
  window.addEventListener("mousemove", move);
  window.addEventListener("mouseup", end);
  window.addEventListener("blur", end);
}
