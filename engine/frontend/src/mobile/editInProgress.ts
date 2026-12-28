// Is there something on screen that swapping one component tree for the other would throw away?
// Asked by useIsMobile before it follows a fold or a rotation. It leans towards yes.

import { hasUnsavedWork } from "../lib/unsavedWork";

/** Fields the person has typed in, chosen from or attached a file to. They stop counting once gone from the page. */
const touched = new Set<Element>();

const isField = (el: Element): boolean => el.matches("input, textarea, select, [contenteditable]:not([contenteditable='false'])");

/** A field emptied again (a cleared search box) holds nothing. A file input is emptied by its own handler. */
function holdsSomething(el: Element): boolean {
  if (el instanceof HTMLInputElement) return el.type === "file" || el.value !== "";
  if (el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) return el.value !== "";
  return el.textContent.trim() !== "";
}

/** A closed drawer can stay in the page: faded out, click-through or slid off the side. */
function isShowing(el: Element): boolean {
  if (el.closest('[aria-hidden="true"]')) return false;
  const style = getComputedStyle(el);
  if (style.display === "none" || style.visibility === "hidden" || style.pointerEvents === "none") return false;
  const box = el.getBoundingClientRect();
  return box.width === 0 || (box.left < window.innerWidth && box.right > 0);
}

/** `.sheet-bd` is the phone screens' own bottom sheet (mobile.css). */
const SHEETS = '[role="dialog"], [role="alertdialog"], dialog[open], .sheet-bd';

export function isBeingEdited(): boolean {
  if (hasUnsavedWork(window.location)) return true;
  // The keyboard is up.
  const focused = document.activeElement;
  if (focused && isField(focused)) return true;
  for (const el of touched) {
    if (!el.isConnected) touched.delete(el);
    else if (holdsSomething(el)) return true;
  }
  return [...document.querySelectorAll(SHEETS)].some(isShowing);
}

export function watchEdits(): () => void {
  const note = (e: Event) => {
    if (e.target instanceof Element && isField(e.target)) touched.add(e.target);
  };
  document.addEventListener("input", note, true);
  document.addEventListener("change", note, true);
  return () => {
    document.removeEventListener("input", note, true);
    document.removeEventListener("change", note, true);
    touched.clear();
  };
}
