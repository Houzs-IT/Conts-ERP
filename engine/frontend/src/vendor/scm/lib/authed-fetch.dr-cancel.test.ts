import { describe, expect, it } from 'vitest';
import { humanApiError } from './authed-fetch';

describe('Delivery Return cancel refusals', () => {
  it('a re-shipped return names the Delivery Order to cancel first', () => {
    const msg = humanApiError(409, JSON.stringify({ error: 'cancel_over_delivers', message: 'x', lines: [] }));
    expect(msg).toMatch(/later Delivery Order already shipped these returned units again/);
    expect(msg).toMatch(/Cancel or reduce that Delivery Order first/);
  });
  it('a failed check says nothing was cancelled', () => {
    expect(humanApiError(503, JSON.stringify({ error: 'cancel_check_failed', message: 'x' }))).toMatch(/it was not cancelled/);
  });
});
