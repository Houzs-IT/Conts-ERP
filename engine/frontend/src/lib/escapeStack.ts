import { useEffect, useRef } from "react";

const stack: { run: () => void }[] = [];

function onKeyDown(e: KeyboardEvent) {
  if (e.key !== "Escape" || e.isComposing) return;
  const top = stack[stack.length - 1];
  if (!top) return;
  e.preventDefault();
  e.stopImmediatePropagation();
  top.run();
}

export function pushEscape(run: () => void): () => void {
  if (stack.length === 0) window.addEventListener("keydown", onKeyDown, true);
  const entry = { run };
  stack.push(entry);
  return () => {
    const i = stack.indexOf(entry);
    if (i >= 0) stack.splice(i, 1);
    if (stack.length === 0) window.removeEventListener("keydown", onKeyDown, true);
  };
}

export function useEscapeLayer(onEscape: () => void, active = true): void {
  const latest = useRef(onEscape);
  latest.current = onEscape;
  useEffect(() => {
    if (!active) return;
    return pushEscape(() => latest.current());
  }, [active]);
}
