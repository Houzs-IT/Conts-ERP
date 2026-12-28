// node --test src/lib/connectTemplate.test.mjs. The pure Houzs Connect push helpers in
// functions/_lib/connectFields.ts: the kind→field mapping, attribute assembly, response handling.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

// The functions code imports its siblings without an extension (the bundler adds it); let Node try `.ts`.
register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, next) {
  try { return await next(s, c); } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return next(s + '.ts', c); throw e; }
}`));
const {
  CONNECT_COMPANY_SLUG, CONNECT_FIELD_KEYS, buildConnectAttributes, singleLine, formatConnectDate,
  maskSecret, connectAutomations, connectDeliveryOutcome, templateRefusal, templatesForStay, pushAttributes, CONNECT_TEMPLATES,
} = await import('../../functions/_lib/connectFields.ts');

// Not written as a quoted word of its own: scripts/build/usedIcons.mjs would read it as the icon of that name and
// put it in the first download.
const words = s => s.split(' ');

const RES = { name: 'Tan Wei Jia', phone: '60123456789', unit_no: 'A-12-03', check_in: '2026-11-20', check_out: '2026-11-23', building: 'Skyline KL' };
const CREDS = [
  { kind: 'wifi', label: 'TheConts-A12', secret: 'theconts2024' },
  { kind: 'mailbox_pin', label: '17', secret: '4821' },
  { kind: 'main_door_key', label: 'Front door', secret: '1 2 3 4 #' },
  { kind: 'lift_card', label: 'Lift', secret: 'CARD-1' },
  { kind: 'lockbox_pin', label: 'Lockbox', secret: '*7788' },
];

test('the company slug is the hyphenated one (never change)', () => {
  assert.equal(CONNECT_COMPANY_SLUG, 'the-conts');
});

test('assembles every field from a full reservation + credentials', () => {
  const { name, phone, attributes, missing } = buildConnectAttributes(RES, CREDS);
  assert.equal(name, 'Tan Wei Jia');
  assert.equal(phone, '60123456789');
  assert.deepEqual(attributes, {
    unit_no: 'A-12-03',
    checkin_date: '20/11/2026',
    checkout_date: '23/11/2026',
    wifi: 'theconts2024',
    wifi_username: 'TheConts-A12',
    mailbox: '4821',
    mailbox_passcode: '4821',
    mailbox_no: '17',
    maindoor: '1 2 3 4 #',
    maindoor2: '*7788',
  });
  assert.deepEqual(missing, []);
});

test('mask hides only the secret-sourced fields', () => {
  const { attributes } = buildConnectAttributes(RES, CREDS, { mask: true });
  // Sensitive (from .secret) → bullets.
  for (const k of words('wifi mailbox mailbox_passcode maindoor maindoor2')) {
    assert.match(attributes[k], /^•+$/, `${k} should be masked`);
  }
  // Not sensitive → clear.
  assert.equal(attributes.wifi_username, 'TheConts-A12');
  assert.equal(attributes.mailbox_no, '17');
  assert.equal(attributes.unit_no, 'A-12-03');
  assert.equal(attributes.checkin_date, '20/11/2026');
});

test('collapses whitespace to a single line', () => {
  const { attributes, name } = buildConnectAttributes(
    { ...RES, name: 'Tan\tWei  Jia' },
    [{ kind: 'main_door_key', label: 'Door', secret: '1 2 3\n4 #' }],
  );
  assert.equal(name, 'Tan Wei Jia');
  assert.equal(attributes.maindoor, '1 2 3 4 #');
  assert.ok(!/[\n\t]/.test(attributes.maindoor));
});

test('includes only keys that have a real value', () => {
  const { attributes, missing } = buildConnectAttributes(RES, []);
  assert.deepEqual(Object.keys(attributes).sort(), ['checkin_date', 'checkout_date', 'unit_no']);
  // Every credential-derived key is missing with no credentials.
  for (const k of words('wifi wifi_username maindoor maindoor2 mailbox mailbox_no mailbox_passcode')) {
    assert.ok(missing.includes(k), `${k} should be missing`);
  }
});

test('first matching credential wins per key', () => {
  const creds = [
    { kind: 'smartlock_pin', label: 'Lock', secret: 'FIRST' },
    { kind: 'room_key', label: 'Room', secret: 'SECOND' },
  ];
  assert.equal(buildConnectAttributes(RES, creds).attributes.maindoor, 'FIRST');
});

test('formatConnectDate: ISO date → dd/mm/yyyy (zero-padded), otherwise single-lined', () => {
  assert.equal(formatConnectDate('2026-11-20'), '20/11/2026');
  assert.equal(formatConnectDate('2026-11-20T15:00:00Z'), '20/11/2026');
  assert.equal(formatConnectDate('2026-01-05'), '05/01/2026');
  assert.equal(formatConnectDate(''), '');
  assert.equal(formatConnectDate('tomorrow  '), 'tomorrow');
});

test('singleLine and maskSecret basics', () => {
  assert.equal(singleLine('  a \n b\t c '), 'a b c');
  assert.equal(singleLine(null), '');
  assert.match(maskSecret('4821'), /^•+$/);
  assert.ok(maskSecret('x').length >= 2);
  assert.ok(maskSecret('x'.repeat(50)).length <= 8);
});

test('connectAutomations parses JSON, CSV, trims and dedupes', () => {
  assert.deepEqual(connectAutomations('["A","B"]'), ['A', 'B']);
  assert.deepEqual(connectAutomations('A, B , A'), ['A', 'B']);
  assert.deepEqual(connectAutomations(''), []);
  assert.deepEqual(connectAutomations(undefined), []);
  assert.deepEqual(connectAutomations('  '), []);
});

test('field key list is exactly the ten Connect keys', () => {
  assert.deepEqual([...CONNECT_FIELD_KEYS], [
    ...words('unit_no mailbox mailbox_no mailbox_passcode'),
    'maindoor', 'maindoor2', 'wifi', 'wifi_username', 'checkin_date', 'checkout_date',
  ]);
});

test('connectDeliveryOutcome: 200 with triggered[] is a FAILED send', () => {
  assert.deepEqual(connectDeliveryOutcome({ ok: true, status: 200, body: { ok: true, triggered: [] }, triggered: [] }, 'Check-in').state, 'failed');
  assert.equal(connectDeliveryOutcome({ ok: true, status: 200, body: {}, triggered: ['Check-in'] }, 'Check-in').state, 'sent');
});

test('connectDeliveryOutcome: transport and config errors are failures', () => {
  assert.equal(connectDeliveryOutcome({ ok: false, status: null, body: null, triggered: [], error: 'boom' }, 'X').state, 'failed');
  assert.match(connectDeliveryOutcome({ ok: false, status: 401, body: null, triggered: [] }, 'X').reason, /not set up/i);
  assert.match(connectDeliveryOutcome({ ok: false, status: 503, body: null, triggered: [] }, 'X').reason, /not set up/i);
  assert.equal(connectDeliveryOutcome({ ok: false, status: 400, body: { error: 'missing phone' }, triggered: [] }, 'X').reason, 'missing phone');
});

test('a returning guest never keeps the previous unit\'s codes: every key is pushed, empty when this stay has none', () => {
  const pushed = pushAttributes(buildConnectAttributes(RES, []).attributes);
  assert.deepEqual(Object.keys(pushed), [...CONNECT_FIELD_KEYS]);
  assert.equal(pushed.maindoor, '');
  assert.equal(pushed.unit_no, 'A-12-03');
});

test('templateRefusal: complete Skyline stay may go out', () => {
  const full = buildConnectAttributes(RES, CREDS);
  const offered = templatesForStay(Object.keys(CONNECT_TEMPLATES), full);
  assert.equal(offered.length, 4);
  for (const name of offered) assert.equal(templateRefusal(name, full), null, name);
});

test('templateRefusal: a missing code, another building and an unknown template are refused', () => {
  const checkin = 'The Conts Check-in (Skyline KL)';
  const noLockbox = buildConnectAttributes(RES, CREDS.filter(c => c.kind !== 'lockbox_pin'));
  assert.match(templateRefusal(checkin, noLockbox), /no lockbox code/);
  assert.equal(templateRefusal('The Conts Facilities (Skyline KL)', noLockbox), null);
  assert.match(templateRefusal(checkin, buildConnectAttributes({ ...RES, building: 'Trion KL' }, CREDS)), /Skyline KL only.*Trion KL/);
  assert.match(templateRefusal('The Conts Check-out (Skyline KL)', buildConnectAttributes({ ...RES, unit_no: 'B-31-15' }, CREDS)), /1 access card/);
  assert.match(templateRefusal('Something else', buildConnectAttributes(RES, CREDS)), /not a template/);
  assert.match(templateRefusal('constructor', buildConnectAttributes(RES, CREDS)), /not a template/);
});

const ALL = Object.keys(CONNECT_TEMPLATES);
const stay = (building, unit_no, creds = CREDS) => buildConnectAttributes({ ...RES, building, unit_no }, creds);
/** What staff can really send for a stay with every code filled in, without the "The Conts " in front. */
const sendable = (building, unit) => {
  const a = stay(building, unit);
  return ALL.filter(n => templateRefusal(n, a) === null).map(n => n.replace('The Conts ', '')).sort();
};

test('Skyline Embassy is not Skyline KL', () => {
  assert.deepEqual(sendable('SKYLINE EMBASSY', 'A-11-05'), ['Quiet Hours']);
  assert.deepEqual(templatesForStay(ALL, stay('SKYLINE EMBASSY', 'A-11-05')), ['The Conts Quiet Hours']);
  assert.match(templateRefusal('The Conts Check-in (Skyline KL)', stay('SKYLINE EMBASSY', 'A-11-05')), /Skyline KL only.*SKYLINE EMBASSY/);
  assert.equal(templateRefusal('The Conts Check-in (Skyline KL)', stay('SKYLINE KL', 'A-12-03')), null);
});

// Building names and units exactly as the ERP stores them. Each stay gets one check-in, one checkout and one facilities.
const three = b => [`Check-in (${b})`, `Check-out (${b})`, `Facilities (${b})`, 'Quiet Hours'];
const STAYS = [
  ['AGILE BUKIT BINTANG', 'C-13-13A', three('Agile')],
  ['ARTE MONT KIARA', 'MK2-09-15', three('Arte')],
  ['LAVILE', 'A2-21-03A', three('Lavile')],
  ['M VERTICA', 'D-18-03', three('M Vertica')],
  ['RC', 'B1-18-11', three('Razak City')],
  ['Star Residences One', '1-45-10', three('Star Residences')],
  ['Uno', '15-3A', three('UNO')],
  ['CONTINEW', 'B-33-02', ['Check-in (Continew, main door code)', 'Check-out (Continew, 2 sets)', 'Facilities (Continew)', 'Quiet Hours']],
  ['CONTINEW', 'B-16-05 (A)', ['Check-in (Continew)', 'Check-out (Continew, 2 sets)', 'Facilities (Continew)', 'Quiet Hours']],
  ['CONTINEW', 'B-17-05 (B)', ['Check-in (Continew)', 'Check-out (Continew, 1 set)', 'Facilities (Continew)', 'Quiet Hours']],
];
const TRION = {
  'A-11-06': ['A', 3], 'A-29-02': ['A', 3], 'A-32-02': ['A', 3], 'A-35-03A': ['A', 3], 'A-58-08': ['A', 4],
  'B-13-11': ['B, bedroom code', 3], 'B-31-01': ['B', 3], 'B-31-02': ['B', 3], 'B-32-02': ['B', 3], 'B-52-05': ['B, smart lock', 4],
  'B-56-05': ['B', 4], 'B-56-06 (A)': ['B', 2], 'B-56-06 (B)': ['B', 1], 'B-57-06': ['B', 4], 'B-61-06 (A)': ['B', 2],
  'B-61-06 (B)': ['B', 1], 'B-64-10': ['B', 4],
  'C-11-08': ['C', 3], 'C-16-08': ['C, unit code', 4], 'C-20-08': ['C, unit code', 4], 'C-35-03': ['C', 4], 'C-35-07': ['C', 4],
};
for (const [unit, [tower, sets]] of Object.entries(TRION)) {
  STAYS.push(['Trion KL', unit, [`Check-in (Trion Tower ${tower})`, `Check-out (Trion, ${sets} ${sets === 1 ? 'set' : 'sets'})`,
    `Facilities (Trion Tower ${unit[0] === 'C' ? 'C' : 'A and B'})`, 'Quiet Hours']]);
}
test('each unit gets the wording for its building, tower and number of key sets, and is offered nothing else', () => {
  for (const [building, unit, expected] of STAYS) {
    assert.deepEqual(sendable(building, unit), [...expected].sort(), `${building} ${unit}`);
    assert.deepEqual(templatesForStay(ALL, stay(building, unit)).map(n => n.replace('The Conts ', '')).sort(), [...expected].sort(), `${building} ${unit} list`);
  }
});

test('a Trion unit on no list gets no building template, and the reason is shown', () => {
  for (const unit of ['A-11-01', 'B-36-02', 'B-61-06']) {
    assert.deepEqual(sendable('Trion KL', unit), ['Quiet Hours'], unit);
    assert.ok(templatesForStay(ALL, stay('Trion KL', unit)).length > 1, unit);
    assert.match(templateRefusal('The Conts Check-in (Trion Tower B)', stay('Trion KL', unit)), new RegExp(`not the right one for ${unit}.*ask CS`));
  }
});

test('the main door code is needed only where the wording shows it', () => {
  const noDoor = CREDS.filter(c => c.kind !== 'main_door_key');
  assert.equal(templateRefusal('The Conts Check-in (Continew)', stay('CONTINEW', 'A-20-05', noDoor)), null);
  assert.equal(templateRefusal('The Conts Check-in (Trion Tower A)', stay('Trion KL', 'A-11-06', noDoor)), null);
  assert.match(templateRefusal('The Conts Check-in (Continew, main door code)', stay('CONTINEW', 'B-33-02', noDoor)), /no main door code/);
  assert.match(templateRefusal('The Conts Check-in (Trion Tower C, unit code)', stay('Trion KL', 'C-16-08', noDoor)), /no main door code/);
});

test('letter case and extra spaces do not change the template', () => {
  assert.equal(templateRefusal('The Conts Check-out (Trion, 1 set)', stay(' trion  kl ', 'b-56-06  (b)')), null);
});
