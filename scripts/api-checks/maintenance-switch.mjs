// The maintenance switch at the website's door and in the timer worker (functions/_lib/systemUpgrade.ts,
// systemUpgradeTimers.ts), on a throwaway database (scripts/dev-pglite.mjs). The IT Hub, Channex and the engine are
// stood in for. Pinned: a closed website refuses everything but health and its own status; a booking site's call is
// taken and its booking is there after the opening; a refused clock-in reaches HR as a notice; a failed catch-up keeps
// what waited; timers wait and run once afterwards; in normal use nobody waits for the hub. Synthetic data only (ZZTEST).
//
// Run: node scripts/api-checks/maintenance-switch.mjs           (PORT defaults to 55483)
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { writeFileSync, mkdtempSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import postgres from 'postgres';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const PORT = Number(process.env.PORT ?? 55483);
const db = spawn(process.execPath, ['scripts/dev-pglite.mjs'], { cwd: root, env: { ...process.env, PORT: String(PORT) }, stdio: ['ignore', 'pipe', 'inherit'] });
process.on('exit', () => db.kill());
process.on('uncaughtException', e => { console.error(e); process.exit(1); });
const url = await new Promise((resolve, reject) => {
  let seen = '';
  db.stdout.on('data', d => { seen += d; const m = /ready: (\S+)/.exec(seen); if (m) resolve(m[1]); });
  db.on('exit', code => reject(new Error(`dev-pglite exited ${code}: ${seen}`)));
});
db.removeAllListeners('exit');

const tmp = mkdtempSync(join(tmpdir(), 'maintenance-switch-'));
const from = (names, file) => `export { ${names} } from ${JSON.stringify(join(root, file))};`;
writeFileSync(join(tmp, 'entry.ts'), [
  from('siteDoor', 'functions/_lib/systemUpgrade.ts'),
  from('engineFetch', 'functions/_lib/engineFetch.ts'),
  from('timersUnderSwitch', 'functions/_lib/systemUpgradeTimers.ts'),
  from('signSession', 'functions/_lib/auth.ts'),
  from('forgetUpgradeState', 'engine/backend/src/conts/system-upgrade/state.ts'),
  from('forgetHeld', 'engine/backend/src/conts/system-upgrade/held.ts'),
  from('fakeBucket', 'engine/backend/tests/helpers/fakeBucket.ts'),
].join('\n'));
const out = await build({ entryPoints: [join(tmp, 'entry.ts')], bundle: true, format: 'esm', platform: 'node', write: false, logLevel: 'error', absWorkingDir: root });
writeFileSync(join(tmp, 'm.mjs'), out.outputFiles[0].text);
const M = await import(pathToFileURL(join(tmp, 'm.mjs')).href);

let fails = 0;
const check = (name, ok, more = '') => { if (!ok) fails++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : ` :: ${typeof more === 'string' ? more : JSON.stringify(more)}`}`); };

const MIN = 60_000;
const realNow = Date.now;
let shift = 0;
Date.now = () => realNow() + shift;
const START = realNow() - 10 * MIN;
const iso = at => new Date(at).toISOString();
const plan = (more = {}) => ({ changedAt: START - 60 * MIN, on: true, windowId: 'w1', startsAt: iso(START), serverClosesAt: iso(START + 90_000), expectedEndAt: iso(START + 120 * MIN), endedAt: null, note: { en: '', zh: '' }, testerHash: null, announceFrom: null, cancelled: null, ...more });

let hub = plan(), hubAsked = 0, hubDown = false, channexDown = false, feed = [], knocked = [];
const acked = [];
const realFetch = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const u = String(input), json = (b, status = 200) => Response.json(b, { status });
  if (u.startsWith('https://support.houzscentury.com/')) {
    hubAsked++;
    if (hubDown) throw new Error('no answer');
    return json({ v: 1, now: iso(Date.now()), systems: hub ? { CONTS: hub } : {} });
  }
  if (u.startsWith('http://channex.stub')) {
    if (channexDown) return json({}, 500);
    if (u.includes('/booking_revisions/feed')) return json({ data: feed });
    const ack = /booking_revisions\/([^/]+)\/ack/.exec(u);
    if (ack) { acked.push(ack[1]); feed = feed.filter(f => f.id !== ack[1]); }
    return json({ data: [] });
  }
  if (/^http:\/\/(site|engine)\.stub/.test(u)) { knocked.push({ u, pass: new Headers(init?.headers).get('x-tester-pass') }); return json({}); }
  return realFetch(input, init);
};
console.error = () => {};

const files = M.fakeBucket();
const SECRET = 'zztest-maintenance-secret';
const env = {
  HYPERDRIVE: { connectionString: url }, SESSION_SECRET: SECRET, MEDIA: files.bucket, SYSTEM_UPGRADE_CODE: 'CONTS', CHANNEX_API_KEY: 'stub', CHANNEX_BASE_URL: 'http://channex.stub',
  CHANNEX_WEBHOOK_SECRET: 'zztest-channex', APP_ORIGIN: 'http://site.stub', SCM_ENGINE_API: 'http://engine.stub',
};
let ran = 0;
const late = [];
const settle = async () => { while (late.length) await Promise.all(late.splice(0)); };
const ask = async (path, init = {}, run = async () => new Response('the website', { status: 200 })) => {
  const res = await M.siteDoor({ request: new Request(`https://erp.example${path}`, init), env, waitUntil: p => late.push(p) }, async () => { ran++; return run(); });
  await settle();
  return res;
};
const channexCalls = secret => ask('/api/integrations/channex-webhook', { method: 'POST', headers: { 'x-channex-webhook-secret': secret }, body: '{"event":"booking"}' });
const forget = () => { M.forgetUpgradeState(); M.forgetHeld(); };

