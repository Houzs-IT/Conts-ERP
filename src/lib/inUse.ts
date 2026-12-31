/** Is there anything on this page that loading it again would throw away? Asked before a new version loads while the
 *  person is still on the page (lib/newVersion.ts). It leans towards yes. Forms that keep typing or files outside a
 *  field say so themselves (lib/unsavedWork.ts). */

const FIELD = 'input:not([type=hidden]):not([type=button]):not([type=submit]):not([type=reset]), textarea, select, [contenteditable]:not([contenteditable="false"])';
const DIALOGS = '[role="dialog"], [role="alertdialog"], dialog[open]';

type Field = Element & { type?: string; value?: string };

const touched = new Set<Field>();
/** The address where a file was picked, dropped or pasted: it may be held where no field shows it. */
let filesAt: string | null = null;

/** A field emptied again (a cleared search box) holds nothing. A tick or a picked file is a change. */
function holdsSomething(el: Field): boolean {
  if (el.type === 'checkbox' || el.type === 'radio' || el.type === 'file') return true;
  return (el.value ?? el.textContent ?? '').trim() !== '';
}

export function watchFields(doc: Document, address: () => string): () => void {
  const note = (e: Event) => {
    const el = e.target as Field | null;
    if (!el?.matches?.(FIELD)) return;
    touched.add(el);
    if (el.type === 'file') filesAt = address();
  };
  const files = (e: Event) => {
    const data = (e as Event & { dataTransfer?: DataTransfer; clipboardData?: DataTransfer }).dataTransfer
      ?? (e as Event & { clipboardData?: DataTransfer }).clipboardData;
    if (data?.files?.length) filesAt = address();
  };
  const heard: [string, (e: Event) => void][] = [['input', note], ['change', note], ['drop', files], ['paste', files]];
  for (const [type, fn] of heard) doc.addEventListener(type, fn, true);
  return () => {
    for (const [type, fn] of heard) doc.removeEventListener(type, fn, true);
    touched.clear();
    filesAt = null;
  };
}

export function isBeingUsed(doc: Document, address: string): boolean {
  // The cursor is in a box.
  if (doc.activeElement?.matches?.(FIELD)) return true;
  if (filesAt === address) return true;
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
