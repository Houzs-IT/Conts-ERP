import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isQuoteAddress } from './aiConnectReturn.ts';

const id = '0f8fad5b-d9cb-469f-a165-70867728950e';
const at = (p) => `/engine?path=${encodeURIComponent(p)}`;
test('sign-in comes back to a quotation from the IR CRM, and to nothing else', () => {
  assert.equal(isQuoteAddress(at(`/scm/sales-orders/new?irQuote=${id}`)), true);
  for (const p of ['/scm/sales-orders/new', `//evil.example/scm/sales-orders/new?irQuote=${id}`, `/scm/sales-orders/new?irQuote=${id}&x=1`, '/scm/users'])
    assert.equal(isQuoteAddress(at(p)), false, p);
  assert.equal(isQuoteAddress(`https://evil.example/engine?path=/scm/sales-orders/new?irQuote=${id}`), false);
});
