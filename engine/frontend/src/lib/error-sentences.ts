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

const NO_CONNECTION_SENTENCE = 'The system did not answer. Check your connection, then try again.';

const FIELD_WORDS: Readonly<Record<string, string>> = {
  so: 'sales order', do: 'delivery order', po: 'purchase order', grn: 'goods receipt', pi: 'purchase invoice',
  si: 'sales invoice', pv: 'payment voucher', doc: 'document', no: 'number', qty: 'quantity', desc: 'description',
};
const UNIT_SUFFIXES: ReadonlySet<string> = new Set(['sen', 'rm', 'id']);
const FIELD_KEY = /(^|[^\w@./-])([a-z]{2,}(?:_[a-z0-9]+|[A-Z][a-z0-9]*)+)(?![\w@/-]|\.\w)/g;

function wordsForFieldKey(fieldKey: string): string {
  const parts = fieldKey.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase().split('_');
  while (parts.length > 1 && UNIT_SUFFIXES.has(parts[parts.length - 1] ?? '')) parts.pop();
  return parts.map((part) => FIELD_WORDS[part] ?? part).join(' ');
}

export function plainFieldWords(sentence: string): string {
  const plain = sentence
    .replace(/\s*\(got (?:undefined|null|NaN)\)/g, '')
    .replace(FIELD_KEY, (_match, before: string, fieldKey: string) => `${before}${wordsForFieldKey(fieldKey)}`)
    .replace(/(^|[^\w-])qty(?![\w-])/g, '$1quantity');
  return plain === sentence ? sentence : plain.charAt(0).toUpperCase() + plain.slice(1);
}

const CONNECTION_FAILURE = /^(?:TypeError: )?(?:Failed to fetch|Load failed|NetworkError\b.*|fetch failed)\.?$/i;
const PROGRAM_FAILURE = /^(?:[A-Z]\w*Error|DOMException)\b|is not a function|is not defined|Cannot read propert|Unexpected token|^\s*[{<[]|^\d{3}\s*:|\[object |violates|constraint|null value in|permission denied for|syntax error|duplicate key|does not exist \(|PGRST|SQLSTATE/;
const MACHINE_CODE = /^[a-z][a-z0-9_]*$/;
const PROGRAM_ERROR_NAMES: ReadonlySet<string> = new Set(['TypeError', 'ReferenceError', 'SyntaxError', 'RangeError']);

function messageOf(error: unknown): string {
  if (typeof error === 'string') return error;
  if (typeof error !== 'object' || error === null || !('message' in error)) return '';
  return typeof error.message === 'string' ? error.message : '';
}

export function userErrorText(error: unknown, fallback: string): string {
  const message = messageOf(error).trim();
  if (CONNECTION_FAILURE.test(message)) return NO_CONNECTION_SENTENCE;
  if (MACHINE_CODE.test(message)) return sentenceForCode(message) ?? fallback;
  if (!message || PROGRAM_FAILURE.test(message)) return fallback;
  if (error instanceof Error && PROGRAM_ERROR_NAMES.has(error.name)) return fallback;
  return plainFieldWords(message);
}
