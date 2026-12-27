// Experience walk card F4: a form names every field it still needs in one sentence, marks each one at the field, and
// takes the person to the first, instead of one sentence at a time at the bottom of the form.

/** One sentence naming every missing field, or null when nothing is missing. Blanks and repeats are dropped. */
export function missingFieldsMessage(fields: ReadonlyArray<string | false | null | undefined>): string | null {
  const list = [...new Set(fields.filter((f): f is string => typeof f === 'string' && f.trim() !== ''))];
  if (list.length === 0) return null;
  if (list.length === 1) return `Fill in ${list[0]}.`;
  return `Fill in ${list.length} fields: ${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}.`;
}

/** The red edge of a field that is still missing, the one the receipt and invoice pick screens use. */
export const MISSING_FIELD_STYLE = { borderColor: 'var(--c-festive-b)' } as const;

/** Scrolls the first field marked missing (aria-invalid="true", or a wrapper with data-missing="true") inside `root`
 *  into view and puts the cursor in it. Call it after the render that marked the fields. */
export function scrollToFirstMissing(root: ParentNode | null | undefined): void {
  const first = root?.querySelector<HTMLElement>('[aria-invalid="true"], [data-missing="true"]');
  if (!first) return;
  // jsdom has no scrollIntoView; every browser does.
  if ('scrollIntoView' in first) first.scrollIntoView({ block: 'center', behavior: 'smooth' });
  const target = first.matches('input, select, textarea, button')
    ? first
    : first.querySelector<HTMLElement>('input, select, textarea, button');
  target?.focus({ preventScroll: true });
}
