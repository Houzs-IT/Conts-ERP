import { test } from 'node:test';
import assert from 'node:assert/strict';
import { engineScanAddress } from '../../functions/d/[token].ts';

const ENGINE = 'https://theconts-scm-live.pages.dev';

test('a delivery-order scan code on erp.theconts.com forwards to the same token on the engine', () => {
  assert.equal(engineScanAddress(ENGINE, 'k3m9x2p7qa'), `${ENGINE}/d/k3m9x2p7qa`);
  assert.equal(engineScanAddress(`${ENGINE}/`, 'scan'), `${ENGINE}/d/scan`);
});

test('a token that is not one plain path segment forwards nowhere', () => {
  for (const token of ['', '..', 'a/b', '%2F', 'a?b=1', '//evil.example', 'x'.repeat(129)]) {
    assert.equal(engineScanAddress(ENGINE, token), null, token);
  }
});

test('an environment without the engine forwards nowhere', () => {
  assert.equal(engineScanAddress(undefined, 'k3m9x2p7qa'), null);
  assert.equal(engineScanAddress('', 'k3m9x2p7qa'), null);
});
