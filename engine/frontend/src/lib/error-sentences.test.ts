import { describe, expect, it } from 'vitest';
import { humanApiError } from '../vendor/scm/lib/authed-fetch';
import { humanHttpMessage } from '../api/client';
import { nextStepForStatus, wordsAndNextStep } from './error-sentences';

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
