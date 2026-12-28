/* One place that turns a refusal code into a sentence staff can act on (owner, 25 Dec 2026: every refusal and error
   in plain words, so people stop asking IT). Both screen clients (api/client.ts and vendor/scm/lib/authed-fetch.ts)
   ask here after their own hand-written lists and the server's own sentence. */
import { GENERATED_ERROR_SENTENCES } from './error-sentences.generated';

/** The written sentence for a code the server sent without one, or null. */
export function sentenceForCode(code: string): string | null {
  return Object.prototype.hasOwnProperty.call(GENERATED_ERROR_SENTENCES, code) ? GENERATED_ERROR_SENTENCES[code] ?? null : null;
}

/** What to do, by status, for a refusal nobody has written a sentence for yet. */
export function nextStepForStatus(status: number): string {
  if (status === 404) return 'It may have been changed or removed. Go back to the list, refresh, and open it again.';
  if (status === 409) return 'Refresh the page and check it, then try again. If it keeps happening, tell IT what you were doing.';
  if (status === 400 || status === 422) return 'Check what you entered and try again.';
  if (status === 403) return 'Ask your manager if you need this.';
  return 'Please try again. If it keeps happening, tell IT what you were doing.';
}

/** A code's own words ("po_not_receivable" -> "Po not receivable") followed by what to do: the last resort, still
 *  better than a line that says nothing about which check stopped the save. */
export function wordsAndNextStep(status: number, code: string): string {
  const words = code.trim().replace(/_+/g, ' ').trim();
  if (!words) return nextStepForStatus(status);
  return `${words.charAt(0).toUpperCase()}${words.slice(1)}. ${nextStepForStatus(status)}`;
}
