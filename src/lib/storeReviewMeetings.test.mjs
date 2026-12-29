// A request of the store review copy (env.REVIEW) does nothing for meetings, and uses up no turn of the staff's
// timers (functions/_lib/meetingsHub.ts, meetingMail.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

// The functions code imports its siblings without an extension (the bundler adds it); let Node try `.ts`.
register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, next) {
  if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) { try { return await next(s + '.ts', c); } catch {} }
  return next(s, c);
}`));
const { maybePushDirectory } = await import('../../functions/_lib/meetingsHub.ts');
const { mailFromBadge } = await import('../../functions/_lib/meetingMail.ts');

test('a review call does not suppress the next staff call', () => {
  let started = 0;
  const waitUntil = () => { started++; };
  for (const work of [maybePushDirectory, mailFromBadge]) {
    work({ REVIEW: true }, waitUntil);
    assert.equal(started, 0);
    work({}, waitUntil);
    assert.equal(started, 1);
    started = 0;
  }
});