const sql = postgres(url, { max: 1, prepare: false, fetch_types: false, connection: { search_path: 'pos' } });
const [cleaner] = await sql`select id, email, full_name from users where role = 'housekeeper' and is_active = 1 order by id limit 1`;
const [unit] = await sql`select id from units where owner_id is not null order by unit_number limit 1`;
await sql`update units set channex_property_id = 'zz-prop', channex_room_type_id = 'zz-room', channex_rate_plan_id = 'zz-rate' where id = ${unit.id}`;
await sql.end();
const question = async (text, ...args) => { const s = postgres(url, { max: 1, prepare: false, fetch_types: false, connection: { search_path: 'pos' } }); try { return await s.unsafe(text, args); } finally { await s.end(); } };

// Closed.
const refusedSave = await ask('/api/guests', { method: 'POST', body: '{}' });
const words = await refusedSave.json();
check('a save is refused as maintenance, in the shape the screens read', refusedSave.status === 503 && refusedSave.headers.get('x-system-upgrade') === 'closed' && words.error.code === 'SYSTEM_UPGRADE' && /under maintenance/.test(words.error.message), words);
check('a read is refused too, and nothing ran', (await ask('/api/units')).status === 503 && ran === 0);
await ask('/api/health/db');
check('the database address still answers', ran === 1);
await ask('/api/public/meetings/links/zz-abcdef');
check('a guest can still book a meeting room, which the IT Hub keeps', ran === 2);
const status = await (await ask('/api/system-upgrade?detail=1')).json();
check('its own status says closed and ready', status.state === 'closed' && status.ready === true && status.held === 0, status);

check('Channex without its secret is refused', (await channexCalls('wrong')).status === 503);
files.state.down = true;
check('Channex is refused, and calls again, when the call cannot be kept', (await channexCalls('zztest-channex')).status === 503);
files.state.down = false;
const taken = await channexCalls('zztest-channex');
check('a Channex call is taken and kept', taken.status === 200 && files.keys('/held/channex-').length === 1, await taken.text());
feed = [{ id: 'zz-rev-1', attributes: {
  booking_id: 'zz-booking', property_id: 'zz-prop', inserted_at: '2026-12-31T15:00:00.123456', status: 'new', ota_name: 'AirBNB', ota_reservation_code: 'ZZTEST01', arrival_date: '2031-03-10', departure_date: '2031-03-12', currency: 'MYR', amount: '200.00',
  notes: 'Listing Cancellation Payout: 200.00\nListing Cancellation Host Fee: 40.00', customer: { name: 'ZZTEST', surname: 'Guest' }, occupancy: { adults: 2 }, rooms: [{ room_type_id: 'zz-room', amount: '200.00', occupancy: { adults: 2 } }],
} }];

