import { describe, expect, test } from 'vitest';
import { humanApiError } from './authed-fetch';

/* A Goods Receipt over-receipt (grns.ts `qty_exceeds_remaining`) carries no
   `message`, so it used to fall to the generic 409 "That clashes... please
   refresh." Refreshing never helped — the PO line stays fully received — so the
   office retried into the same wall (2026-09-23). It must now name the reason. */

const GENERIC_409 = 'That clashes with something already in the system. Please refresh and check.';
const body = (o: unknown) => JSON.stringify(o);

describe('over-receipt refusal reaches the operator', () => {
  test('qty_exceeds_remaining is a plain reason, not the generic 409', () => {
    const shown = humanApiError(409, body({
      error: 'qty_exceeds_remaining', poItemId: 'poi-1', requested: 1, remaining: 0,
    }));
    expect(shown).not.toBe(GENERIC_409);
    expect(shown).toMatch(/already .*received/i);
    expect(shown).toMatch(/refresh/i); // tells them refreshing will not help
  });
});

/* The same code from a PURCHASE ORDER (ordering more than the sales-order line still needs) carries its own sentence,
   which must win over the goods-receipt one (staff list, 25 Dec 2026). */
describe('over-order refusal on a purchase order', () => {
  test('the server sentence about ordering is shown, not the receiving one', () => {
    const message = 'Only 2 of this sales-order line is still to be ordered, but 5 was entered. Lower the quantity to 2 or less.';
    const shown = humanApiError(409, body({ error: 'qty_exceeds_remaining', soItemId: 'soi-1', requested: 5, remaining: 2, message }));
    expect(shown).toBe(message);
  });
});
