import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, next) {
  try { return await next(s, c); } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return next(s + '.ts', c); throw e; }
}`));
const { mapApiReservations } = await import('../../functions/_lib/hostplatformImport.ts');
const { importReservations } = await import('../../functions/_lib/hostplatformImportDb.ts');

const embassy = { property_id: 'wb-prop-skyline-embassy', property_name: 'SKYLINE EMBASSY', owner_id: 'owner', contract_id: null, owner_name: 'Owner' };
const units = [
  { ...embassy, id: 'a-29-08', unit_number: 'A-29-08', unit_code: 'A-29-08' },
  { ...embassy, id: 'b-50-03a-a', unit_number: 'B-50-03A', unit_code: 'B-50-03A (A)' },
  { ...embassy, id: 'b-50-03a-b', unit_number: 'B-50-03A (B)', unit_code: 'B-50-03A (B)' },
  { ...embassy, id: 'kl-a-29-08', property_id: 'hp-prop-skyline-kl', property_name: 'SKYLINE KL', unit_number: 'A29-08', unit_code: 'A-29-08' },
];

const booking = (code, unit, property = 'Embassy The Conts') => ({
  code, unit, property, unit_id: 'u', property_id: 'p', source: 'airbnb', status: 'Confirmed', check_in_date: '2026-12-25', check_out_date: '2026-12-28',
});

async function placeBookings(bookings) {
  const unitByReservation = {};
  const db = {
    all: async (sql, ...args) => {
      if (sql.includes('FROM units u JOIN properties')) return units;
      if (sql.includes('INSERT INTO reservations')) for (const row of JSON.parse(args[0])) unitByReservation[row.id] = row.unit_id;
      return [];
    },
    run: async () => undefined,
  };
  const { errors } = await importReservations(db, mapApiReservations(bookings, '2026-12-28'), '2026-12-28T00:00:00.000Z', { source: 'api' });
  return { unitByReservation, refusals: errors.map((error) => error.reason) };
}

test('bookings HostPlatform lists under Embassy land on the Skyline Embassy units', async () => {
  const { unitByReservation, refusals } = await placeBookings([booking('AAA', 'A29-08 2B1B'), booking('BBB', 'B50-03A (B) 1B1B')]);
  assert.deepEqual(refusals, []);
  assert.deepEqual(unitByReservation, { 'hp-res-AAA': 'a-29-08', 'hp-res-BBB': 'b-50-03a-b' });
});

test('a unit whose room letter is only in its unit code still gets its booking', async () => {
  const { unitByReservation, refusals } = await placeBookings([booking('CCC', 'B50-03A (A) 1B1B')]);
  assert.deepEqual(refusals, []);
  assert.deepEqual(unitByReservation, { 'hp-res-CCC': 'b-50-03a-a' });
});

test('the same unit code in Skyline KL stays in Skyline KL, and an unknown unit is still refused', async () => {
  const { unitByReservation, refusals } = await placeBookings([booking('DDD', 'A29-08 2B1B', 'Skyline KL The Conts'), booking('EEE', 'Z99-99 1B1B')]);
  assert.deepEqual(unitByReservation, { 'hp-res-DDD': 'kl-a-29-08' });
  assert.equal(refusals.length, 1);
  assert.match(refusals[0], /Z99-99 is not in Property OS/);
});
