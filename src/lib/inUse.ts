/** Is there anything on this page that loading it again would throw away? Asked before a new version loads while the
 *  person is still on the page (lib/newVersion.ts). It leans towards yes. Forms that keep typing or files outside a
 *  field say so themselves (lib/unsavedWork.ts). */
import { savedSince } from './onTheWay';

const FIELD = 'input:not([type=hidden]):not([type=button]):not([type=submit]):not([type=reset]), textarea, select, [contenteditable]:not([contenteditable="false"])';
const DIALOGS = '[role="dialog"], [role="alertdialog"], dialog[open]';

type Field = Element & { type?: string; value?: string };

const touched = new Set<Field>();
/** When a file was last picked, dropped or pasted on this screen: it may be held where no field shows it. */
let filesAt: number | null = null;
/** The person has done something on this screen besides scrolling and following links. Own drop-downs, switches, chips
 *  and in-page Edit buttons leave nothing a field watcher could find, and a camera is opened before any photo exists. */
let acted = false;

/** A field emptied again (a cleared search box) holds nothing. A tick is a change. */
function holdsSomething(el: Field): boolean {
  if (el.type === 'checkbox' || el.type === 'radio') return true;
  return (el.value ?? el.textContent ?? '').trim() !== '';
}

/** Another screen: what was done on the last one went with it. */
export function forgetScreen(): void {
  acted = false;
  filesAt = null;
}

/** The update bar is about to ask a question: what is pressed to answer it is not doing something on the screen. Call
 *  the returned function once it is answered. */
export function beforeQuestion(): () => void {
  const was = acted;
  return () => { acted = was; };
}

export function watchFields(doc: Document): () => void {
  const note = (e: Event) => {
    acted = true;
    const el = e.target as Field | null;
    if (!el?.matches?.(FIELD)) return;
    if (el.type === 'file') filesAt = performance.now();
    else touched.add(el);
  };
  const press = (e: Event) => {
    if (!(e.target as Element | null)?.closest?.('a[href], [data-new-version]')) acted = true;
  };
  const key = (e: Event) => {
    if ((e.target as Element | null)?.matches?.(FIELD)) acted = true;
  };
  const files = (e: Event) => {
    acted = true;
    const data = (e as Event & { dataTransfer?: DataTransfer; clipboardData?: DataTransfer }).dataTransfer
      ?? (e as Event & { clipboardData?: DataTransfer }).clipboardData;
    if (data?.files?.length) filesAt = performance.now();
  };
  const heard: [string, (e: Event) => void][] = [['input', note], ['change', note], ['click', press], ['keydown', key], ['drop', files], ['paste', files]];
  for (const [type, fn] of heard) doc.addEventListener(type, fn, true);
  return () => {
    for (const [type, fn] of heard) doc.removeEventListener(type, fn, true);
    touched.clear();
    forgetScreen();
  };
}

export const hasActed = (): boolean => acted;

/** Something that would really be lost: typed or ticked, a file not saved since it was picked, an open dialog. */
export function isBeingUsed(doc: Document): boolean {
  // The cursor is in a box.
  if (doc.activeElement?.matches?.(FIELD)) return true;
  if (filesAt !== null && !savedSince(filesAt)) return true;
  for (const el of touched) {
    if (!el.isConnected) touched.delete(el);
    else if (holdsSomething(el)) return true;
  }
  return [...doc.querySelectorAll(DIALOGS)].some(el => el.getClientRects().length > 0);
}

/** Any box with something in it, typed or filled by the browser: the sign-in screen waits for this. */
export function hasFilledBox(doc: Document): boolean {
  return [...doc.querySelectorAll<Field>(FIELD)].some(el => el.type !== 'checkbox' && el.type !== 'radio' && holdsSomething(el));
}
