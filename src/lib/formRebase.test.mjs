// node --test src/lib/formRebase.test.mjs. A settings form filled from a kept copy follows the newer answer where it
// was not edited, and is not saveable without a good read.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rebaseForm, saveBlocked } from './formRebase.ts';

const kept = { company: { name: 'ZZ OLD', phone: '1' }, security: { minutes: 5 } };
const newer = { company: { name: 'ZZ NEW', phone: '2' }, security: { minutes: 9 } };

test('an untouched form takes the newer values', () => {
  assert.deepEqual(rebaseForm(kept, kept, newer), newer);
});

test('a field being edited keeps what was typed; the rest of its section still follows', () => {
  const typing = { ...kept, company: { ...kept.company, name: 'ZZ TYPED' } };
  assert.deepEqual(rebaseForm(typing, kept, newer), { company: { name: 'ZZ TYPED', phone: '2' }, security: { minutes: 9 } });
});

test('no save before the values are here or after a failed read', () => {
  assert.match(saveBlocked(null, null), /loading/i);
  assert.match(saveBlocked(kept, 'could not load'), /Retry/);
  assert.equal(saveBlocked(kept, null), null);
});
