// node --test src/lib/formMissing.test.mjs. Everything a form still needs, in one sentence (walk card F4).
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { fixSentence } = await import('./formMissing.ts');

test('nothing to fix says nothing', () => {
  assert.equal(fixSentence([]), null);
  assert.equal(fixSentence([false, null, undefined, ' ']), null);
});

test('one thing is named on its own', () => {
  assert.equal(fixSentence(['the amount']), 'Check the amount.');
});

test('N things give one sentence naming all N, in the order of the form, each once', () => {
  assert.equal(fixSentence(['the amount', 'the receipt photo', 'the bank account']), 'Check 3 things: the amount, the receipt photo and the bank account.');
  assert.equal(fixSentence(['the amount', false, 'the amount', 'the lines']), 'Check 2 things: the amount and the lines.');
});
