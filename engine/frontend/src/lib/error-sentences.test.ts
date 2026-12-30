import { describe, expect, it } from 'vitest';
import { humanApiError } from '../vendor/scm/lib/authed-fetch';
import { humanHttpMessage } from '../api/client';
import { nextStepForStatus, plainFieldWords, userErrorText, wordsAndNextStep } from './error-sentences';

const body = (o: unknown) => JSON.stringify(o);

describe('every refusal reads as a sentence with what to do', () => {
  it('an unwritten code at 409 gives its words and the next step, not the bare status line', () => {
    const shown = humanApiError(409, body({ error: 'zz_unknown_refusal' }));
    expect(shown).toBe(`Zz unknown refusal. ${nextStepForStatus(409)}`);
  });
  it('a sentence put in error itself is shown', () => {
    expect(humanApiError(409, body({ error: 'This bill is already booked as PI-0012.' }))).toBe('This bill is already booked as PI-0012.');
  });
  it('the other client does the same for an unwritten code', () => {
    expect(humanHttpMessage(404, body({ error: 'zz_unknown_refusal' }))).toBe(wordsAndNextStep(404, 'zz_unknown_refusal'));
  });
  it('a file that is too large says so', () => {
    expect(humanApiError(413, '<html>Payload Too Large</html>')).toMatch(/too large/i);
  });
  it('database text is still never shown', () => {
    expect(humanApiError(500, body({ error: 'duplicate key value violates unique constraint "x"' }))).not.toMatch(/constraint/);
  });
});

describe('code names never reach staff', () => {
  it('turns field names into words', () => {
    expect(plainFieldWords('discountSen must be a whole number.')).toBe('Discount must be a whole number.');
    expect(plainFieldWords('so_id is required.')).toBe('Sales order is required.');
    expect(plainFieldWords('Enter a qty above 0 (got undefined)')).toBe('Enter a quantity above 0');
  });
  it('leaves an email address as it is', () => {
    expect(plainFieldWords('Write to first_last@example.com.')).toBe('Write to first_last@example.com.');
  });
  it('shows a sentence, and the fallback for a code or a program failure', () => {
    expect(userErrorText(new Error('This bill is already booked.'), 'Try again.')).toBe('This bill is already booked.');
    expect(userErrorText(new Error('secret_too_short'), 'Try again.')).toBe('The shared secret is too short. Use a longer secret.');
    expect(userErrorText(new Error('zz_unknown_refusal'), 'Try again.')).toBe('Try again.');
    expect(userErrorText(new Error('permission denied for table entity_audit_log'), 'Try again.')).toBe('Try again.');
    expect(userErrorText(new TypeError('x is not a function'), 'Try again.')).toBe('Try again.');
    expect(userErrorText(undefined, 'Try again.')).toBe('Try again.');
  });
  it('says the system did not answer when the request never arrived', () => {
    expect(userErrorText(new TypeError('Failed to fetch'), 'Try again.')).toBe('The system did not answer. Check your connection, then try again.');
  });
});