const cookie = `tc_session=${await M.signSession(SECRET, { userId: cleaner.id, email: cleaner.email, role: 'housekeeper', fullName: cleaner.full_name }, 1, 1)}`;
const clock = await ask('/api/field/clock', { method: 'POST', headers: { cookie }, body: 'photo' });
const kept = files.keys('/held/clock-');
check('a clock-in is refused and written down with nothing but who and when', clock.status === 503 && kept.length === 1 && Object.keys(JSON.parse(new TextDecoder().decode(files.files.get(kept[0]).bytes))).sort().join() === 'at,userId');
await ask('/api/field/clock', { method: 'POST', body: 'photo' });
check('a clock-in without a sign-in is not written down', files.keys('/held/clock-').length === 1);

// A tester.
hub = plan({ changedAt: START - 30 * MIN, testerHash: createHash('sha256').update('zz-code').digest('hex') });
forget();
knocked = [];
await ask('/api/units', { headers: { cookie: 'hz_tester=zz-code' } }, () => M.engineFetch('http://engine.stub/api/x'));
check('a tester gets in, and their code goes along to the engine', knocked[0]?.pass === 'zz-code', knocked);
check('a wrong code stays out', (await ask('/api/units', { headers: { 'x-tester-pass': 'zz-wrong' } })).status === 503);

// The timer worker.
const timers = [];
const timer = cron => M.timersUnderSwitch(env, cron, '* * * * *', async c => { timers.push(c); });
for (const cron of ['0 * * * *', '0 * * * *', '*/5 * * * *', '* * * * *']) await timer(cron);
check('no timer starts while closed', timers.length === 0, timers);

// Open again, Channex failing at first.
hub = plan({ on: false, changedAt: Date.now(), endedAt: iso(Date.now()) });
channexDown = true;
forget();
await ask('/api/units');
check('what waited stays when Channex does not answer', files.keys('/held/channex-').length === 1);
check('and HR is told all the same', files.keys('/held/clock-').length === 0);
channexDown = false;
shift += 20_000;
await ask('/api/units');
const [booking] = await question("select id, created_at from reservations where channex_booking_id = 'zz-booking'");
check('the booking made during maintenance is there after the opening', !!booking && acked.includes('zz-rev-1') && files.keys('/held/').length === 0, { acked, held: files.keys('/held/') });
check('with the time the site took it', booking && new Date(booking.created_at).toISOString() === '2026-12-31T15:00:00.123Z', booking);
const notices = await question("select distinct title, body from user_notifications where kind = 'attendance.maintenance'");
check('HR is told whose clock-in was refused, once', notices.length === 1 && notices[0].body.includes(cleaner.full_name), notices);

knocked = [];
await timer('*/5 * * * *');
await timer('* * * * *');
check('each missed timer runs once after the opening', timers.join('|') === '*/5 * * * *|*/5 * * * *|0 * * * *|* * * * *' || timers.join('|') === '*/5 * * * *|0 * * * *|*/5 * * * *|* * * * *', timers);
check('and the website and the engine are woken to put back what waited', knocked.length === 2, knocked);
timers.length = 0;
await timer('* * * * *');
check('a minute later only the normal one runs', timers.join() === '* * * * *', timers);

// Normal use.
hub = null;
forget();
await ask('/api/units');
const asked = hubAsked;
await ask('/api/units');
await ask('/api/guests', { method: 'POST', body: '{}' });
check('in normal use nobody waits for the hub', hubAsked === asked);
hubDown = true;
files.files.clear();
forget();
check('with no answer from the hub the website stays open', (await ask('/api/units')).status === 200);

console.log(fails ? `\n${fails} FAILED` : '\nall ok');
process.exit(fails ? 1 : 0);
