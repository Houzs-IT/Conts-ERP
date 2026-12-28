/* New Sales Order on a renovation install: which form is held to what. The save itself, the confirming of a draft and the
   signing run on a throwaway database in scripts/api-checks/renovation-turn-order.mjs. */
import { Hono } from 'hono';
import { describe, expect, test } from 'vitest';
import type { Env, Variables } from '../env';
import { readRenovationBlock } from './renovation-so-info';
import { confirmProblems, renovationFormProblems, signConfirmed, startNewOrder } from './renovation-new-order';

const FULL = {
  debtorName: 'MS TANGO', phone: '0100000000', address1: 'A-10-5', address2: 'JALAN VISTA', customerState: 'SELANGOR', city: 'SHAH ALAM', postcode: '40000',
  items: [{ qty: 1, unitPriceSen: 100_000 }],
  renovation: { projectId: 7, building: 'VISTA', unitNo: 'A-10-5', propertyType: 'Condominium', layoutLabel: 'Studio', bedrooms: 0, bathrooms: 1, builtUpSqft: 500, instalments: [{ seq: 1, label: 'Full', pctBp: 10_000 }] },
};
const fields = (body: Record<string, unknown>, o: { live: boolean; isNew: boolean }) => renovationFormProblems(body, readRenovationBlock(body.renovation), o).map((p) => p.field);

describe('what a renovation form still misses', () => {
  test('a complete live order misses nothing', () => {
    expect(fields(FULL, { live: true, isNew: true })).toEqual([]);
  });
  test('the order information first, then what makes it a contract', () => {
    expect(fields({ ...FULL, phone: '', renovation: { ...FULL.renovation, projectId: null, layoutLabel: '', instalments: [] } }, { live: true, isNew: true }))
      .toEqual(['Phone number', 'Layout', 'Project', 'Payment terms']);
  });
  test('a draft is not held to any of it', () => {
    expect(fields({ items: [], renovation: { instalments: [] } }, { live: false, isNew: true })).toEqual([]);
  });
  test('an edit of a saved order is never asked for its project or terms here', () => {
    expect(fields({ ...FULL, renovation: { ...FULL.renovation, projectId: null, instalments: undefined } }, { live: true, isNew: false })).toEqual([]);
  });
  test('an address to be filled in later is not asked for', () => {
    expect(fields({ ...FULL, address1: '', postcode: '' }, { live: true, isNew: true })).toEqual(['Address line 1', 'Postcode']);
    expect(fields({ ...FULL, address1: '', postcode: '', fillAddressLater: true }, { live: true, isNew: true })).toEqual([]);
  });
});

test('an install that does not run renovation projects is left as it was', async () => {
  const app = new Hono<{ Bindings: Env; Variables: Variables }>();
  const general = [{ code: 'venue_required', message: 'Venue is required.' }];
  app.post('/', async (c) => {
    const reno = await startNewOrder(c, { items: [] });
    const answer = c.json({ version: 2 });
    return c.json({ refused: reno.refusal !== null, finish: await reno.finish('SO-1'), problems: await confirmProblems(c, 'SO-1', general), same: await signConfirmed(c, 'SO-1', answer) === answer });
  });
  const houzs = { prepare: () => ({ bind: () => ({ first: async () => null }) }) };
  const res = await app.request('/', { method: 'POST' }, { DB: houzs });
  expect(await res.json()).toEqual({ refused: false, finish: {}, problems: general, same: true });
});
