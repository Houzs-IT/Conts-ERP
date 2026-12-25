// node --test src/lib/ownerCloseSummaryStages.test.mjs. GET /api/owner-close/summary (functions/api/owner-close/summary.ts):
// a lock bar says which categories it shows (?stages=), and only Revenue (income) needs the month's Airbnb reconciliation:
//   · utilities, or the Deductions screen's four, reads no Airbnb line, file or decision, and the reply leaves
//     notReady and airbnbFiles out;
//   · income still reads them and names the unit that waits;
//   · no stages, or one the system does not know, gives the whole reply, as tabs opened before this change expect.
// A stand-in database; synthetic ZZTEST data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

// The functions code imports its siblings without an extension (the bundler adds it); let Node try `.ts`.
register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, next) {
  try { return await next(s, c); } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return next(s + '.ts', c); throw e; }
}`));
const { signSession } = await import('../../functions/_lib/auth.ts');
const { onRequestGet } = await import('../../functions/api/owner-close/summary.ts');

const SESSION_SECRET = 'zztest-session-secret-0123456789abcdef';

// One profit-share unit with a stay in October 2026. Airbnb paid RM 500.00 for it, the system expects RM 900.00, so its
// reservation waits to be confirmed.
const UNIT = { id: 'zz-unit', owner_id: 'zz-owner', owner_name: 'ZZTEST Owner', unit_number: 'ZZ-1', unit_code: 'ZZ-1', property_name: 'ZZTEST Tower' };
const STAY = { id: 'zz-stay', unit_id: UNIT.id, check_in: '2026-10-05', check_out: '2026-10-08', collected_revenue: 90000, channel: 'airbnb', external_ref: 'ZZTESTCODE', guest_name: 'ZZTEST Guest', host_payout: 90000 };
const TXN = { id: 'zz-txn', txn_date: '2026-10-06', arriving_by: null, type: 'Reservation', code: 'ZZTESTCODE', start_date: STAY.check_in, end_date: STAY.check_out,
  nights: 3, guest: STAY.guest_name, listing: null, details: null, reference_code: null, amount: 50000, paid_out: 0 };

/** Every statement the handler sends, with its values. */
let log = [];
const env = {
  SESSION_SECRET,
  TX: {
    unsafe: async (sql, args = []) => {
      log.push(`${sql.replace(/\s+/g, ' ').trim()} ${JSON.stringify(args)}`);
      if (/information_schema\.columns/.test(sql)) return [{ n: 1 }];
      if (/WITH su AS/.test(sql)) return [{ units: [UNIT], stays: [STAY] }];
      if (/UPPER\(TRIM\(r\.external_ref\)\) AS code, r\.unit_id/.test(sql)) {
        return [{ id: STAY.id, code: TXN.code, unit_id: UNIT.id, unit: UNIT.unit_code, guest: STAY.guest_name, check_in: STAY.check_in, check_out: STAY.check_out, state: 'checked_out', gross: 90000, fee: 0 }];
      }
      if (/FROM airbnb_transactions WHERE month = /.test(sql)) return [TXN];
      if (/count\(\*\)::int AS n FROM airbnb_recon_files/.test(sql)) return [{ n: 1 }];
      return [];
    },
  },
};
/** The reconciliation's own reads: its tables, and the bookings behind its codes. */
const airbnbReads = () => log.filter(s => /airbnb_transactions|airbnb_recon_|UPPER\(TRIM\(r\.external_ref\)\)/.test(s));

async function summary(query) {
  log = [];
  const token = await signSession(SESSION_SECRET, { userId: 'u-boss', email: 'zztest.boss@zztest.invalid', role: 'management', fullName: 'ZZTEST Boss' }, 1, 1);
  const request = new Request(`https://erp.zztest.invalid/api/owner-close/summary?month=2026-10${query}`, { headers: { cookie: `tc_session=${token}` } });
  const res = await onRequestGet({ request, env, params: {} });
  assert.equal(res.status, 200);
  return res.json();
}

const WHOLE = ['month', 'lockProblem', 'airbnbFiles', 'counts', 'notReady', 'may'];
const WAITS = [{ unitId: UNIT.id, label: 'ZZTEST Tower ZZ-1' }];
const named = list => list.map(({ unitId, label }) => ({ unitId, label }));

for (const stages of ['utilities', 'cleaning,additional,misc,o2']) {
  test(`stages=${stages} does not read the Airbnb reconciliation`, async t => {
    const reply = await summary(`&stages=${stages}`);
    t.diagnostic(`${log.length} statements`);
    assert.deepEqual(airbnbReads(), []);
    assert.deepEqual(Object.keys(reply), ['month', 'lockProblem', 'counts', 'may']);
    assert.deepEqual(reply.counts.utilities, { locked: 0, total: 1 });
  });
}

// An unknown or empty value is read as no value, so a list with one in it keeps the whole reply.
for (const query of ['&stages=income', '&stages=utilities,income', '', '&stages=', '&stages=utilities,zztest']) {
  test(`"${query}" gives the whole reply, with the unit that waits`, async t => {
    const reply = await summary(query);
    t.diagnostic(`${log.length} statements`);
    assert.ok(airbnbReads().length > 0);
    assert.deepEqual(Object.keys(reply), WHOLE);
    assert.deepEqual(named(reply.notReady), WAITS);
    assert.equal(reply.airbnbFiles, 1);
  });
}
