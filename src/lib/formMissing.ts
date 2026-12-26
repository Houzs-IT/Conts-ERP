// Experience walk card F4: a form says everything it still needs at once, marks each thing at its field, and takes the
// person to the first, instead of one message per press.

/** One sentence naming every thing still to fix, in the order of the form, or null when nothing is. */
export function fixSentence(things: readonly (string | false | null | undefined)[]): string | null {
  const list = [...new Set(things.filter((t): t is string => typeof t === 'string' && t.trim() !== ''))];
  if (list.length === 0) return null;
  if (list.length === 1) return `Check ${list[0]}.`;
  return `Check ${list.length} things: ${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}.`;
}

/** Scrolls the first field marked missing (aria-invalid="true", or a line with data-missing="true") inside `root` into
 *  view and puts the cursor in the field. Call it after the render that marked them. */
export function scrollToFirstMissing(root: HTMLElement | null | undefined): void {
  const first = root?.querySelector<HTMLElement>('[aria-invalid="true"], [data-missing="true"]');
  if (!first) return;
  first.scrollIntoView({ block: 'center', behavior: 'smooth' });
  const field = first.matches('input, select, textarea, button') ? first : first.closest('div')?.querySelector<HTMLElement>('input, select, textarea, button');
  field?.focus({ preventScroll: true });
}
