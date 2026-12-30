// ----------------------------------------------------------------------------
// A rejected form body, as the problems list the browser already shows.
//
// Routes used to answer a failed schema check with `issues: parsed.error.issues`
// or `reason: parsed.error.message` (zod's raw JSON). The browser cannot show
// either, so the operator read "The details you entered were not accepted" and
// had to guess which box was wrong. The same refusal now carries the aggregated
// `validation_failed` + `problems[]` shape (shared/so-save-problems.ts) that
// authed-fetch.ts parseSaveProblems renders one line per problem, e.g.
// "Payment 2: amount must be more than 0" (audit 20 Nov 2026).
// ----------------------------------------------------------------------------

import type { ZodError, ZodIssue } from 'zod';
import { validationFailedBody, type SaveProblem } from '../shared/so-save-problems';

export type FormProblemOptions = {
  /** What one row of an array is called, for paths that start with an index ("Payment" -> "Payment 2"). */
  rowNoun?: string;
  /** Plain names for fields whose key does not read well on its own ({ paidAt: 'payment date' }). */
  labels?: Record<string, string>;
};

/** `amountSen` -> "amount", `paymentMethod` -> "payment method", `trip_date` -> "trip date". */
export function fieldWords(key: string, labels: Record<string, string> = {}): string {
  if (Object.hasOwn(labels, key)) return labels[key]!;
  const words = key
    .replace(/(Sen|_sen)$/, '')
    .replace(/Id$/, ' ID')
    .replace(/_/g, ' ')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .trim()
    .toLowerCase();
  return words.replace(/\bid\b/g, 'ID') || 'value';
}

const TYPE_WORDS: Record<string, string> = {
  string: 'text', number: 'a number', int: 'a whole number', boolean: 'yes or no',
  date: 'a date', array: 'a list', object: 'a set of details', record: 'a set of details',
};

const NUMBER_ORIGINS = new Set<string>(['number', 'int', 'bigint']);
const FORMAT_WORDS: Record<string, string> = { guid: 'reference', uuid: 'reference' };

function issueWords(i: ZodIssue): string {
  switch (i.code) {
    case 'invalid_type':
      // zod 4 tells what it received only in its own message.
      if (/received (undefined|null)$/.test(i.message)) return 'is missing';
      return `must be ${TYPE_WORDS[i.expected] ?? i.expected}`;
    case 'too_small': {
      const min = Number(i.minimum);
      if (i.origin === 'string') return min <= 1 ? 'cannot be empty' : `must be at least ${min} characters`;
      if (i.origin === 'array') return `needs at least ${min} ${min === 1 ? 'entry' : 'entries'}`;
      if (NUMBER_ORIGINS.has(i.origin)) return i.inclusive ? `must be at least ${min}` : `must be more than ${min}`;
      return 'is too small';
    }
    case 'too_big': {
      const max = Number(i.maximum);
      if (i.origin === 'string') return `must be at most ${max} characters`;
      if (i.origin === 'array') return `can have at most ${max} ${max === 1 ? 'entry' : 'entries'}`;
      if (NUMBER_ORIGINS.has(i.origin)) return i.inclusive ? `must be at most ${max}` : `must be less than ${max}`;
      return 'is too big';
    }
    case 'invalid_value':
      return i.values.length === 1 ? `must be ${String(i.values[0])}` : `must be one of: ${i.values.map(String).join(', ')}`;
    case 'invalid_format':
      return i.format === 'regex' ? 'is not in the right format' : `is not a valid ${FORMAT_WORDS[i.format] ?? i.format}`;
    case 'not_multiple_of':
      return `must be a multiple of ${String(i.divisor)}`;
    case 'unrecognized_keys':
      return `includes ${i.keys.length === 1 ? 'an input' : 'inputs'} this form does not use (${i.keys.map((key) => fieldWords(key)).join(', ')})`;
    case 'custom':
      return i.message && i.message !== 'Invalid input' ? i.message : 'is not valid';
    default:
      return 'is not valid';
  }
}

/** Where the problem is, in words: ['payments', 1, 'amountSen'] with rowNoun "Payment" -> "Payment 2: amount". */
function placeWords(path: ReadonlyArray<PropertyKey>, opts: FormProblemOptions): string {
  const parts: string[] = [];
  let field: string | null = null;
  for (const seg of path) {
    if (typeof seg === 'number') parts.push(`${opts.rowNoun ?? (field ? capitalise(singular(field)) : 'Row')} ${seg + 1}`);
    else field = String(seg);
  }
  const last = path[path.length - 1];
  const name = typeof last === 'string' ? fieldWords(last, opts.labels) : null;
  if (parts.length === 0) return name ? capitalise(name) : 'This form';
  return name ? `${parts.join(', ')}: ${name}` : parts.join(', ');
}

const capitalise = (s: string): string => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);
const singular = (s: string): string => fieldWords(s).replace(/ies$/, 'y').replace(/s$/, '');

/** Every issue of a failed schema check as one plain sentence each. */
export function zodProblems(error: ZodError, opts: FormProblemOptions = {}): SaveProblem[] {
  return error.issues.map((i) => {
    const last = i.path[i.path.length - 1];
    return {
      code: i.code,
      message: `${placeWords(i.path, opts)} ${issueWords(i)}.`,
      ...(typeof last === 'string' ? { field: last } : {}),
    };
  });
}

/** The refusal body for a failed schema check: the same `validation_failed` shape as the SO save gates, which
    authed-fetch.ts renders one line per problem. */
export function zodValidationFailedBody(error: ZodError, opts: FormProblemOptions = {}): ReturnType<typeof validationFailedBody> {
  return validationFailedBody(zodProblems(error, opts));
}
