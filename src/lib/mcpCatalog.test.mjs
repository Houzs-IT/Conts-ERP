// node --test src/lib/mcpCatalog.test.mjs. The AI Connector's write catalog (owner, 13 Dec 2026): the ratchet (every
// write route under functions/api has exactly one catalog entry; a new route without one fails CI), the fence over
// the catalog, and propose_change / confirm_action per tier against a stand-in ERP (functions/_lib/mcpCatalog.ts,
// mcpChange.ts, mcpActions.ts), plus migration 0475 on real SQL (PGlite). Synthetic data only (ZZTEST).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import fs from 'node:fs';

register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, next) {
  try { return await next(s, c); } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return next(s + '.ts', c); throw e; }
}`));
const C = await import('../../functions/_lib/mcpCatalog.ts');
const X = await import('../../functions/_lib/mcpChange.ts');
const A = await import('../../functions/_lib/mcpActions.ts');
const O = await import('../../functions/_lib/mcpOpenActions.ts');
const { build } = await import('../../scripts/gen-api-routes.mjs');
const { bodyKeysRead } = await import('../../scripts/mcp-body-keys.mjs');

const NOW = Date.parse('2026-12-13T02:00:00Z');

/* ---------- the ratchet ---------- */

test('ratchet: every write route under functions/api has exactly one catalog entry, and every entry a route', () => {
  const { writes } = build();
  const key = e => `${e.method} ${e.path}`;
  const entries = new Map();
  for (const e of C.CATALOG) {
    assert.ok(!entries.has(key(e)), `two catalog entries for ${key(e)}`);
    entries.set(key(e), e);
  }
  const catchAll = writes.filter(w => w.method === 'ANY' && w.path !== '/api/:path*').map(w => w.path.replace(/\/:\w+\*$/, '/'));
  const missing = [];
  for (const w of writes) {
    // The root catch-all only answers 404 for an unknown address.
    if (w.path === '/api/:path*') continue;
    if (w.method === 'ANY') {
      const prefix = w.path.replace(/\/:\w+\*$/, '/');
      if (!C.CATALOG.some(e => e.path.startsWith(prefix))) missing.push(`${w.path} (catch-all: list its writes)`);
      continue;
    }
    if (!entries.has(key(w))) missing.push(key(w));
  }
  assert.deepEqual(missing, [], `write routes with no entry in functions/_lib/mcpCatalogData.ts: add one each (tier, summary, body keys)\n${missing.join('\n')}`);
  const routes = new Set(writes.map(key));
  const stale = C.CATALOG.filter(e => !routes.has(key(e)) && !catchAll.some(p => e.path.startsWith(p))).map(key);
  assert.deepEqual(stale, [], 'catalog entries whose route is gone');
});

/* ---------- the ratchet, field by field ---------- */

// Fields a route reads that the AI Connector may not send: [entry id, the fields, why]. This list only shrinks.
const PAY = 'Pay record: payroll stays closed to AI apps.';
const BANK = 'Owner IC and bank details are typed by staff in the ERP, never sent by an AI app.';
const UNIT_OWNER = 'The route refuses it: owner name, IC and bank are edited on the owner\'s page.';
const RIGHTS = 'Department and position decide what a person may do: role rights stay closed.';
const FIELDS_KEPT_OUT = [
  ['employees_set', ['name', 'phone', 'email', 'nationality', 'status', 'joinDate', 'resignedAt', 'department', 'position', 'brandId', 'renovatorId', 'annualLeaveDays', 'medicalLeaveDays', 'workingDaysPerMonth', 'workingHoursPerDay'], 'Part of one whole-record save that also sets pay, bank details and position.'],
  ['employees_set', ['payBasis', 'basicSalarySen', 'dailyRateSen', 'paymentMethod', 'bankName', 'bankAccount', 'otMultiplier', 'efficiencyAllowanceSen', 'efficiencyThresholdPct', 'leaderAllowanceSen', 'epfEnabled', 'socsoEnabled', 'eisEnabled', 'pcbEnabled', 'taxCategory', 'taxChildReliefSen', 'taxResidency'], PAY],
  ['penalties_create', ['date', 'jobKind', 'jobId', 'remarks'], 'A penalty is taken out of pay: payroll stays closed to AI apps.'],
  ['penalties_set', ['date', 'jobKind', 'jobId', 'remarks', 'lines'], 'A penalty is taken out of pay: payroll stays closed to AI apps.'],
  ['owners_create', ['ic', 'bankName', 'bankAccount', 'accountHolder'], BANK],
  ['owners_update', ['ic', 'bankName', 'bankAccount', 'accountHolder'], BANK],
  ['owners_update', ['email'], 'The owner\'s portal sign-in follows this email (NEVER_FIELDS in mcpOpenActions.ts).'],
  ['users_update', ['email'], 'The sign-in email receives the reset link (NEVER_FIELDS in mcpOpenActions.ts).'],
  ['users_create', ['departmentId', 'positionId'], RIGHTS],
  ['departments_create', ['side'], 'Sets which side of the business the department\'s people work on: role rights stay closed.'],
  ['departments_delete', ['moveTo'], 'Moves people to another department and position while deleting one: deletes and role rights stay closed.'],
  ['access_credentials_update', ['unitId'], 'Moves a door code to another unit: passwords and codes stay closed.'],
  ['units_create', ['ownerName', 'ic', 'bankName', 'bankAccount', 'accountHolder'], UNIT_OWNER],
  ['units_update', ['ownerName', 'ic', 'bankName', 'bankAccount', 'accountHolder'], UNIT_OWNER],
  ['units_create', ['id'], 'An id the Add unit screen makes up for the new record; the server makes one when it is absent.'],
  ['units_contract_set', ['startsOn', 'endsOn', 'renewsOn', 'ownerPct', 'managementPct', 'agentPct', 'agentName', 'minimumGuarantee', 'guaranteeStartsOn', 'guaranteeEndsOn', 'yearlyGuarantee', 'monthlyRent', 'deposit', 'tenantName', 'ownerAmount', 'rentCollectedBy', 'tenantPays', 'miscCharges', 'notRenewed'], 'The save writes the whole contract and resets any term left out, which the approval card would not show.'],
  ['maintenance_issues_create', ['blocksUnit', 'blockedFrom', 'blockedTo'], 'Also takes the unit out of service, a change to the unit that a new-job card does not show.'],
  ['contract_types_create', ['isDefaultForModel'], 'Also takes the default away from another contract type, which the card does not show.'],
  ['contract_types_update', ['isDefaultForModel'], 'Also takes the default away from another contract type, which the card does not show.'],
  ['contract_types_update', ['code'], 'The code cannot be changed: the route only refuses a different one.'],
  ['inventory_update', ['quantity'], 'Kept out by an earlier security review (the re-review test below pins it).'],
  ['airbnb_recon_income_types_create', ['id'], 'Turns "add a type" into changing an existing one; the entry has no read of the old row for the card.'],
  ['automations_update', ['id'], 'Picks which guest message rule to switch; switching rules on by AI app is the owner\'s decision.'],
  ['integrations_update', ['id'], 'Picks which channel provider to switch; the entry\'s own reason keeps provider switching out of AI apps.'],
];

// Handlers with a place the check cannot follow, so a new field added there would not be seen. Also only shrinks.
const HUB = 'Passed on to the Meetings hub (functions/api/meetings/[[path]].ts): the fields are read there, not here.';
const UNREADABLE = {
  meetings_links: HUB, meetings_links_update: HUB, meetings_meet_link: HUB, meeting_book: HUB, meetings_meetings_update: HUB,
  meetings_meetings_cancel: HUB, meetings_meetings_end: HUB, meetings_meetings_start: HUB, meetings_notifications_read: HUB,
  meetings_rooms: HUB, meetings_rooms_update: HUB,
  it_support_tickets_create: 'Copies every form field on to the IT Hub (itHub.ts), so no list of names exists here.',
  it_support_tickets_replies: 'Copies every form field on to the IT Hub (itHub.ts), so no list of names exists here.',
  it_support_tickets_edit: 'Copies every form field on to the IT Hub (itHub.ts), so no list of names exists here.',
  maintenance_job_update: 'Looks up fields by a name worked out while running (Object.keys and a key list).',
  operations_service_prices_update: 'Hands the whole body, spread into a new object, to checkItem.',
  owners_update: 'Reads the detail fields through key tables built in the handler.',
  reservation_details: 'Reads the two time fields through a list of [key, column] pairs.',
  lettings_create: 'Copies the whole body into the new record ({ ...b }).',
  lettings_update: 'Merges whatever columns COLS names, a table of [key, column] pairs.',
  residence_rules_create: 'The time checks read fields through a list of [key, label] pairs (residence-rules.ts).',
  units_contract_create: 'Copies the whole body into a draft contract (a worked example; nothing is saved).',
  units_contract_set: 'Hands the draft to revenueModel.ts, which reads fields by a name worked out while running.',
};

const HOW = 'Fix in functions/_lib/mcpCatalogData.ts: add the field name to that entry\'s body list (and a label in LABELS, '
  + 'functions/_lib/mcpWords.ts, if the name reads badly). If an AI app must not send it, add it to FIELDS_KEPT_OUT in '
  + 'src/lib/mcpCatalog.test.mjs with the reason.';

test('ratchet: every body field a write route reads is in its catalog entry, or kept out with a reason', () => {
  const routes = new Map(build().writes.map(w => [`${w.method} ${w.path}`, w]));
  const keptOut = new Set(FIELDS_KEPT_OUT.flatMap(([id, fields]) => fields.map(f => `${id}.${f}`)));
  const read = new Set(), unread = new Map(), missing = [];
  for (const e of C.CATALOG) {
    if (e.tier === 'excluded' || !Array.isArray(e.body)) continue;
    const r = routes.get(`${e.method} ${e.path}`);
    if (!r) { unread.set(e.id, 'no handler file of its own'); continue; }
    const got = bodyKeysRead(r.file, r.handler);
    if (got.unread.length) unread.set(e.id, got.unread.join('; '));
    else if (e.body.length && !got.keys.length) unread.set(e.id, 'no read of the body found');
    for (const k of got.keys) {
      if (e.body.includes(k)) continue;
      read.add(`${e.id}.${k}`);
      if (!keptOut.has(`${e.id}.${k}`)) missing.push(`${e.id}: "${k}" (read by functions/${r.file})`);
    }
  }
  assert.deepEqual(missing, [], `A route reads a field the AI Connector does not know about.\n${missing.join('\n')}\n${HOW}`);
  assert.deepEqual([...keptOut].filter(k => !read.has(k)), [],
    'These are in FIELDS_KEPT_OUT (src/lib/mcpCatalog.test.mjs) but are no longer needed: delete them from that list.');
  const unlisted = [...unread].filter(([id]) => !UNREADABLE[id]).map(([id, why]) => `${id}: ${why}`);
  assert.deepEqual(unlisted, [], `The check cannot read every field of these handlers.\n${unlisted.join('\n')}\n`
    + 'Fix: in the handler, read each field by name (body.fieldName). Or add the entry id to UNREADABLE in src/lib/mcpCatalog.test.mjs with the reason.');
  assert.deepEqual(Object.keys(UNREADABLE).filter(id => !unread.has(id)), [],
    'These are in UNREADABLE (src/lib/mcpCatalog.test.mjs) but can be read now: delete them from that list.');
});

test('the field check reads what it claims to (a check that reads nothing would pass everything)', () => {
  const keys = (file, handler) => bodyKeysRead(file, handler).keys;
  // Plain body.x, a zod schema, and a helper that takes the field name as an argument.
  assert.deepEqual(keys('api/reservations/[id].ts', 'onRequestPatch'), ['reason', 'state', 'status']);
  assert.ok(keys('api/leaves/[id]/decide.ts', 'onRequestPost').includes('decision'));
  assert.ok(keys('api/suppliers/[id].ts', 'onRequestPatch').includes('whatsappNumber'));
});

test('catalog entries are well formed', () => {
  const ids = new Set();
  for (const e of C.CATALOG) {
    assert.match(e.id, /^[a-z][a-z0-9_]{2,60}$/, e.id);
    assert.ok(!ids.has(e.id), `duplicate id ${e.id}`);
    ids.add(e.id);
    assert.ok(C.isWriteModule(e.module), `${e.id}: module ${e.module}`);
    assert.ok(['normal', 'high', 'excluded'].includes(e.tier), e.id);
    assert.ok(e.summary && e.summary.length <= 120, `${e.id}: summary`);
    assert.ok(Array.isArray(e.body) || e.body === 'any' || e.body === 'list', `${e.id}: body`);
    if (e.tier === 'excluded') assert.ok(e.reason, `${e.id}: an excluded entry says why`);
    else assert.ok(e.read === null || (typeof e.read === 'string' && e.read.startsWith('/api/')), `${e.id}: read`);
    for (const k of Object.keys(e.highWhen ?? {})) assert.ok(Array.isArray(e.body) && e.body.includes(k), `${e.id}: highWhen ${k} is a body key`);
  }
  // The brief's tiers, spot-checked: deletes and cancels, money, access, sending outside are high; sign-in, webhooks,
  // cron, the connector itself and uploads are excluded.
  const at = (m, p) => C.CATALOG.find(e => e.method === m && e.path === p)?.tier;
  assert.equal(at('DELETE', '/api/maintenance/issues/:id'), 'high', 'removals are open and always high (owner, 22 Dec 2026)');
  assert.equal(at('POST', '/api/meetings/meetings/:id/cancel'), 'high', 'a meeting cancel is open and always high (owner, 22 Dec 2026)');
  assert.equal(at('POST', '/api/messages'), 'high');
  assert.equal(at('POST', '/api/reviews/:id/reply'), 'high');
  for (const e of C.CATALOG.filter(x => /^\/api\/(auth|mcp|ai-connector|cron|webhooks|demo)\b/.test(x.path))) assert.equal(e.tier, 'excluded', e.path);
  // Everything the owner opened is high: never done from the chat, only after the person's own Approve in the ERP.
  for (const e of C.CATALOG.filter(x => x.open)) assert.equal(e.tier, 'high', `${e.id}: an opened action is always high`);
  // A removal is only ever offered with a read of the row it would take away.
  for (const e of C.CATALOG.filter(x => x.removal && x.tier !== 'excluded')) assert.ok(e.read, `${e.id}: a removal needs a read`);
  for (const e of C.CATALOG.filter(x => /\/(payouts|refunds?)(\/|$)/.test(x.path))) assert.notEqual(e.tier, 'normal', e.path);
});

test('counts per module (for the pull request)', () => {
  const rows = C.WRITE_MODULES.map(m => {
    const of = t => C.CATALOG.filter(e => e.module === m && e.tier === t).length;
    return { module: m, total: C.CATALOG.filter(e => e.module === m).length, normal: of('normal'), high: of('high'), excluded: of('excluded') };
  });
  const sum = rows.reduce((a, r) => a + r.total, 0);
  assert.equal(sum, C.CATALOG.length);
  console.log(JSON.stringify({ total: sum, rows }));
});

test('named wrappers: each names a catalog entry that is not excluded, with only its fields', () => {
  assert.ok(X.NAMED.length >= 10);
  for (const w of X.NAMED) {
    const e = C.catalogEntry(w.entry);
    assert.ok(e && e.tier !== 'excluded', w.name);
    const params = C.paramNames(e.path);
    for (const [k, a] of Object.entries(w.args)) {
      if (a.target) assert.ok(params.includes(a.target), `${w.name}: target ${a.target}`);
      else assert.ok(Array.isArray(e.body) && e.body.includes(a.key ?? k), `${w.name}: ${k} is not a field of ${e.id}`);
    }
    for (const r of w.required) assert.ok(r in w.args, `${w.name}: required ${r}`);
  }
  assert.deepEqual(X.namedToChange(X.NAMED.find(w => w.name === 'propose_reservation_status'), { reservation_id: 'ZZTEST-R1', state: 'checked_in' }),
    { action_id: 'reservation_status', target: { id: 'ZZTEST-R1' }, changes: { state: 'checked_in' } });
});

test('tool annotations: reads read-only; proposals not destructive; confirm_action destructive', async () => {
  const T = Object.fromEntries(X.CHANGE_TOOLS.map(t => [t.name, t.annotations]));
  assert.equal(T.list_write_actions.readOnlyHint, true);
  assert.equal(T.propose_change.readOnlyHint, false);
  assert.equal(T.propose_change.destructiveHint, false);
  assert.equal(T.propose_guest_message.openWorldHint, true, 'it sends outside the company');
  assert.equal(T.propose_cleaning_assign.openWorldHint, false);
  // mcpActionTools.ts imports the whole route table, so its confirm_action definition is read as source here.
  const src = fs.readFileSync(new URL('../../functions/_lib/mcpActionTools.ts', import.meta.url), 'utf8');
  const def = src.slice(src.indexOf("name: 'confirm_action'"), src.indexOf("name: 'cancel_action'"));
  assert.match(def, /annotations: \{ \.\.\.ACT, destructiveHint: true \}/);
  // Security review round 2 (item A): no second confirmation, phrase or code in the tool, the instructions or any reply.
  assert.doesNotMatch(def, /second_confirmation|phrase/);
  assert.match(def, /never done from the chat/);
  const server = fs.readFileSync(new URL('../../functions/_lib/mcpServer.ts', import.meta.url), 'utf8');
  assert.doesNotMatch(server, /second_confirmation|type the phrase/);
  assert.equal(C.confirmPhrase, undefined);
  assert.equal(C.samePhrase, undefined);
});

/* ---------- the rules ---------- */

test('paths, tiers and bodies', () => {
  const rs = C.catalogEntry('reservation_status');
  assert.equal(C.entryMatches(rs, 'patch', '/api/reservations/ZZTEST-R1'), true);
  for (const p of ['/api/reservations/../users', '/api/reservations/a/b', '/api/reservations/', '/api/reservations/..']) assert.equal(C.entryMatches(rs, 'PATCH', p), false, p);
  // Security review (14 Dec 2026): a :param value is one plain segment, never encoded: no ".", "/", "%" or "?".
  for (const id of ['a/b', '.', '..', 'a.b', '%2e%2e', 'a%2Fb', 'x?y=1', 'x#y', 'a b', '', 'x'.repeat(101)]) assert.equal(C.fillPath(rs.path, { id }), null, id);
  assert.equal(C.fillPath(rs.path, { id: 'demo-0b6f1c2e-9a7d-4c1e-8f00-000000000001' }), '/api/reservations/demo-0b6f1c2e-9a7d-4c1e-8f00-000000000001');
  for (const p of ['/api/reservations/%2e%2e', '/api/reservations/a%2Fb', '/api/reservations/a.b', '/api/reservations/%75']) assert.equal(C.entryMatches(rs, 'PATCH', p), false, p);
  assert.equal(C.fillPath(rs.path, { id: '..' }), null);
  assert.equal(C.tierFor(rs, { state: 'checked_in' }), 'normal');
  assert.equal(C.tierFor(rs, { state: 'cancelled', reason: 'x' }), 'high');
  assert.equal(C.tierFor(C.catalogEntry('cleaning_job_update'), { amount: 100 }), 'high');
  assert.equal(C.bodyAllowed(rs, { state: 'x', reason: 'y' }), true);
  assert.equal(C.bodyAllowed(rs, { state: 'x', checkOut: '2026-12-20' }), false);
  assert.equal(C.bodyAllowed(rs, [1]), false);
});

test('owner 22 Dec 2026: accounts, access, PINs, bank details and money are OPEN, always high, and the AI carries no secret', () => {
  const tierOf = (m, p) => C.CATALOG.find(e => e.method === m && e.path === p)?.tier;
  // Opened: each is high, so it is never done from the chat and waits for the person's own Approve in the ERP.
  for (const [m, p] of [
    ['POST', '/api/users/:id/resend-invite'], ['PUT', '/api/users/org-chart'],
    ['PUT', '/api/maintenance/approval-rules'],
    ['POST', '/api/departments'], ['DELETE', '/api/departments/:id'],
    ['POST', '/api/access-credentials'], ['PATCH', '/api/access-credentials/:id'],
    ['POST', '/api/owners/:id/invite'], ['POST', '/api/owners/:id/resend-invite'], ['POST', '/api/owners/:id/reset-email'],
    ['POST', '/api/owners/:id/accounts'], ['PATCH', '/api/owners/:id/accounts/:accountId'], ['DELETE', '/api/owners/:id/accounts/:accountId'],
    ['PATCH', '/api/units/:id/bank-account'], ['PUT', '/api/employees'],
    ['POST', '/api/payouts'], ['PATCH', '/api/payouts'], ['POST', '/api/payouts/run'], ['POST', '/api/reservations/mark-paid-out'],
    ['POST', '/api/payroll/generate'], ['POST', '/api/payment-vouchers'], ['POST', '/api/statements/send'],
    ['DELETE', '/api/reservations/:id/payments/:paymentId'], ['DELETE', '/api/expenses/:id'],
  ]) assert.equal(tierOf(m, p), 'high', `${m} ${p}`);
  // Owner, 23 Dec 2026: an opened route whose handler deletes rows, with no card to show which ones and no vetted
  // allowance in mcpWriteOverrides.ts, is SHUT again. src/lib/mcpRecheck.test.mjs holds the whole rule.
  // user_access_set is open again since 24 Dec 2026: it carries a card naming each permission it takes off the person.
  // users_create and users_update are open again since 24 Dec 2026: what they clear is the person's own sign-ins,
  // written down in mcpWriteOverrides.ts as the sibling PATCH routes already were, and the card says they are signed
  // out everywhere. The same for the two app-access routes and the department change.
  for (const id of ['users_access_set',
    'import_hostplatform_create']) {
    const e = C.catalogEntry(id);
    assert.equal(e.tier, 'excluded', id);
    assert.equal(e.reason, O.UNCARDED_DELETE_REASON, id);
  }
  // 24 Dec 2026: PUT /api/settings was in the list above until it was called and found to take ANY field. It writes
  // security.require2faDepartments, so the fence - which admits every key there is when the body list is 'any' -
  // reached two-step sign-in, and no card could have said what would change. Its own security review had written it
  // excluded; the open rule had been turning that into high. It is shut until the fields it reads are written out.
  assert.equal(C.catalogEntry('settings_set').tier, 'excluded');
  assert.equal(C.catalogEntry('settings_set').body, 'any');
  // Owner, 23 Dec 2026: the sign-in security route is shut outright, so it falls back to the 15 Dec rule's reason.
  assert.equal(C.catalogEntry('users_security').tier, 'excluded');
  assert.equal(C.catalogEntry('users_security').reason, C.ROWS_DELETE_REASON);
  // Owner, 23 Dec 2026: an account route that names one record and has no page to read it first stays SHUT. The
  // before-read check is never stood aside to open one (src/lib/mcpRecheck.test.mjs).
  for (const id of ['employees_renovators_access', 'departments_positions_update']) {
    const e = C.catalogEntry(id);
    assert.equal(e.tier, 'excluded', id);
    assert.equal(e.reason, O.NO_RECORD_PAGE_REASON, id);
  }
  // The red line is still never, and no open rule reaches it.
  for (const [m, p] of [['POST', '/api/ai-connector/approvals/:id'], ['POST', '/api/auth/login'], ['POST', '/api/users/:id/security/../../auth/login']]) {
    const e = C.CATALOG.find(x => x.method === m && x.path === p);
    if (e) assert.equal(e.tier, 'excluded', `${m} ${p}`);
  }
  for (const [prefix] of O.MUST_NEVER_OPEN) {
    for (const e of C.CATALOG.filter(x => x.path === prefix || x.path.startsWith(`${prefix}/`))) {
      assert.equal(e.tier, 'excluded', `${e.id} is on the red line`);
      assert.equal(C.fenceAdmits(e), false, `${e.id} is not admitted by the fence`);
    }
  }
  // Money stays high as it always was.
  for (const [m, p] of [['PATCH', '/api/payment-vouchers/:id'], ['POST', '/api/reservations/:id/payments']]) assert.equal(tierOf(m, p), 'high', `${m} ${p}`);
  // Owners: their bank and IC details are not fields the AI can fill. Where a route needs the account number, it is the
  // entry's typed secret: the person types it on the approval card, and a proposal carrying it is refused.
  for (const [m, p] of [['PATCH', '/api/owners/:id'], ['POST', '/api/owners']]) {
    const e = C.CATALOG.find(x => x.method === m && x.path === p);
    for (const k of ['bankName', 'accountHolder', 'bankAccount', 'accountNumber', 'ic']) assert.equal(e.body.includes(k), false, `${m} ${p} ${k}`);
  }
  for (const e of C.CATALOG) {
    if (e.tier === 'excluded' || !Array.isArray(e.body)) continue;
    for (const k of e.body.filter(x => /accountNumber|bankAccount|iban/i.test(x))) {
      assert.equal(e.secret?.key, k, `${e.id}: ${k} must be typed on the approval card, not sent by the AI`);
    }
  }
});

test('round 2, item B: values in full, a value too large or binary refused with the reason', async () => {
  assert.equal(C.valueRefusal({ note: 'x'.repeat(C.MAX_VALUE_CHARS) }), null);
  assert.match(C.valueRefusal({ note: 'x'.repeat(C.MAX_VALUE_CHARS + 1) }), /Note is 4001 characters long: over the 4000/);
  assert.match(C.valueRefusal({ note: 'ZZTEST\u0000bin' }), /hidden or control character \(U\+0000\)/);
  assert.equal(C.MAX_VALUE_CHARS, 4000);
  const long = 'ZZTEST reason '.repeat(60); // 840 characters: was cut at 200
  const { deps } = erp();
  const p = await propose(deps, { state: 'cancelled', reason: long });
  assert.equal(p.ok, true, p.message);
  assert.ok(p.body.summary.includes(`reason: none -> ${long}`) || p.body.summary.includes(long), 'the whole value is shown');
  assert.doesNotMatch(p.body.summary, /…/);
  const big = await propose(erp().deps, { state: 'cancelled', reason: 'y'.repeat(4001) });
  assert.equal(big.ok, false);
  assert.match(big.message, /Not proposed: Reason is 4001 characters long/);
});

test('the fence admits exactly the entry the permit names, its address, its body keys and query keys', () => {
  const permit = { userId: 'u1', entryId: 'reservation_status', method: 'PATCH', path: '/api/reservations/ZZTEST-R1', exp: NOW + 60_000 };
  const base = { method: 'PATCH', path: '/api/reservations/ZZTEST-R1', innerOk: true, actionId: 'mcpx_zztest0000000000001', permit, userId: 'u1', now: NOW, body: { state: 'checked_in' } };
  assert.equal(A.connectorDecision(base), 'write');
  assert.equal(A.connectorDecision({ ...base, body: { state: 'checked_in', staffNotes: 'x' } }), 'refuse', 'a key the entry does not take');
  assert.equal(A.connectorDecision({ ...base, body: A.UNREADABLE_BODY }), 'refuse', 'not JSON');
  assert.equal(A.connectorDecision({ ...base, path: '/api/reservations/ZZTEST-R2' }), 'refuse', 'another record');
  assert.equal(A.connectorDecision({ ...base, path: '/api/reservations/ZZTEST-R1?x=1' }), 'refuse', 'a query the entry does not read');
  assert.equal(A.connectorDecision({ ...base, method: 'DELETE' }), 'refuse');
  assert.equal(A.connectorDecision({ ...base, permit: { ...permit, entryId: 'auth_login' } }), 'refuse');
  // An excluded entry is never admitted, even with a permit naming it.
  const ex = C.CATALOG.find(e => e.tier === 'excluded' && !e.internal && !C.paramNames(e.path).length);
  assert.equal(A.connectorDecision({ ...base, method: ex.method, path: ex.path, body: undefined, permit: { ...permit, entryId: ex.id, method: ex.method, path: ex.path } }), 'refuse', ex.id);
  // Query keys: only the entry's own, and only the ones the permit carries.
  const as = { userId: 'u1', entryId: 'housekeeping_tasks_assign', method: 'POST', path: '/api/housekeeping/tasks/ZZTEST-T1/assign?force=1', exp: NOW + 60_000 };
  const ab = { ...base, method: 'POST', path: '/api/housekeeping/tasks/ZZTEST-T1/assign?force=1', permit: as, body: { cleanerIds: ['c1'] } };
  assert.equal(A.connectorDecision(ab), 'write');
  assert.equal(A.connectorDecision({ ...ab, path: '/api/housekeeping/tasks/ZZTEST-T1/assign' }), 'refuse', 'the query differs from the permit');
});

/* ---------- propose_change and confirm_action against a stand-in ERP ---------- */

const ALL_ON = { main: true, modules: Object.fromEntries(C.WRITE_MODULES.map(m => [m, true])), high: true };

/** A stand-in ERP: two companies' reservations (the person sees only company A's), the session middleware's gate
 *  (`can`), the route's own permission check (`routeRefuses`), and the pending-action store as mcp_pending_actions
 *  keeps it (single use, high-risk only once armed). */
function erp({ switches = ALL_ON, can = true, routeRefuses = false } = {}) {
  const st = {
    reservations: {
      'ZZTEST-R1': { id: 'ZZTEST-R1', externalRef: 'ZZTESTHM1', company: 'A', state: 'confirmed', staffNotes: '', updatedAt: '2026-12-13T01:00:00Z' },
      'ZZTEST-R9': { id: 'ZZTEST-R9', externalRef: 'ZZTESTHM9', company: 'B', state: 'confirmed', staffNotes: '', updatedAt: '2026-12-13T01:00:00Z' },
    },
    pending: new Map(), writes: [], audits: [], sent: [], n: 0,
  };
  const deps = {
    ready: async () => true,
    switches: async () => switches,
    can: async () => can,
    read: async (path) => {
      const m = /^\/api\/reservations\/([^/]+)$/.exec(path);
      const r = m && st.reservations[decodeURIComponent(m[1])];
      // Company scope: another company's record reads as not found, as the ERP answers it.
      if (!r || r.company !== 'A') return { ok: false, status: 404, message: 'Not found' };
      return { ok: true, status: 200, value: { ...r } };
    },
    // The unmasked read for the high-risk hash: the stand-in masks nothing, so it is the same read.
    readRaw: async (path, q) => deps.read(path, q),
    createPending: async ({ tier, actionId, payload, summary }) => {
      const id = `mcpx_zztest${String(++st.n).padStart(16, '0')}`;
      st.pending.set(id, { kind: 'change', tier, actionId, payload, summary, used: false, armed: false, user: 'u1', expiresAt: NOW + 600_000 });
      return { id, expiresAt: new Date(NOW + 600_000).toISOString() };
    },
    peekPending: async (id) => { const p = st.pending.get(id); return p && !p.used ? { kind: p.kind, tier: p.tier, armed: p.armed, actionId: p.actionId, payload: p.payload } : null; },
    arm: async (id) => { const p = st.pending.get(id); if (!p || p.used || p.armed || p.tier !== 'high') return null; p.armed = true; p.expiresAt = st.clock() + C.APPROVAL_TTL_MS; return new Date(p.expiresAt).toISOString(); },
    // As PENDING_SQL.consumeChange: a normal one only, once.
    consumePending: async (id) => {
      const p = st.pending.get(id);
      if (!p || p.used || p.tier === 'high') return null;
      p.used = true;
      return { id, kind: p.kind, payload: p.payload, summary: p.summary };
    },
    finishPending: async (id, outcome) => { st.pending.get(id).outcome = outcome; },
    write: async (cid, req) => {
      st.writes.push({ cid, ...req });
      if (routeRefuses) return { status: 403, body: { error: { code: 'FORBIDDEN', message: 'Your access to Reservations is view only.' } } };
      const id = decodeURIComponent(req.path.split('/')[3]);
      Object.assign(st.reservations[id], req.body, { updatedAt: '2026-12-13T02:00:01Z' });
      return { status: 200, body: { ok: true } };
    },
    audit: async (row) => { st.audits.push(row); },
    origin: 'https://zztest.example',
  };
  st.clock = () => NOW;
  /** The approval page's deps for one signed-in person (api/ai-connector/approvals/[id].ts): as PENDING_SQL.approveHigh. */
  const approval = (userId = 'u1') => ({
    switches: deps.switches, read: deps.read, write: deps.write, audit: deps.audit, finishPending: deps.finishPending,
    claim: async (id) => {
      const p = st.pending.get(id);
      if (!p || p.used || p.tier !== 'high' || !p.armed || p.user !== userId || p.expiresAt <= st.clock()) return null;
      // (named kinds are stored the same way: see the Connect rule test)
      p.used = true; // one SQL statement in the real store: nothing runs between the check and the claim
      return { id, kind: p.kind, payload: p.payload, summary: p.summary, actionId: p.actionId };
    },
    runNamed: async (kind, id, payload) => { st.sent.push({ kind, id, payload }); return { ok: true, status: 200, message: `Sent ${kind}` }; },
    reject: async (id) => { const p = st.pending.get(id); if (!p || p.used || p.tier !== 'high' || !p.armed || p.user !== userId) return false; p.used = true; p.outcome = 'cancelled'; return true; },
  });
  return { st, deps, approval };
}

const propose = (d, changes, id = 'ZZTEST-R1') => X.proposeChange(d, { action_id: 'reservation_status', target: id, changes });

test('switch off: propose_change refuses and names the switch', async () => {
  const off = erp({ switches: { ...ALL_ON, modules: { ...ALL_ON.modules, reservations: false } } });
  const r = await propose(off.deps, { state: 'checked_in' });
  assert.equal(r.ok, false);
  assert.equal(r.status, 403);
  assert.match(r.message, /"Reservations and guests" under AI write actions/);
  assert.equal(off.st.pending.size, 0);
  const main = await propose(erp({ switches: { ...ALL_ON, main: false } }).deps, { state: 'checked_in' });
  assert.match(main.message, /"Allow AI actions"/);
  // A high-risk change needs the high-risk switch too; a normal one of the same module does not.
  const noHigh = erp({ switches: { ...ALL_ON, high: false } });
  assert.match((await propose(noHigh.deps, { state: 'cancelled', reason: 'x' })).message, /High-risk actions/);
  assert.equal((await propose(noHigh.deps, { state: 'checked_in' })).ok, true);
});

test('normal: propose writes nothing; confirm runs once; a second confirm is refused', async () => {
  const { st, deps } = erp();
  const p = await propose(deps, { state: 'checked_in' });
  assert.equal(p.ok, true);
  assert.equal(p.body.tier, 'normal');
  assert.match(p.body.summary, /Status: Confirmed -> Checked in/);
  assert.equal(st.writes.length, 0, 'propose writes no business data');
  assert.equal(st.reservations['ZZTEST-R1'].state, 'confirmed');
  const c = await X.confirmChange(deps, p.body.confirmationId);
  assert.equal(c.ok, true, c.message);
  assert.equal(st.writes.length, 1);
  assert.deepEqual(st.writes[0], { cid: p.body.confirmationId, entryId: 'reservation_status', method: 'PATCH', path: '/api/reservations/ZZTEST-R1', body: { state: 'checked_in' } });
  assert.equal(st.reservations['ZZTEST-R1'].state, 'checked_in');
  const again = await X.confirmChange(deps, p.body.confirmationId);
  assert.equal(again, null, 'claimed: not open any more (confirm_action answers "not open")');
  assert.equal(st.writes.length, 1);
});

test('audit: one row with who-agnostic before / after, the confirmationId, the action and via ai_connector', async () => {
  const { st, deps } = erp();
  const p = await propose(deps, { state: 'checked_in' });
  await X.confirmChange(deps, p.body.confirmationId);
  assert.equal(st.audits.length, 1);
  const a = st.audits[0];
  assert.equal(a.action, 'ai_connector.reservation_status');
  assert.equal(a.entityTable, 'reservations');
  assert.equal(a.entityId, 'ZZTEST-R1');
  assert.deepEqual(a.before, { state: 'confirmed' });
  assert.equal(a.after.state, 'checked_in');
  assert.equal(a.after.confirmationId, p.body.confirmationId);
  assert.equal(a.after.actionId, 'reservation_status');
  assert.equal(a.after.via, 'ai_connector');
});

test('stale: a record changed since the proposal is refused, nothing written', async () => {
  const { st, deps } = erp();
  const p = await propose(deps, { state: 'checked_in' });
  st.reservations['ZZTEST-R1'].updatedAt = '2026-12-13T01:30:00Z';
  const c = await X.confirmChange(deps, p.body.confirmationId);
  assert.equal(c.ok, false);
  assert.equal(c.status, 409);
  assert.match(c.message, /changed since this was proposed/);
  assert.equal(st.writes.length, 0);
});

test('another company\'s record and a person without the permission are refused', async () => {
  const { st, deps } = erp();
  const other = await propose(deps, { state: 'checked_in' }, 'ZZTEST-R9');
  assert.equal(other.ok, false);
  assert.match(other.message, /not found, or your account cannot see it/);
  const gate = await propose(erp({ can: false }).deps, { state: 'checked_in' });
  assert.equal(gate.ok, false);
  assert.equal(gate.status, 403);
  // The route's own check, run again as the person at confirm.
  const route = erp({ routeRefuses: true });
  const p = await propose(route.deps, { state: 'checked_in' });
  const c = await X.confirmChange(route.deps, p.body.confirmationId);
  assert.equal(c.ok, false);
  assert.equal(c.status, 403);
  assert.match(c.message, /refused it for your account/);
  assert.equal(route.st.audits.length, 0);
  assert.equal(st.pending.size, 0);
});

test('fields the entry does not take are refused at propose', async () => {
  const r = await propose(erp().deps, { state: 'checked_in', checkOut: '2026-12-31' });
  assert.equal(r.ok, false);
  assert.match(r.message, /cannot take \(Checkout date\)\. It can change: Status, Reason\./);
  const ex = await X.proposeChange(erp().deps, { action_id: 'supply_chain_engine_session' });
  assert.equal(ex.ok, false);
  assert.match(ex.message, /Not available through the AI Connector/);
});

test('high (round 2, item A): confirm in the chat writes nothing, returns no secret, and says where to approve', async () => {
  const { st, deps } = erp();
  const p = await propose(deps, { state: 'cancelled', reason: 'ZZTEST duplicate' });
  assert.equal(p.body.tier, 'high');
  assert.match(p.body.instruction, /never done from the chat/);
  const c = await X.confirmChange(deps, p.body.confirmationId);
  assert.equal(c.ok, true);
  assert.equal(c.status, 202);
  assert.equal(c.body.done, false);
  assert.equal(c.body.awaitingApproval, true);
  assert.match(c.body.message, /System > AI Connector > "AI actions waiting for your approval" \(https:\/\/zztest\.example\/system\/ai-connector\?approvals=1\) and click Approve/);
  assert.equal(st.writes.length, 0, 'nothing written');
  assert.equal(st.reservations['ZZTEST-R1'].state, 'confirmed');
  const reply = JSON.stringify([p, c]);
  assert.doesNotMatch(reply, /phrase|second_confirmation|CANCEL_RESERVATION|CANCEL RESERVATION/, 'no code or phrase ever reaches the model');
  assert.equal(Object.keys(c.body).sort().join(), 'awaitingApproval,done,expiresAt,message');
  const again = await X.confirmChange(deps, p.body.confirmationId);
  assert.equal(again.ok, false, 'confirming again in the chat does nothing more');
  assert.equal(st.writes.length, 0);
  assert.deepEqual(st.audits.map(a => a.action), ['ai_connector.proposed', 'ai_connector.sent_for_approval']);
  assert.equal(st.audits[0].after.via, 'ai_connector');
});

test('high: approved in the ERP by the proposer runs once (double click safe); by another person refused', async () => {
  const { st, deps, approval } = erp();
  const p = await propose(deps, { state: 'cancelled', reason: 'ZZTEST duplicate' });
  await X.confirmChange(deps, p.body.confirmationId);
  const other = await X.approveChange(approval('u2'), p.body.confirmationId);
  assert.equal(other.ok, false);
  assert.equal(other.status, 404);
  assert.equal(st.writes.length, 0, 'another person cannot approve it');
  assert.equal((await X.rejectChange(approval('u2'), p.body.confirmationId)).ok, false, 'nor reject it');
  const [a, b] = await Promise.all([X.approveChange(approval(), p.body.confirmationId), X.approveChange(approval(), p.body.confirmationId)]);
  assert.equal([a, b].filter(o => o.ok).length, 1, 'one of two clicks runs it');
  assert.equal(st.writes.length, 1);
  assert.equal(st.reservations['ZZTEST-R1'].state, 'cancelled');
  assert.deepEqual(st.audits.map(x => x.action), ['ai_connector.proposed', 'ai_connector.sent_for_approval', 'ai_connector.reservation_status', 'ai_connector.approved']);
  const write = st.audits[2];
  assert.deepEqual(write.before, { state: 'confirmed', reason: null });
  assert.equal(write.after.state, 'cancelled');
});

test('high: rejected or expired never runs; a stale "before" is refused at approval', async () => {
  const r = erp();
  const p = await propose(r.deps, { state: 'cancelled', reason: 'x' });
  await X.confirmChange(r.deps, p.body.confirmationId);
  const rej = await X.rejectChange(r.approval(), p.body.confirmationId);
  assert.equal(rej.ok, true);
  assert.equal((await X.approveChange(r.approval(), p.body.confirmationId)).ok, false, 'rejected: never runs');
  assert.equal(r.st.writes.length, 0);
  assert.equal(r.st.audits.at(-1).action, 'ai_connector.rejected');

  const e = erp();
  const pe = await propose(e.deps, { state: 'cancelled', reason: 'x' });
  const ce = await X.confirmChange(e.deps, pe.body.confirmationId);
  assert.equal(Date.parse(ce.body.expiresAt), NOW + 24 * 3600_000, 'waits 24 hours');
  e.st.clock = () => NOW + 24 * 3600_000 + 1;
  const late = await X.approveChange(e.approval(), pe.body.confirmationId);
  assert.equal(late.ok, false);
  assert.equal(e.st.writes.length, 0, 'expired: never runs');

  const s = erp();
  const ps = await propose(s.deps, { state: 'cancelled', reason: 'x' });
  await X.confirmChange(s.deps, ps.body.confirmationId);
  s.st.reservations['ZZTEST-R1'].updatedAt = '2026-12-13T05:00:00Z';
  const stale = await X.approveChange(s.approval(), ps.body.confirmationId);
  assert.equal(stale.ok, false);
  assert.equal(stale.status, 409);
  assert.match(stale.message, /changed since this was proposed/);
  assert.equal(s.st.writes.length, 0);
});

test('no daily ceiling (owner, 25 Dec 2026): past the old 30 normal and 10 high, and each still needs its own yes', async () => {
  const { st, deps, approval } = erp();
  // 35 normal ones by the same person: each is proposed (nothing written), confirmed once, and cannot be confirmed twice.
  for (let i = 1; i <= 35; i++) {
    st.reservations['ZZTEST-R1'].state = 'confirmed';
    const p = await propose(deps, { state: 'checked_in' });
    assert.equal(st.writes.length, i - 1, `normal ${i}: nothing is written before the yes`);
    const c = await X.confirmChange(deps, p.body.confirmationId);
    assert.equal(c.ok, true, `normal ${i} runs: ${c.message ?? ''}`);
    assert.equal(st.writes.length, i);
    assert.equal(await X.confirmChange(deps, p.body.confirmationId), null, `normal ${i}: one yes, one action`);
    assert.equal(st.writes.length, i);
  }
  // 15 high-risk ones: the yes in the chat only sends each for approval; only its own Approve in the ERP writes.
  for (let i = 1; i <= 15; i++) {
    st.reservations['ZZTEST-R1'].state = 'confirmed';
    const p = await propose(deps, { state: 'cancelled', reason: 'x' });
    assert.equal((await X.approveChange(approval(), p.body.confirmationId)).status, 404, `high ${i}: no Approve before the yes`);
    assert.equal((await X.confirmChange(deps, p.body.confirmationId)).status, 202, `high ${i}: sent for approval`);
    assert.equal(st.writes.length, 35 + i - 1, `high ${i}: the chat wrote nothing`);
    const o = await X.approveChange(approval(), p.body.confirmationId);
    assert.equal(o.ok, true, `high ${i} runs on Approve: ${o.message ?? ''}`);
    assert.equal(st.writes.length, 35 + i);
    assert.equal((await X.approveChange(approval(), p.body.confirmationId)).status, 404, `high ${i}: one Approve, one action`);
  }
});

test('a switch turned off after the proposal stops the confirm too', async () => {
  const sw = { ...ALL_ON, modules: { ...ALL_ON.modules } };
  const { st, deps } = erp({ switches: sw });
  const p = await propose(deps, { state: 'checked_in' });
  sw.modules.reservations = false;
  const c = await X.confirmChange(deps, p.body.confirmationId);
  assert.equal(c.status, 403);
  assert.equal(st.writes.length, 0);
});

/* ---------- migration 0475 on real SQL ---------- */

test('migration 0475 on real SQL: change proposals, arming, single use, no daily ceiling, and the audit source', async () => {
  const { PGlite } = await import('@electric-sql/pglite');
  const db = new PGlite();
  await db.exec('CREATE SCHEMA pos; SET search_path = pos, public;');
  await db.exec('CREATE TABLE users (id TEXT PRIMARY KEY)');
  await db.exec("INSERT INTO users VALUES ('u1')");
  const strip = (f) => fs.readFileSync(new URL(`../../migrations-pg/${f}`, import.meta.url), 'utf8')
    .split('\n').filter(l => !/^\s*(set local|select demo\.sync|GRANT |ALTER TABLE .* OWNER TO)/i.test(l)).join('\n');
  await db.exec(strip('0380_mcp_pending_actions.sql'));
  await db.exec(strip('0396_mcp_write_actions.sql'));
  const q = async (sql, ...args) => { let i = 0; return (await db.query(sql.replace(/\?/g, () => `$${++i}`), args)).rows; };
  const iso = (t) => new Date(t).toISOString();
  await assert.rejects(() => q(A.PENDING_SQL.insert, 'x0', 't1', 'u1', 'change', '{}', 's', iso(NOW), iso(NOW + 1e6)), /check/i, 'before 0475');
  // The trigger function writes to pos.audit_log and masks with pos.audit_mask (0473); a minimal stand-in of both.
  await db.exec(`CREATE TABLE audit_log (id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY, actor_id TEXT, actor_label TEXT NOT NULL, action TEXT NOT NULL,
    entity_table TEXT NOT NULL, entity_id TEXT NOT NULL, before_state TEXT, after_state TEXT, source TEXT NOT NULL DEFAULT 'web', occurred_at TEXT NOT NULL, on_behalf_of TEXT);
    CREATE FUNCTION pos.audit_mask(j jsonb) RETURNS jsonb LANGUAGE sql AS 'select j';`);
  // 0378's AI apps table, as 0475 adds the registration throttle's column to it.
  await db.exec('CREATE TABLE mcp_oauth_clients (client_id TEXT PRIMARY KEY, client_name TEXT, redirect_uris TEXT NOT NULL, created_at TEXT NOT NULL)');
  // 0378's tokens table, as 0475 adds the return address each sign-in used.
  await db.exec('CREATE TABLE mcp_tokens (id TEXT PRIMARY KEY, client_id TEXT)');
  await db.exec(strip('0475_mcp_write_catalog.sql'));
  await db.exec("INSERT INTO mcp_oauth_clients VALUES ('c1', 'ZZTEST', '[]', '2026-12-14T00:00:00Z')");
  await q('UPDATE mcp_oauth_clients SET registered_ip_hash = ? WHERE client_id = ?', 'h1', 'c1');
  await db.exec(strip('0475_mcp_write_catalog.sql')); // RE-RUN: safe

  const ins = (id, tier, user = 'u1') => q(A.PENDING_SQL.insertChange, id, 't1', user, '{"label":"X"}', 's', iso(NOW), iso(NOW + A.ACTION_TTL_MS), tier, 'reservation_status');
  await db.exec("INSERT INTO users VALUES ('u2')");
  await ins('n1', 'normal');
  await ins('h1', 'high');
  await assert.rejects(() => ins('bad', 'extreme'), /check/i);
  const now = iso(NOW + 1000);
  const day = iso(NOW + 1000 + C.APPROVAL_TTL_MS);
  const consume = (id, tok = 't1', at = now) => q(A.PENDING_SQL.consumeChange, at, id, tok, 'u1', at);
  const approve = (id, user = 'u1', at = now) => q(A.PENDING_SQL.approveHigh, at, id, user, at);
  assert.deepEqual((await q(A.PENDING_SQL.peekFull, 'h1', 't1', 'u1', now)).map(r => [r.kind, r.tier, r.armed_at, r.action_id]), [['change', 'high', null, 'reservation_status']]);
  assert.equal((await consume('h1')).length, 0, 'high: never claimed from the chat');
  assert.equal((await approve('h1')).length, 0, 'high: not approvable before it is sent for approval');
  assert.equal((await q(A.PENDING_SQL.arm, now, day, 'h1', 't9', 'u1', now)).length, 0, 'another connection cannot send it');
  assert.deepEqual((await q(A.PENDING_SQL.arm, now, day, 'h1', 't1', 'u1', now)).map(r => r.expires_at), [day]);
  assert.equal((await q(A.PENDING_SQL.arm, now, day, 'h1', 't1', 'u1', now)).length, 0, 'sent once');
  assert.equal((await q(A.PENDING_SQL.arm, now, day, 'n1', 't1', 'u1', now)).length, 0, 'a normal one is never sent for approval');
  assert.equal((await consume('h1')).length, 0, 'sent for approval: still never claimed from the chat');
  assert.equal((await approve('h1', 'u2')).length, 0, 'only the proposer approves');
  assert.equal((await q(A.PENDING_SQL.rejectHigh, now, 'h1', 'u2')).length, 0, 'only the proposer rejects');
  assert.equal((await approve('h1', 'u1', iso(NOW + 1000 + C.APPROVAL_TTL_MS + 1))).length, 0, 'expired: never runs');
  assert.equal((await approve('h1')).length, 1);
  assert.equal((await approve('h1')).length, 0, 'claimed once (double click)');
  await ins('h2', 'high');
  await q(A.PENDING_SQL.arm, now, day, 'h2', 't1', 'u1', now);
  assert.equal((await q(A.PENDING_SQL.rejectHigh, now, 'h2', 'u1')).length, 1);
  assert.equal((await approve('h2')).length, 0, 'rejected: never runs');
  assert.equal((await consume('n1', 't1', iso(NOW + A.ACTION_TTL_MS + 1))).length, 0, 'lapsed');
  assert.equal((await consume('n1')).length, 1);
  assert.equal((await consume('n1')).length, 0, 'single use');
  // The older named actions are claimed once, the same way.
  await q(A.PENDING_SQL.insert, 'm1', 't1', 'u1', 'meeting', '{}', 's', iso(NOW), iso(NOW + A.ACTION_TTL_MS));
  assert.equal((await q(A.PENDING_SQL.consumeTiers, now, 'm1', 't1', 'u1', now)).length, 1);
  assert.equal((await q(A.PENDING_SQL.consumeTiers, now, 'm1', 't1', 'u1', now)).length, 0, 'single use');
  // No daily ceiling in the claims themselves (25 Dec 2026; it was 30 normal and 10 high): each row still once only.
  await db.exec("INSERT INTO users VALUES ('u3')");
  for (let i = 0; i < 35; i++) {
    await ins(`many-n${i}`, 'normal', 'u3');
    const claim = () => q(A.PENDING_SQL.consumeChange, now, `many-n${i}`, 't1', 'u3', now);
    assert.equal((await claim()).length, 1, `normal ${i + 1} is claimed`);
    assert.equal((await claim()).length, 0, `normal ${i + 1} is single use`);
  }
  for (let i = 0; i < 15; i++) {
    await ins(`many-h${i}`, 'high', 'u3');
    assert.equal((await approve(`many-h${i}`, 'u3')).length, 0, `high ${i + 1} waits until it is sent for approval`);
    await q(A.PENDING_SQL.arm, now, day, `many-h${i}`, 't1', 'u3', now);
    assert.equal((await approve(`many-h${i}`, 'u3')).length, 1, `high ${i + 1} is claimed on Approve`);
    assert.equal((await approve(`many-h${i}`, 'u3')).length, 0, `high ${i + 1} is single use`);
  }
  // The Connect rule: a named action going outside is high tier; never claimed from the chat, approved by the proposer.
  await q(A.PENDING_SQL.insertNamedHigh, 'x1', 't1', 'u1', 'email', '{"to":["zztest@example.com"]}', 's', iso(NOW), iso(NOW + A.ACTION_TTL_MS));
  assert.equal((await q(A.PENDING_SQL.consumeTiers, now, 'x1', 't1', 'u1', now)).length, 0, 'an outside email is never claimed from the chat');
  assert.equal((await approve('x1')).length, 0, 'not before it is sent for approval');
  await q(A.PENDING_SQL.arm, now, day, 'x1', 't1', 'u1', now);
  assert.equal((await approve('x1', 'u2')).length, 0);
  assert.deepEqual((await approve('x1')).map(r => r.kind), ['email']);
  // The approval list: the person's own, with the AI app's return address.
  await db.exec(`INSERT INTO mcp_tokens (id, client_id, redirect_uri) VALUES ('t1', 'c1', 'https://claude.ai/api/mcp/auth_callback');
    UPDATE mcp_oauth_clients SET redirect_uris = '["https://claude.ai/api/mcp/auth_callback"]' WHERE client_id = 'c1';`);
  const list = await q(A.PENDING_SQL.listApprovals, 'u1', now, 'u1');
  assert.deepEqual(list.map(r => [r.id, r.kind, r.outcome]).sort(), [['h1', 'change', null], ['h2', 'change', 'cancelled'], ['x1', 'email', null]]);
  assert.equal(list[0].redirect_uris, '["https://claude.ai/api/mcp/auth_callback"]');
  assert.equal(list[0].redirect_uri, 'https://claude.ai/api/mcp/auth_callback', 'the return address the sign-in actually used');
  assert.equal(list[0].client_id, 'c1');
  assert.equal((await q(A.PENDING_SQL.listApprovals, 'u2', now, 'u2')).length, 0);
  // With no daily ceiling a person can have over 50 in a day: one still waiting is never pushed off the page by newer
  // finished ones, and the finished ones stay at the latest 50.
  await db.exec("INSERT INTO users VALUES ('u4')");
  await ins('old-waiting', 'high', 'u4');
  await q(A.PENDING_SQL.arm, now, day, 'old-waiting', 't1', 'u4', now);
  for (let i = 0; i < 60; i++) {
    const at = iso(NOW + 2000 + i);
    await ins(`done-${i}`, 'high', 'u4');
    await q(A.PENDING_SQL.arm, at, day, `done-${i}`, 't1', 'u4', at);
    assert.equal((await approve(`done-${i}`, 'u4', at)).length, 1);
  }
  const busy = (await q(A.PENDING_SQL.listApprovals, 'u4', now, 'u4')).map(r => r.id);
  assert.ok(busy.includes('old-waiting'), 'the waiting one is still on the page');
  assert.equal(busy.filter(id => id.startsWith('done-')).length, 50);

  // Row triggers: a write stamped with app.via says so; the others stay 'row' (a person) and 'system' (no one).
  await db.exec(`CREATE TABLE zztest_things (id TEXT PRIMARY KEY, label TEXT);
    CREATE TRIGGER audit_row AFTER INSERT OR UPDATE OR DELETE ON pos.zztest_things FOR EACH ROW EXECUTE FUNCTION pos.audit_row_change('zztest_things', 'id');`);
  await db.exec(`BEGIN; SELECT set_config('app.actor_id', 'u1', true), set_config('app.actor_label', 'ZZTEST Person', true), set_config('app.via', 'ai_connector', true);
    INSERT INTO zztest_things VALUES ('z1', 'a'); COMMIT;`);
  await db.exec(`BEGIN; SELECT set_config('app.actor_id', 'u1', true), set_config('app.actor_label', 'ZZTEST Person', true), set_config('app.via', '', true);
    UPDATE zztest_things SET label = 'b' WHERE id = 'z1'; COMMIT;`);
  await db.exec(`INSERT INTO zztest_things VALUES ('z2', 'c')`);
  // Imports (live test, 14 Dec 2026): by System (a webhook, the worker) and by the person who ran one.
  await db.exec(`BEGIN; SELECT set_config('app.actor_id', '', true), set_config('app.actor_label', 'System', true), set_config('app.via', 'import', true);
    INSERT INTO zztest_things VALUES ('z3', 'd'); COMMIT;`);
  await db.exec(`BEGIN; SELECT set_config('app.actor_id', 'u1', true), set_config('app.actor_label', 'ZZTEST Person', true), set_config('app.via', 'import', true);
    UPDATE zztest_things SET label = 'e' WHERE id = 'z3'; COMMIT;`);
  const rows = (await db.query('SELECT entity_id, action, source, actor_id, actor_label, before_state, after_state FROM audit_log ORDER BY id')).rows;
  assert.deepEqual(rows.map(r => [r.entity_id, r.action, r.source]), [['z1', 'zztest_things.insert', 'ai_connector'], ['z1', 'zztest_things.update', 'row'], ['z2', 'zztest_things.insert', 'system'], ['z3', 'zztest_things.insert', 'import'], ['z3', 'zztest_things.update', 'import']]);
  assert.deepEqual([rows[3].actor_id, rows[3].actor_label], [null, 'System']);
  assert.deepEqual([rows[4].actor_id, rows[4].actor_label], ['u1', 'ZZTEST Person']);
  assert.deepEqual(JSON.parse(rows[1].before_state), { label: 'a' });
  assert.deepEqual(JSON.parse(rows[1].after_state), { label: 'b' });
  await db.close();
});

test('round 2, item A: the approval routes run as the signed-in person (their own cookie session), only their own items', () => {
  const src = f => fs.readFileSync(new URL(`../../functions/api/ai-connector/approvals/${f}`, import.meta.url), 'utf8');
  const post = src('[id].ts');
  assert.match(post, /connectorGate\(request, env, false\)/, 'a signed-in ERP session');
  assert.match(post, /cookie: request\.headers\.get\('cookie'\)/, 'the write goes through the ERP route with the person\'s own session');
  assert.doesNotMatch(post, /authorization|MCP_INNER|grantActionPermit|tokenId/i, 'never the connector token or its permit');
  assert.match(post, /approvePendingHigh\(env, cid, session\.userId\)/);
  assert.match(post, /rejectPendingHigh\(env, cid, session\.userId\)/);
  assert.match(src('index.ts'), /listApprovals\(env, gate\.session\.userId\)/);
  assert.match(src('index.ts'), /'expired'/);
  // The connector's in-process route table never holds the approval routes (functions/api/ai-connector is left out).
  assert.equal(fs.readFileSync(new URL('../../functions/_lib/apiRoutes.generated.ts', import.meta.url), 'utf8').includes('ai-connector'), false);
  const rbac = JSON.parse(fs.readFileSync(new URL('../../scripts/api-checks/rbac-matrix.expected.json', import.meta.url), 'utf8'));
  assert.equal(rbac['GET /api/ai-connector/approvals'], 'AAAAFFFU');
  assert.equal(rbac['POST /api/ai-connector/approvals/[id]'], 'AAAAFFFU');
});

test('the Connect rule: an email / invitation / Mail Center reply going outside, sent for approval, runs only when the proposer approves it in the ERP', async () => {
  const { st, approval } = erp();
  const put = (id, kind, extra = {}) => st.pending.set(id, { kind, tier: 'high', actionId: null, payload: { to: ['zztest@example.com'], subject: 'ZZTEST' }, summary: 'To: zztest@example.com', used: false, armed: true, user: 'u1', expiresAt: NOW + C.APPROVAL_TTL_MS, ...extra });
  put('e1', 'email'); put('e2', 'meeting'); put('e3', 'mail_reply'); put('e4', 'email', { armed: false }); put('e5', 'email', { expiresAt: NOW - 1 });
  assert.equal((await X.approveChange(approval('u2'), 'e1')).ok, false, 'another person cannot send it');
  assert.equal(st.sent.length, 0);
  const [a, b] = await Promise.all([X.approveChange(approval(), 'e1'), X.approveChange(approval(), 'e1')]);
  assert.equal([a, b].filter(o => o.ok).length, 1, 'sent once (double click)');
  assert.equal((await X.approveChange(approval(), 'e2')).ok, true);
  assert.equal((await X.rejectChange(approval(), 'e3')).ok, true);
  assert.equal((await X.approveChange(approval(), 'e3')).ok, false, 'rejected: never sent');
  assert.equal((await X.approveChange(approval(), 'e4')).ok, false, 'not sent for approval from the chat yet');
  assert.equal((await X.approveChange(approval(), 'e5')).ok, false, 'expired: never sent');
  assert.deepEqual(st.sent.map(x => [x.kind, x.id]), [['email', 'e1'], ['meeting', 'e2']]);
  assert.deepEqual(st.audits.filter(x => x.action === 'ai_connector.approved').map(x => x.after.kind), ['email', 'meeting']);
  // The connector side (mcpActionTools.ts, read as source: it imports the whole route table): the tier comes from the
  // recipients; internal-only stays a chat confirm; a high one is only sent for approval, before any claim.
  const src = fs.readFileSync(new URL('../../functions/_lib/mcpActionTools.ts', import.meta.url), 'utf8');
  assert.match(src, /const outside = outsideRecipients\(kind, payload\);/, "never the sender's own domain");
  assert.match(src, /tier: outside\.length \? 'high' : undefined/);
  const confirm = src.slice(src.indexOf('async function confirmTool'), src.indexOf('const targetOfEmail'));
  assert.ok(confirm.indexOf('armPending(') > 0 && confirm.indexOf('armPending(') < confirm.indexOf('consumePendingAction('), 'sent for approval before any claim');
  assert.match(confirm, /\(peek\.kind === 'meeting' \|\| peek\.kind === 'email'\) && peek\.tier === 'high'/);
  assert.match(src, /export async function runApprovedNamed/);
});

/* ---------- independent review of 4ec5f9a7 ---------- */

/** The reviewed normal set, listed here on purpose: adding an entry to it is a reviewed change to this test too. */
const NORMAL_SET = [
  'categories_create', 'categories_update', 'cleaning_job_update', 'fleet_health_create', 'fleet_health_update',
  'housekeeping_guest_left', 'housekeeping_tasks_checklist_create', 'housekeeping_tasks_start', 'inventory_update', 'it_support_tickets_confirm',
  'maintenance_issues_create', 'maintenance_issues_kind_set', 'maintenance_issues_need_outsource', 'maintenance_issues_pass_key_done',
  'maintenance_issues_start', 'maintenance_issues_support', 'maintenance_issues_windows_create', 'maintenance_job_update',
  // (the Meetings writes left this list on 22 Dec 2026: every one of them is open and high, so each waits for the
  //  person's own Approve in the ERP, because the hub decides what a change does to the people invited)
  'messages_threads_draft', 'messages_threads_update', 'notifications_update', 'product_models_create',
  'product_models_update', 'properties_channels_lookup', 'rate_cards_compute', 'reservation_details', 'reservation_status',
  'residence_rules_create', 'residence_rules_update', 'reviews_draft', 'table_layouts_columns_set', 'table_layouts_create',
  'table_layouts_update', 'unit_bed_sizes_create', 'unit_bed_sizes_update', 'unit_layout_types_create',
  'unit_layout_types_update', 'units_channels_lookup', 'units_readiness_update', 'vehicles_create', 'vehicles_update',
];

test('independent review: normal is ONLY the reviewed allow-list; everything else is high or excluded', () => {
  const normal = C.CATALOG.filter(e => e.tier === 'normal').map(e => e.id).sort();
  // The reviewed list, less anything the no-delete rule still shuts (nothing on the list is opened: an opened entry is
  // always high, never normal).
  const shut = new Set(C.CATALOG.filter(e => e.tier === 'excluded').map(e => e.id));
  assert.deepEqual(normal, [...NORMAL_SET].filter(id => !shut.has(id)).sort(), 'the normal set changed: review it, then update NORMAL_ALLOW and this list');
  assert.deepEqual([...C.NORMAL_ALLOW].sort(), [...NORMAL_SET].sort());
  // A second wall: an entry marked normal that is not on the list is high anyway.
  const fake = { ...C.catalogEntry('reservation_details'), id: 'zztest_not_listed' };
  assert.equal(C.tierFor(fake, { staffNotes: 'x' }), 'high');
  // Item 5 and the engine's list: never normal.
  for (const id of ['owners_update', 'owners_create', 'contract_types_create', 'contract_types_update', 'reviews_guest_rules_create', 'reviews_guest_rules_update',
    'reviews_guest_templates_create', 'reviews_guest_templates_update', 'reservations_create', 'reservations_duplicate', 'reservations_unit_move_create',
    'reservations_unit_move_delete', 'expenses_utility_accounts', 'attendance_update', 'attendance_create', 'working_hours_set', 'punch_sites_set', 'tasks_complete',
    'maintenance_issues_end', 'delivery_zones_create', 'reviews_guest_reviews_bad_guest']) {
    const e = C.catalogEntry(id);
    assert.ok(e, id);
    assert.notEqual(e.tier, 'normal', id);
  }
  // Anything feeding pay, payouts, owner statements, prices or rates is never normal.
  for (const e of C.CATALOG) if (/\/(payouts?|payroll|statements|rates?|pricing|prices?|service-prices|clean-prices|unit-prices|owner-close|rate-cards)(\/|$)/.test(e.path) && e.id !== 'rate_cards_compute') assert.notEqual(e.tier, 'normal', e.id);
  // Owners: never their email (the owner portal's sign-in).
  assert.equal(C.catalogEntry('owners_update').body.includes('email'), false);
  // Reopening a repair job (its state) is high.
  assert.equal(C.tierFor(C.catalogEntry('maintenance_job_update'), { state: 'open' }), 'high');
  assert.equal(C.tierFor(C.catalogEntry('maintenance_job_update'), { title: 'ZZTEST' }), 'normal');
});

test('independent review item 1: every catalog entry that can invite or send outside turns high for any outside address', () => {
  // Meetings writes are open again (owner, 22 Dec 2026), always high, so the outside rule is what the card shows.
  assert.equal(C.catalogEntry('meeting_book').tier, 'high');
  const book = { ...C.catalogEntry('meeting_book'), id: 'reservation_details', tier: 'normal', open: undefined };
  assert.deepEqual(book.recipients, ['guestEmails']);
  assert.equal(C.tierFor(book, { title: 'ZZTEST', guestEmails: ['a@theconts.com', 'b@ops.dreamcrafter.my'] }), 'normal');
  assert.equal(C.tierFor(book, { title: 'ZZTEST', guestEmails: ['zztest@gmail.com'] }), 'high');
  assert.equal(C.tierFor(book, { title: 'ZZTEST', guestEmails: ['ZZTEST <zztest@example.com>, a@theconts.com'] }), 'high', 'display names and lists');
  assert.equal(C.tierFor(book, { title: 'ZZTEST', guestEmails: ['not an address'] }), 'high', 'cannot be checked: outside');
  assert.equal(C.tierFor({ ...C.catalogEntry('meetings_meetings_update'), id: 'reservation_details', tier: 'normal', open: undefined }, { guestEmails: ['zztest@example.com'] }), 'high');
  // Ratchet: no normal entry has an address / recipient field without the rule covering it.
  const SENDS = /email|recipient|invite|notify|^(to|cc|bcc|guests?|phone|whatsapp)$/i;
  for (const e of C.CATALOG.filter(x => x.tier === 'normal')) {
    assert.ok(Array.isArray(e.body), `${e.id}: a normal entry names its fields`);
    for (const k of e.body.filter(k => SENDS.test(k))) assert.ok(e.recipients?.includes(k), `${e.id}: ${k} can send outside but has no recipients rule`);
  }
});

test('independent review item 4: hidden, direction and control characters are refused in every proposed value', () => {
  for (const ch of ['\u200B', '\u200C', '\u200E', '\u200F', '\u202A', '\u202B', '\u202C', '\u202D', '\u202E', '\u2066', '\u2067', '\u2068', '\u2069', '\u2028', '\u2029', '\uFEFF', '\u0000', '\u0007', '\u000B', '\u000C', '\u001B', '\u007F', '\u0085', '\u009F']) {
    assert.match(C.valueRefusal({ note: `ZZTEST${ch}x` }) ?? '', /hidden or control character/, JSON.stringify(ch));
    assert.match(C.valueRefusal({ nested: [{ deep: `ZZTEST${ch}x` }] }) ?? '', /hidden or control character/, `nested ${JSON.stringify(ch)}`);
  }
  assert.equal(C.valueRefusal({ note: 'ZZTEST line\n\tline' }), null, 'tab and newline are fine');
  // Re-review of 76c24ac4: \r is allowed (normalised to \n) and so is the zero-width joiner (emoji, some scripts).
  assert.equal(C.valueRefusal({ note: 'ZZTEST line\r\nline\rend' }), null);
  assert.deepEqual(C.normaliseBreaks({ a: ['x\r\ny', 'p\rq'] }), { a: ['x\ny', 'p\nq'] });
  assert.equal(C.valueRefusal({ note: 'ZZTEST \u{1F468}\u200D\u{1F469}' }), null);
  assert.match(C.valueRefusal({ ['a\u202Eb']: 'x' }) ?? '', /hidden/, 'in a field name too');
  // Emails, invitations and replies: the same, and the one-line fields carry no line break.
  assert.equal(C.payloadTextRefusal({ to: ['a@theconts.com'], subject: 'ZZTEST', text: 'Hi\nthere' }), null);
  assert.match(C.payloadTextRefusal({ to: ['a@theconts.com'], subject: 'ZZTEST\nApproved: yes', text: 'Hi' }) ?? '', /Subject must be on one line/);
  assert.match(C.payloadTextRefusal({ guestEmails: ['a@theconts.com\u200B'] }) ?? '', /hidden/);
  assert.match(C.payloadTextRefusal({ title: 'ZZTEST', notes: 'ok\u2028Approve' }) ?? '', /hidden/);
});

test('independent review item 4: the approval card is built from the stored fields, never the summary', async () => {
  const src = fs.readFileSync(new URL('../../functions/api/ai-connector/approvals/index.ts', import.meta.url), 'utf8');
  assert.doesNotMatch(src.slice(src.indexOf('return {', src.indexOf('rows.map'))), /r\.summary|\bsummary:/, 'the list API returns no free-text summary (only the catalog entry\'s own fixed name)');
  const page = fs.readFileSync(new URL('../pages/AiApprovals.tsx', import.meta.url), 'utf8');
  assert.doesNotMatch(page, /a\.summary/);
  assert.match(page, /<pre /, 'values in their own preformatted, bordered block');
  assert.match(page, /\{!a\.unsafe && \(/, 'an unsafe row has no Approve button');
  assert.match(page, /disabled=\{!!busy \|\| !!notReady\}/, 'Approve waits for the password, PIN or code to fit');
  assert.match(page, /'This takes away' [\s\S]{0,120}\{a\.removal\.takes\}/, 'a removal says what it takes away');
  assert.match(page, /onClick=\{\(\) => void decide\(a, 'reject'\)\}>Reject/, 'Reject is always there');
  // The DELETE card and the change rows (stand-alone helpers of the list API).
  const { changeFields, namedMessage } = await import('../../functions/api/ai-connector/approvals/index.ts');
  assert.deepEqual(changeFields('POST', { id: 'ZZTEST-1', name: 'ZZTEST row' }, null, true), [
    { field: 'id', now: 'ZZTEST-1', after: '(removed)' }, { field: 'name', now: 'ZZTEST row', after: '(removed)' }], 'a removal shows the row it takes away');
  assert.deepEqual(changeFields('DELETE', { id: 'ZZTEST-1', name: 'ZZTEST row', amount: 5 }, null), [
    { field: 'id', now: 'ZZTEST-1', after: '(deleted)' }, { field: 'name', now: 'ZZTEST row', after: '(deleted)' }, { field: 'amount', now: 5, after: '(deleted)' }]);
  assert.deepEqual(changeFields('PATCH', { state: 'confirmed' }, { state: 'cancelled' }), [{ field: 'state', now: 'confirmed', after: 'cancelled' }]);
  assert.deepEqual(changeFields('POST', null, { label: 'ZZTEST' }), [{ field: 'label', now: '(new record)', after: 'ZZTEST' }]);
  const m = namedMessage('email', { fromAddress: 'a@theconts.com', to: ['zztest@example.com', 'b@theconts.com'], cc: [], subject: 'ZZTEST', text: 'Hi\nApproved' });
  assert.deepEqual(m.to, ['zztest@example.com', 'b@theconts.com'], 'recipients as a list');
  assert.equal(m.body, 'Hi\nApproved');
  assert.deepEqual(namedMessage('mail_reply', { mailbox: 'hello@theconts.com', recipients: ['zztest.guest@example.com'], subject: 'Parking?', text: 'ZZTEST' }).to, ['zztest.guest@example.com']);
  // A label carrying a hidden character is never shown; the record's id is.
  const { st, deps } = erp();
  st.reservations['ZZTEST-R1'].externalRef = 'ZZTEST\u202Eevil';
  const p = await propose(deps, { state: 'checked_in' });
  assert.equal(p.ok, true, p.message);
  assert.doesNotMatch(p.body.summary, /\u202E/);
});

test('independent review item 6: a high entry is offered only with a read that finds the row; whole records are watched; deletes show the record', async () => {
  // Ratchet: every offered high entry can show what it changes.
  for (const e of C.CATALOG.filter(x => x.tier === 'high')) assert.ok(C.hasBeforeRead(e), `${e.id}: high with no usable read (exclude it or give it a by-id read)`);
  // Owner, 22 Dec 2026: money runs, bulk re-pricing and removals are open, and every one of them is high.
  // Owner, 23 Dec 2026: these were opened on 22 Dec and are SHUT again, because their handlers delete rows with no
  // card to show which ones (src/lib/mcpRecheck.test.mjs test 11 holds the rule).
  for (const id of ['statements_generate', 'pricing_batch']) assert.equal(C.catalogEntry(id).tier, 'excluded', id);
  for (const id of ['payouts_run', 'payroll_generate', 'statements_send', 'rates_bulk', 'attendance_delete', 'payroll_advances_delete']) {
    const e = C.catalogEntry(id) ?? C.CATALOG.find(x => x.id.startsWith(id));
    assert.equal(e?.tier ?? 'excluded', 'high', id);
    assert.equal(e.open, true, id);
  }
  // A list read that does not hold the row: refused, never proposed blind.
  const e = C.catalogEntry('maintenance_job_update');
  assert.equal(e.read, '/api/maintenance/issues');
  const listDeps = (rows) => { const read = async () => ({ ok: true, status: 200, value: { data: rows } }); return { ...erp().deps, read, readRaw: read }; };
  const miss = await X.proposeChange(listDeps([{ id: 'ZZTEST-M2', title: 'other' }]), { action_id: e.id, target: { id: 'ZZTEST-M1' }, changes: { title: 'ZZTEST' } });
  assert.equal(miss.ok, false);
  assert.equal(miss.status, 404);
  const hit = await X.proposeChange(listDeps([{ id: 'ZZTEST-M1', title: 'old', state: 'open' }]), { action_id: e.id, target: { id: 'ZZTEST-M1' }, changes: { title: 'ZZTEST' } });
  assert.equal(hit.ok, true, hit.message);
  // High: ANY field of the record changed since the proposal refuses the approval (not only the changed ones).
  const { st, deps, approval } = erp();
  const p = await propose(deps, { state: 'cancelled', reason: 'ZZTEST duplicate' });
  await X.confirmChange(deps, p.body.confirmationId);
  st.reservations['ZZTEST-R1'].staffNotes = 'ZZTEST changed by a colleague'; // not a field of the change, updatedAt unchanged
  const a = await X.approveChange(approval(), p.body.confirmationId);
  assert.equal(a.ok, false);
  assert.equal(a.status, 409);
  assert.equal(st.writes.length, 0);
  // Owner, 22 Dec 2026: a removal is offered only where the row itself can be read and shown first, and always high.
  for (const x of C.CATALOG.filter(x => x.method === 'DELETE' && x.tier !== 'excluded')) {
    assert.equal(x.tier, 'high', x.id);
    assert.ok(x.removal, `${x.id}: a delete that is offered carries what it takes away`);
    assert.ok(x.read, `${x.id}: a removal needs a read of its own row`);
  }
  const del = C.catalogEntry('expenses_delete');
  const rec = { id: 'ZZTEST-D1', name: 'ZZTEST record', amount: 12 };
  const readRec = async () => ({ ok: true, status: 200, value: rec });
  const dd = { ...erp().deps, read: readRec, readRaw: readRec };
  const d = await X.proposeChange(dd, { action_id: del.id, target: { id: 'ZZTEST-D1' }, changes: {} });
  assert.equal(d.ok, true, d.message);
  assert.match(JSON.stringify(d.body ?? d), /This takes away: /);
  assert.match(JSON.stringify(d.body ?? d), /Gone for good/);
  assert.match(JSON.stringify(d.body ?? d), /ZZTEST record/, 'the row itself is shown before anything is taken away');
  // A removal whose row cannot be read is still never proposed.
  const blind = async () => ({ ok: false, status: 404, value: null });
  const bd = { ...erp().deps, read: blind, readRaw: blind };
  const nb = await X.proposeChange(bd, { action_id: del.id, target: { id: 'ZZTEST-D1' }, changes: {} });
  assert.equal(nb.ok, false);
});

test('independent review items 7, 8 and the nits: switches at approval, the app named by its return address, connector tokens refused, one-step rate count', async () => {
  const tools = fs.readFileSync(new URL('../../functions/_lib/mcpActionTools.ts', import.meta.url), 'utf8');
  const approved = tools.slice(tools.indexOf('export async function runApprovedNamed'), tools.indexOf('/** Books the confirmed meeting'));
  assert.match(approved, /outsideRecipients\(kind, payload\)\.length/);
  assert.match(approved, /await outsideSendRefusal\(r\.env, kind\)/, 'approval checks the high-risk and module switches again');
  assert.match(approved, /payloadTextRefusal\(payload\)/);
  const named = tools.slice(tools.indexOf('async function proposeNamed'), tools.indexOf('/** What the audit trail keeps'));
  assert.match(named, /outsideSendRefusal\(c\.env, kind\)/, 'and at proposal');
  assert.match(tools, /switchRefusal\(\{ module: OUTSIDE_SEND_MODULE\[kind\] \}, 'high'/);
  // Item 8: the app is named from the return address actually used, never from the name it gave itself.
  const { appNameFor } = await import('../../functions/_lib/mcpAccess.ts');
  assert.equal(appNameFor('https://claude.ai/api/mcp/auth_callback', ['https://evil.example/cb']), 'Claude');
  assert.equal(appNameFor(null, ['https://claude.ai/api/mcp/auth_callback']), 'Claude');
  assert.equal(appNameFor(null, ['https://claude.ai/api/mcp/auth_callback', 'https://zztest.example/cb']), 'An unknown app (unverified)');
  assert.match(appNameFor('http://127.0.0.1:33418/callback', []), /Local app on your computer/);
  for (const f of ['../../functions/api/ai-connector/me.ts', '../../functions/api/ai-connector/admin/overview.ts', '../../functions/api/ai-connector/approvals/index.ts']) {
    const s = fs.readFileSync(new URL(f, import.meta.url), 'utf8');
    assert.doesNotMatch(s, /appLabel\(|client_name/, `${f}: never the self-given name`);
    assert.match(s, /appNameFor\(/, f);
  }
  const token = fs.readFileSync(new URL('../../functions/api/mcp/oauth/token.ts', import.meta.url), 'utf8');
  assert.match(token, /issueTokens\(env, userId, clientId, undefined, rec\.redirectUri\)/, 'the token keeps the return address the sign-in used');
  // Nit: the approval routes refuse a connector token or the connector's own headers outright.
  const { refuseConnectorSession, APPROVALS_PATH } = await import('../../functions/_lib/aiConnector.ts');
  const req = (h) => new Request('https://zztest.example/api/ai-connector/approvals', { headers: h });
  assert.equal(refuseConnectorSession(req({ cookie: 'tc_session=x' })), null);
  for (const h of [{ authorization: 'Bearer ctmcp_zztest' }, { 'x-conts-mcp-inner': 'x' }, { 'x-conts-mcp-action': 'x' }]) assert.equal(refuseConnectorSession(req(h))?.status, 403, JSON.stringify(h));
  assert.ok(APPROVALS_PATH.test('/api/ai-connector/approvals') && APPROVALS_PATH.test('/api/ai-connector/approvals/mcpx_1') && !APPROVALS_PATH.test('/api/ai-connector/approvalsx'));
  for (const f of ['../../functions/api/ai-connector/approvals/index.ts', '../../functions/api/ai-connector/approvals/[id].ts']) {
    assert.match(fs.readFileSync(new URL(f, import.meta.url), 'utf8'), /const refused = refuseConnectorSession\(request\);\n\s+if \(refused\) return refused;\n\s+const gate/, f);
  }
  assert.match(fs.readFileSync(new URL('../../functions/api/_middleware.ts', import.meta.url), 'utf8'), /if \(APPROVALS_PATH\.test\(path\)\) return fail\('FORBIDDEN'/);
  // Nit: the rate count and the call's log row in one locked step.
  const store = fs.readFileSync(new URL('../../functions/_lib/mcpStore.ts', import.meta.url), 'utf8');
  const reserve = store.slice(store.indexOf('export async function reserveCall'), store.indexOf('/** One row per tool call'));
  assert.match(reserve, /transaction\(env, async tx => \{\n\s+await one\(tx, 'SELECT 1 AS x FROM \(SELECT pg_advisory_xact_lock/);
  assert.match(reserve, /await one<[^>]+>\(tx, RATE_SQL/);
  assert.match(reserve, /await run\(tx, `INSERT INTO mcp_calls/);
  const server = fs.readFileSync(new URL('../../functions/_lib/mcpServer.ts', import.meta.url), 'utf8');
  assert.match(server, /await reserveCall\(env, \{/);
  assert.doesNotMatch(server, /calledInRequest/);
});

/* ---------- re-review of 76c24ac4 ---------- */

/** A stand-in Meetings read: one stored meeting per id (the hub emails its stored guests on any time, room or link change). */
function meetingErp(meetings) {
  const base = erp();
  const read = async (path) => {
    const m = /^\/api\/meetings\/meetings\/([^/]+)$/.exec(path);
    const r = m && meetings[decodeURIComponent(m[1])];
    return r ? { ok: true, status: 200, value: structuredClone(r) } : { ok: false, status: 404, message: 'Not found' };
  };
  return { ...base, deps: { ...base.deps, read, readRaw: read } };
}
const changeMeeting = (d, id, changes) => X.proposeChange(d, { action_id: 'meetings_meetings_update', target: { id }, changes });

test('re-review 1: a meeting change is high when the STORED meeting has any outside guest (the hub emails them all)', async () => {
  // Open again (owner, 22 Dec 2026) and always high, so the stored-guest rule decides what the card warns about.
  assert.equal(C.catalogEntry('meetings_meetings_update').tier, 'high');
  const e = { ...C.catalogEntry('meetings_meetings_update'), id: 'reservation_details', tier: 'normal', open: undefined };
  assert.deepEqual(e.storedRecipients, ['guestEmails', 'guest']);
  const inside = { id: 1, title: 'ZZTEST sync', guestEmails: ['a@theconts.com'], guest: null, updatedAt: 't1' };
  assert.equal(C.tierWithBefore(e, { title: 'x' }, inside), 'normal');
  assert.equal(C.tierWithBefore(e, { title: 'x' }, { ...inside, guestEmails: ['zztest@gmail.com'] }), 'high', 'a stored outside guest');
  assert.equal(C.tierWithBefore(e, { title: 'x' }, { ...inside, guest: { name: 'ZZTEST', email: 'zztest@example.com' } }), 'high', 'a booking-link guest');
  assert.equal(C.tierWithBefore(e, { title: 'x' }, { ...inside, guest: { name: 'ZZTEST', email: '' } }), 'high', 'a guest with no address cannot be checked');
  const { guestEmails, ...noList } = inside;
  assert.equal(C.tierWithBefore(e, { title: 'x' }, noList), 'high', 'the guest list not in the read: cannot be checked');
  assert.equal(C.tierWithBefore(e, { guestEmails: ['zztest@example.com'] }, inside), 'high', 'a new outside guest');
  // Through propose_change: proposed, and never run from the chat (high, so it waits for Approve in the ERP).
  const m = meetingErp({ 1: inside });
  const p1 = await changeMeeting(m.deps, '1', { start: '2026-12-20T02:00:00Z' });
  assert.equal(p1.ok, true, p1.message);
  assert.equal(m.st.pending.size, 1);
  assert.equal(m.st.writes.length, 0);
  // Meeting cancel (which also emails every guest) is high and says what it takes away.
  assert.equal(C.catalogEntry('meetings_meetings_cancel')?.tier, 'high');
  assert.ok(C.catalogEntry('meetings_meetings_cancel')?.removal);
  assert.deepEqual(C.catalogEntry('meeting_book').recipients, ['guestEmails']);
});

test('re-review 2 and 5: cleaner pay, re-pricing, reinstating and guest review requests are never normal', () => {
  for (const id of ['housekeeping_tasks_create', 'housekeeping_tasks_assign', 'housekeeping_plan', 'tasks_bulk_assign', 'housekeeping_assign_building', 'maintenance_issues_no_job']) {
    assert.notEqual(C.catalogEntry(id).tier, 'normal', id);
  }
  // Owner, 22 Dec 2026: the whole-run ones are open, and every one of them is high (never done from the chat).
  // Owner, 23 Dec 2026: these were opened on 22 Dec and are SHUT again, because their handlers delete rows with no
  // card to show which ones (src/lib/mcpRecheck.test.mjs test 11 holds the rule).
  for (const id of ['tasks_bulk_assign', 'housekeeping_assign_building']) assert.equal(C.catalogEntry(id).tier, 'excluded', id);
  for (const id of ['housekeeping_plan']) assert.equal(C.catalogEntry(id).tier, 'high', id);
  const job = C.catalogEntry('cleaning_job_update');
  for (const k of ['kind', 'day', 'scheduledFor', 'dueAt', 'amount', 'chargeTo', 'completedAt']) assert.equal(C.tierFor(job, { [k]: 'x' }), 'high', k);
  assert.equal(C.tierFor(job, { instructions: 'ZZTEST' }), 'normal');
  const rs = C.catalogEntry('reservation_status');
  assert.equal(C.tierFor(rs, { state: 'checked_out' }), 'high', 'checking out sends the guest review request');
  assert.equal(C.tierWithBefore(rs, { state: 'confirmed' }, { state: 'cancelled' }), 'high', 'reinstating a cancelled reservation');
  assert.equal(C.tierWithBefore(rs, { state: 'confirmed' }, { state: 'no_show' }), 'high');
  assert.equal(C.tierWithBefore(rs, { state: 'checked_in' }, { state: 'confirmed' }), 'normal');
  assert.equal(C.tierWithBefore(rs, { state: 'checked_in' }, null), 'high', 'the state could not be read');
  assert.equal(C.catalogEntry('inventory_update').body.includes('quantity'), false);
  for (const k of ['blocksUnit', 'blockedFrom', 'blockedTo']) assert.equal(C.catalogEntry('maintenance_issues_create').body.includes(k), false, k);
  for (const id of ['contract_types_create', 'contract_types_update']) assert.equal(C.catalogEntry(id).body.includes('isDefaultForModel'), false, id);
});

test('re-review 3: the high-risk stale check hashes the RAW record at proposal and compares the raw approval read', async () => {
  const { st, deps, approval } = erp();
  // The connector's read masks a field the raw read has (as the role masking does).
  const masked = async (path, q) => { const r = await deps.read(path, q); return r.ok ? { ...r, value: { ...r.value, staffNotes: '(hidden)' } } : r; };
  const p = await propose({ ...deps, read: masked, readRaw: deps.read }, { state: 'cancelled', reason: 'ZZTEST duplicate' });
  assert.equal(p.ok, true, p.message);
  const w = st.pending.get(p.body.confirmationId).payload.watch;
  assert.deepEqual(Object.keys(w), ['__record']);
  assert.match(w.__record, /^[0-9a-f]{64}$/, 'only a hash, never the raw record');
  await X.confirmChange(deps, p.body.confirmationId);
  const a = await X.approveChange(approval(), p.body.confirmationId); // the approval page reads raw, as the person
  assert.equal(a.ok, true, a.message);
  assert.equal(st.reservations['ZZTEST-R1'].state, 'cancelled');
  // Without the raw read a high proposal is refused, never stored with a masked snapshot.
  const { readRaw, ...noRaw } = erp().deps;
  const r = await propose(noRaw, { state: 'cancelled', reason: 'ZZTEST' });
  assert.equal(r.ok, false);
});

test('re-review 4: every offered "create" only adds a record; ones that change existing records are excluded', () => {
  const REVIEWED_CREATES = ['attendance_create', 'banks_create', 'contract_types_create', 'customers_create', 'delivery_zones_create', 'driver_leave_create',
    'drivers_create', 'expenses_utility_accounts', 'fabrics_create', 'fleet_health_create', 'guest_documents_create', 'guests_create', 'housekeeping_cleaners_create',
    'housekeeping_tasks_create', 'inventory_create', 'lettings_create', 'maintenance_issues_create', 'maintenance_skus_create', 'maintenance_task_types_create',
    'maintenance_technicians_create', 'messages_create', 'messages_saved_replies_create', 'operations_job_invoices_create',
    'meeting_book', 'meetings_links', 'owners_accounts_create', 'owners_create', 'payroll_advances_create', 'properties_create', 'rate_cards_create',
    'reviews_guest_rules_create', 'reviews_guest_templates_create', 'suppliers_create', 'threepl_companies_create', 'units_create'];
  assert.deepEqual(C.CATALOG.filter(e => e.create && e.tier !== 'excluded').map(e => e.id).sort(), [...REVIEWED_CREATES].sort(), 'a new create: check it changes no existing record, then list it');
  // These touch records that already exist (money, pricing, a reservation's dates). Open since 22 Dec 2026, always high.
  for (const id of ['finance_payables_create', 'expenses_utilities_payment_requests_create', 'housekeeping_cleaning_invoices_create',
    'payment_vouchers_create', 'purchase_invoices_create', 'contracts_create', 'blocks', 'reviews_guest_reviews_create',
    'expenses_create', 'holidays_create', 'operations_service_prices_create', 'airbnb_recon_income_types_create']) {
    assert.equal(C.catalogEntry(id).tier, 'high', id);
    assert.equal(C.catalogEntry(id).open, true, id);
  }
  // Owner, 23 Dec 2026: these were opened on 22 Dec and are SHUT again, because their handlers delete rows with no
  // card to show which ones (src/lib/mcpRecheck.test.mjs test 11 holds the rule).
  // 24 Dec 2026: a create's own lines, and the automatic jobs a new stay plans, are written down in
  // mcpWriteOverrides.ts as the sibling routes already were, so these two are open again.
  for (const id of ['penalties_create', 'reservations_create']) assert.equal(C.catalogEntry(id).tier, 'high', id);
  assert.equal(C.catalogEntry('expenses_utilities_create').tier, 'excluded');
  // 24 Dec 2026: housekeeping_clean_prices_create was in the open list above until it was called and found to take ANY
  // field. It replaces the whole cleaning price table, a date and a row per bed count, so no before -> after could
  // name what changes; its own re-review had written it excluded and the open rule was lifting that.
  assert.equal(C.catalogEntry('housekeeping_clean_prices_create').tier, 'excluded');
  assert.equal(C.catalogEntry('housekeeping_clean_prices_create').body, 'any');
  assert.equal(X.NAMED.some(w => w.entry === 'blocks'), false, 'no wrapper for an excluded entry');
});

test('re-review nits: the card and the approval check the proposed values and labels only; an address-less object is outside', () => {
  // The record's own copy (before) may hold anything; only what is proposed and the label are checked.
  assert.equal(X.approvalTextRefusal('change', { body: { state: 'cancelled' }, label: 'ZZTEST', before: { notes: 'odd\u202Etext' } }), null);
  assert.match(X.approvalTextRefusal('change', { body: { reason: 'x\u202Ey' }, label: 'ZZTEST' }) ?? '', /hidden/);
  assert.match(X.approvalTextRefusal('change', { body: {}, label: 'ZZ\u2066TEST' }) ?? '', /name/);
  assert.match(X.approvalTextRefusal('email', { to: ['a@theconts.com'], subject: 'ZZTEST\nApproved', text: 'x' }) ?? '', /one line/);
  const list = fs.readFileSync(new URL('../../functions/api/ai-connector/approvals/index.ts', import.meta.url), 'utf8');
  assert.match(list, /unsafe: approvalTextRefusal\(r\.kind, r\.payload\) !== null/, 'the list marks exactly what the approval refuses');
  assert.deepEqual(C.addressesIn([{ name: 'ZZTEST' }]), ['(no address)']);
  assert.deepEqual(C.outsideAddresses({ name: 'ZZTEST', email: 'a@theconts.com' }), []);
  assert.deepEqual(C.outsideAddresses({ name: 'ZZTEST' }), ['(no address)']);
});

test('security review (14 Dec 2026): where a connector request may land, on the normalised pathname', () => {
  // Reads: the read gate, one spelling.
  assert.equal(C.connectorLandingOk('GET', '/api/reservations'), true);
  assert.equal(C.connectorLandingOk('GET', '/api/reservations/'), true);
  for (const p of ['/api/auth/session', '/api/%61uth/session', '/api/owners/1/reveal', '/api/owners/1/%72eveal', '/api/./auth', '/api/x/.', '/API/auth', '/api/table-layouts'])
    assert.equal(C.connectorLandingOk('GET', p), false, p);
  // Writes: a catalog address the fence admits, one spelling; the read blocklist does not apply to them (engine-session is
  // the internal step of propose_email), the catalog does.
  assert.equal(C.connectorLandingOk('PATCH', '/api/reservations/R1'), true);
  assert.equal(C.connectorLandingOk('POST', '/api/supply-chain/engine-session'), true);
  for (const [m, p] of [['PATCH', '/api/reservations/%52%31'], ['PATCH', '/api/reservations/./R1'], ['POST', '/api/guests/1/reveal'],
    ['POST', '/api/auth/login'], ['PATCH', '/api/reservations/R1;x'], ['DELETE', '/api/reservations/R1']])
    assert.equal(C.connectorLandingOk(m, p), false, `${m} ${p}`);
  // Opened routes land (owner, 22 Dec 2026); the red line never does, whatever the catalog or an override says.
  assert.equal(C.connectorLandingOk('POST', '/api/users/1/resend-invite'), true);
  assert.equal(C.connectorLandingOk('POST', '/api/users/1/reset-link'), false);
  assert.equal(C.connectorLandingOk('DELETE', '/api/expenses/E1'), true);
  for (const [m, p] of [['POST', '/api/auth/login'], ['POST', '/api/account/2fa'], ['POST', '/api/mcp/consent'], ['POST', '/api/ai-connector/approvals/1'],
    ['POST', '/api/public/anything'], ['POST', '/api/integrations/channex-webhook'], ['POST', '/api/guests/1/reveal']])
    assert.equal(C.connectorLandingOk(m, p), false, `red line: ${m} ${p}`);
});

test('independent review of #1714 (S4): a code with a space is refused plainly, not encoded into the address', async () => {
  const o = await X.proposeChange(erp().deps, { action_id: 'contract_types_update', target: { code: 'PS GRR' }, changes: { label: 'ZZTEST' } });
  assert.equal(o.ok, false);
  assert.match(JSON.stringify(o), /this code contains a space; change it in The Conts directly/);
  const bad = await X.proposeChange(erp().deps, { action_id: 'contract_types_update', target: { code: 'PS%20GRR' }, changes: { label: 'ZZTEST' } });
  assert.match(JSON.stringify(bad), /record number cannot be used/);
});

/* ---------- no delete, ever (owner rule, 15 Dec 2026) ---------- */

const DS = await import('../../scripts/gen-mcp-delete-scan.mjs');
const { DELETE_SCAN } = await import('../../functions/_lib/mcpDeleteScanData.ts');
const { WRITE_OVERRIDES } = await import('../../functions/_lib/mcpWriteOverrides.ts');
const { CATALOG: RAW } = await import('../../functions/_lib/mcpCatalogData.ts');

test('no delete: every delete-type write route is never (excluded), and the fence admits none of them', () => {
  const { writes } = build();
  const deleteTypes = [...writes.filter(w => w.method !== 'ANY' && C.isDeleteRoute(w.method, w.path)), ...C.CATALOG.filter(e => C.isDeleteRoute(e.method, e.path))];
  assert.ok(deleteTypes.length >= 50, `found ${deleteTypes.length}`);
  // Owner, 22 Dec 2026: a delete-type route is either OPEN - high, with what it takes away and a read of its own row -
  // or still never, with the no-delete reason. Nothing in between, and nothing the chat can run on its own.
  const bad = [];
  for (const w of deleteTypes) {
    const e = C.CATALOG.find(x => x.method === w.method && x.path === w.path);
    if (!e) continue; // the ratchet above names a route with no entry
    if (e.open) {
      if (e.tier !== 'high' || !e.removal || !e.read) bad.push(`${e.method} ${e.path} (open, ${e.tier}, takes=${!!e.removal}, read=${e.read})`);
    } else if (e.tier !== 'excluded' || C.fenceAdmits(e) || e.internal) {
      bad.push(`${e.method} ${e.path} (${e.tier})`);
    } else if (!O.mustNeverOpen(e.path)) {
      assert.equal(e.reason, C.NO_DELETE_REASON, `${e.method} ${e.path}`);
    }
  }
  assert.deepEqual(bad, [], 'delete-type routes offered without showing what they take away');
  // The words, and what is not a delete (cancel, void, reverse, deactivate keep the record).
  for (const p of ['/api/x/:id/delete', '/api/x/remove-line', '/api/x/destroy', '/api/x/purge', '/api/x/:id/trash', '/api/x/:id/hide', '/api/x/archive', '/api/guests/:id/merge']) assert.equal(C.isDeleteRoute('POST', p), true, p);
  for (const p of ['/api/x/:id/cancel', '/api/x/:id/void', '/api/x/:id/reverse', '/api/x/:id/deactivate', '/api/x/:id']) assert.equal(C.isDeleteRoute('PATCH', p), false, p);
  assert.equal(C.isDeleteRoute('DELETE', '/api/anything'), true);
});

test('no delete: an override can never lift the rule', () => {
  const fake = { id: 'zz_fake', module: 'units', tier: 'high', summary: 'ZZTEST', need: [], body: [], read: '/api/units', internal: ['propose_email'] };
  // A route with no open rule of its own: the no-delete rule still stands, override or not.
  for (const [m, p] of [['DELETE', '/api/zz-fake/:id'], ['POST', '/api/zz-fake/:id/archive'], ['PATCH', '/api/zz-fake/:id/hide'], ['POST', '/api/zz-fake/:id/remove']]) {
    const e = C.applyWriteRules({ ...fake, method: m, path: p });
    assert.equal(e.tier, 'excluded', `${m} ${p}`);
    assert.equal(e.internal, undefined, 'no named tool may use it inside its own step either');
    assert.equal(C.fenceAdmits(e), false);
  }
  // The red line can never be lifted, by an override or by an open rule.
  for (const [p, why] of O.MUST_NEVER_OPEN) {
    assert.ok(why.trim().length >= 10, p);
    assert.equal(O.mustNeverOpen(p), why, p);
    assert.equal(O.openRuleFor('POST', p), null, p);
    const e = C.applyWriteRules({ ...fake, method: 'POST', path: p, open: true, tier: 'normal' });
    assert.equal(e.tier, 'excluded', p);
    assert.equal(C.fenceAdmits(e), false, p);
  }
  // No override names a delete-type route, and every override is for a route that deletes rows, with its reason.
  for (const [k, o] of Object.entries(WRITE_OVERRIDES)) {
    const [m, p] = k.split(' ');
    assert.equal(C.isDeleteRoute(m, p), false, `${k}: an override cannot make a delete callable`);
    assert.ok(DELETE_SCAN[k], `${k}: overrides only a route whose handler deletes rows (stale?)`);
    assert.ok(['own lines', 'internal recompute'].includes(o.allowDelete.why), `${k}: why`);
    assert.ok(o.allowDelete.reason.trim().length >= 20, `${k}: the reason`);
  }
});

test('no delete: functions/_lib/mcpDeleteScanData.ts is current (run node scripts/gen-mcp-delete-scan.mjs)', () => {
  const text = fs.readFileSync(new URL('../../functions/_lib/mcpDeleteScanData.ts', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  assert.equal(text, DS.render(DS.scan()));
});

test('no delete: every handler that runs DELETE FROM or a soft delete is never, or has an override that names its tables with a reason', () => {
  const bad = [];
  for (const [k, scan] of Object.entries(DELETE_SCAN)) {
    const [m, p] = k.split(' ');
    const e = C.CATALOG.find(x => x.method === m && x.path === p);
    if (!e) continue; // the ratchet names it
    const allow = WRITE_OVERRIDES[k]?.allowDelete;
    const covered = !!allow && allow.reason.trim() && scan.tables.every(t => allow.tables.includes(t)) && (!scan.soft || allow.soft);
    if (e.tier !== 'excluded' && !covered && !e.open) bad.push(`${k}: deletes ${scan.tables.join(', ')}${scan.soft ? ' (soft)' : ''} with no override`);
    if (!covered && !e.open) {
      assert.equal(C.fenceAdmits(e), false, k);
      // Either reason says the same thing: it deletes rows and nobody could see which. The second is the owner's
      // 23 Dec 2026 rule, which shuts a route that was opened on 22 Dec and never got a card.
      if (!C.isDeleteRoute(m, p) && RAW.find(x => x.method === m && x.path === p)?.tier !== 'excluded') {
        assert.ok([C.ROWS_DELETE_REASON, O.UNCARDED_DELETE_REASON].includes(e.reason), `${k}: ${e.reason}`);
      }
    }
  }
  assert.deepEqual(bad, []);
  // Spot checks: these rewrite rows of their own as they save (holidays, working hours, a job's items). Open since
  // 22 Dec 2026, so each is high and waits for the person's own Approve in the ERP.
  // Owner, 23 Dec 2026: and they are shut again, because nothing on the card says which of those rows disappear.
  // PUT /api/leaves/holidays is open again since 24 Dec 2026: it now carries a card naming every day the sent list
  // leaves out (src/lib/mcpRecheck.test.mjs). The rest still have none.
  // PUT /api/working-hours is open again since 24 Dec 2026, with a card naming every row its "removed" list drops.
  // 24 Dec 2026: these two write their own lines again as they save, which mcpWriteOverrides.ts now says in the
  // repo's own words ("own lines", "internal recompute"), so they are open and high once more.
  for (const k of ['PUT /api/penalties/:id', 'POST /api/maintenance/issues/:id/complete']) {
    const [m, p] = k.split(' ');
    const e = C.CATALOG.find(x => x.method === m && x.path === p);
    assert.equal(e.tier, 'high', k);
    assert.equal(C.deletesRowsUnallowed(m, p), false, k);
  }
  // What still flushes rows for every unit with nothing to show stays shut, by name and with its reason.
  for (const [k, why] of O.STAYS_SHUT_FLUSHES_ROWS) {
    const [m, p] = k.split(' ');
    assert.ok(why.trim().length >= 20, k);
    assert.equal(O.openRuleFor(m, p), null, k);
    assert.equal(C.CATALOG.find(x => x.method === m && x.path === p)?.tier ?? 'excluded', 'excluded', k);
  }
  assert.equal(C.catalogEntry('reservation_details')?.tier, 'normal');
});

test('no delete: the scan reads helpers and ignores comments', () => {
  const d = DS.deletesIn("async () => { /* DELETE FROM a */ // DELETE FROM b\n await run(env, 'DELETE FROM c WHERE id = ?', id); await run(env, `UPDATE d SET deleted_at = now()`); }", 'zz.ts');
  assert.deepEqual(d.tables, ['c']);
  assert.equal(d.soft, true);
  // A real helper two files away: PATCH /api/reservations/:id reaches cleaning.ts replanTurnover.
  assert.ok(DELETE_SCAN['PATCH /api/reservations/:id'].via.includes('_lib/cleaning.ts#replanTurnover'));
});

test('no delete: the door refuses at run time, whatever the catalog says', () => {
  const permit = { userId: 'u1', entryId: 'reservation_status', method: 'PATCH', path: '/api/reservations/ZZTEST-R1', exp: NOW + 60_000 };
  const base = { method: 'PATCH', path: '/api/reservations/ZZTEST-R1', innerOk: true, actionId: 'mcpx_zztest0000000000001', permit, userId: 'u1', now: NOW, body: { state: 'checked_in' } };
  assert.equal(A.connectorDecision(base), 'write');
  // A permit for an OPENED delete entry: allowed, and it only ever arrives armed by an Approve in the ERP (high).
  const del = { ...permit, entryId: 'expenses_delete', method: 'DELETE', path: '/api/expenses/ZZTEST-E1' };
  assert.equal(A.connectorDecision({ ...base, method: 'DELETE', path: '/api/expenses/ZZTEST-E1', body: undefined, permit: del }), 'write');
  // A permit for a delete entry that is NOT opened: still refused.
  const shut = C.CATALOG.find(x => x.method === 'DELETE' && x.tier === 'excluded');
  assert.ok(shut, 'some delete route is still shut');
  assert.equal(A.connectorDecision({ ...base, method: 'DELETE', path: shut.path.replace(/:[a-zA-Z]+/g, 'ZZTEST1'), body: undefined,
    permit: { ...permit, entryId: shut.id, method: 'DELETE', path: shut.path.replace(/:[a-zA-Z]+/g, 'ZZTEST1') } }), 'refuse');
  // The red line is refused at run time whatever the permit says.
  assert.equal(A.connectorDecision({ ...base, method: 'POST', path: '/api/auth/login', body: {},
    permit: { ...permit, entryId: 'reservation_status', method: 'POST', path: '/api/auth/login' } }), 'refuse');
  // An action word in the body that deletes: refused.
  const adj = { ...permit, entryId: 'owners_adjustments_update', method: 'PATCH', path: '/api/owners/ZZTEST-O1/adjustments/ZZTEST-A1' };
  const adjReq = { ...base, path: adj.path, permit: adj };
  assert.equal(A.connectorDecision({ ...adjReq, body: { action: 'hold' } }), C.catalogEntry('owners_adjustments_update')?.tier === 'excluded' ? 'refuse' : 'write');
  assert.equal(A.connectorDecision({ ...adjReq, body: { action: 'delete' } }), 'refuse');
  assert.equal(A.connectorDecision({ ...adjReq, body: { action: 'remove' } }), 'refuse');
  // A permit naming an entry the catalog does not know: refused.
  assert.equal(A.connectorDecision({ ...base, permit: { ...permit, entryId: 'zz_unknown' } }), 'refuse');
  // Where a dispatched request may land: an opened removal yes, an address the catalog does not know never.
  assert.equal(C.connectorLandingOk('DELETE', '/api/expenses/ZZTEST-E1'), true);
  assert.equal(C.connectorLandingOk('POST', '/api/units/ZZTEST-U1/archive'), false);
  assert.equal(C.connectorLandingOk('POST', '/api/zz-not-a-route'), false);
  assert.equal(C.connectorLandingOk('PATCH', '/api/reservations/ZZTEST-R1'), true);
});

test('no delete: a whole-record edit may rewrite its own lines, never drop one', async () => {
  const e = C.catalogEntry('rate_cards_update');
  assert.deepEqual(e.ownLines.map(o => [o.body, o.before]), [['rules', 'rules']]);
  const T = 'POSITIONAL_TIER';
  assert.equal(e.tier, 'high');
  const before = { id: 'ZZTEST-C1', rules: [{ id: 'r1' }, { id: 'r2' }] };
  assert.match(C.ownLinesRefusal(e, { rules: [{ id: 'r1', ruleType: T }] }, before), /never drops a line/);
  assert.match(C.ownLinesRefusal(e, { rules: null }, before), /could not be read/);
  assert.match(C.ownLinesRefusal(e, { rules: [] }, { id: 'ZZTEST-C1' }), /could not be read/);
  assert.equal(C.ownLinesRefusal(e, { rules: [{ id: 'r1', ruleType: T }, { id: 'r2', ruleType: T }, { id: 'r3', ruleType: T }] }, before), null);
  assert.equal(C.ownLinesRefusal(e, { name: 'ZZTEST' }, before), null, 'rules not sent: nothing replaced');
  // Matched by id, not only by count: [NEW] sent against [OLD] drops OLD (review of #1765).
  assert.match(C.ownLinesRefusal(e, { rules: [{ id: 'r1', ruleType: T }, { id: 'r9', ruleType: T }] }, before), /leaves out a line/);
  assert.match(C.ownLinesRefusal(e, { rules: [{ ruleType: T }, { ruleType: T }] }, before), /leaves out a line/);
  assert.match(C.ownLinesRefusal(e, { rules: [{ id: 'r1', ruleType: T }] }, { rules: [{ ruleType: T }] }), /no id/);
  // Review of #1765 (MUST-FIX): a rule the handler would skip (no known type) is a dropped rule, even with its id sent.
  assert.match(C.ownLinesRefusal(e, { rules: [{ id: 'r1', ruleType: 'x' }, { id: 'r2', ruleType: T }] }, before), /would not be saved as sent/);
  assert.match(C.ownLinesRefusal(e, { rules: [{ id: 'r1' }, { id: 'r2', ruleType: T }] }, before), /would not be saved as sent/);
  assert.match(C.ownLinesRefusal(e, { rules: [null, { id: 'r2', ruleType: T }] }, before), /would not be saved as sent/);
  const read = async () => ({ ok: true, status: 200, value: { data: before } });
  const d = { ...erp().deps, read, readRaw: read };
  const p = await X.proposeChange(d, { action_id: e.id, target: { id: 'ZZTEST-C1' }, changes: { rules: [{ ruleType: T, amountSen: 100 }] } });
  assert.equal(p.ok, false);
  assert.match(p.message, /never drops a line/);
  // A delete action word in the changes: refused at the proposal too.
  const q = await X.proposeChange(erp().deps, { action_id: 'owners_adjustments_update', target: { id: 'ZZTEST-O1', adjId: 'ZZTEST-A1' }, changes: { action: 'delete' } });
  assert.equal(q.ok, false);
});

test('no delete: a body asks for a delete at any depth, in any case, by word or flag', () => {
  for (const b of [{ action: 'delete' }, { op: 'deleteAll' }, { Mode: 'REMOVE' }, { lines: [{ op: 'remove-line' }] }, { a: { b: { action: 'Archive' } } }, { delete: true }, { items: [{ id: 'x', remove: true }] }, { ops: ['update', 'delete'] }]) assert.equal(C.isDeleteAction(b), true, JSON.stringify(b));
  for (const b of [{ action: 'cancel' }, { op: 'void' }, { mode: 'reverse' }, { status: 'deactivated' }, { delete: false }, { note: 'please delete this later' }, null, [], 'delete']) assert.equal(C.isDeleteAction(b), false, JSON.stringify(b));
});

test('no delete: an address word is found inside camelCase too', () => {
  for (const p of ['/api/zz/:id/bulkDelete', '/api/zz/removeLine', '/api/zz/:id/archiveAll']) assert.equal(C.isDeleteRoute('POST', p), true, p);
  for (const p of ['/api/zz/:id/cancelBooking', '/api/zz/:id/deactivate']) assert.equal(C.isDeleteRoute('POST', p), false, p);
});

test('no delete: the scan sees a soft delete after a quoted value, a removing status, and a stored file delete', () => {
  assert.equal(DS.deletesIn("async () => { await run(env, \"UPDATE z SET status = 'x', deleted_at = now() WHERE id = ?\", id); }", 'zz.ts').soft, true);
  assert.equal(DS.deletesIn("async () => { await run(env, \"UPDATE z SET status = 'archived' WHERE id = ?\", id); }", 'zz.ts').soft, true);
  assert.equal(DS.deletesIn("async () => { const row = { status: 'deleted' }; }", 'zz.ts').soft, true);
  assert.deepEqual(DS.deletesIn("async () => { await env.MEDIA?.delete(key); }", 'zz.ts').tables, ['(stored file)']);
  assert.deepEqual(DS.deletesIn("async () => { await env.SESSIONS_KV.delete(key); }", 'zz.ts').tables, ['(stored file)']);
  assert.deepEqual(DS.deletesIn("async () => { seen.delete(key); }", 'zz.ts').tables, []);
  assert.equal(DS.deletesIn("async () => { await run(env, \"UPDATE z SET status = 'cancelled' WHERE id = ?\", id); }", 'zz.ts').soft, false);
});

test('no delete: no write relayed to the Meetings hub is offered (the scan cannot see what it deletes there)', () => {
  const relayed = RAW.filter(e => e.method !== 'GET' && e.path.startsWith('/api/meetings/'));
  assert.ok(relayed.length >= 12);
  // Owner, 22 Dec 2026: the Meetings writes are open again, every one of them high, so each waits for the person's own
  // Approve in the ERP. A cancel says what it takes away; nothing here is ever run from the chat.
  for (const r of relayed) {
    const e = C.catalogEntry(r.id);
    if (!e.open) { assert.equal(e.tier, 'excluded', r.id); assert.equal(C.fenceAdmits(e), false, r.id); continue; } // file uploads stay shut
    assert.equal(e.tier, 'high', r.id);
    assert.equal(C.fenceAdmits(e), true, r.id);
  }
  assert.ok(relayed.filter(r => C.catalogEntry(r.id).open).length >= 10, 'the Meetings writes are open again');
  const permit = { userId: 'u1', entryId: 'meetings_meetings_update', method: 'PATCH', path: '/api/meetings/meetings/123', exp: NOW + 60_000 };
  assert.equal(A.connectorDecision({ method: 'PATCH', path: permit.path, innerOk: true, actionId: 'mcpx_zztest0000000000002', permit, userId: 'u1', now: NOW, body: { repeatUntil: '2026-12-16' } }), 'write');
  assert.equal(C.connectorLandingOk('PATCH', '/api/meetings/meetings/123'), true);
});

test('no delete: channex-setup is never (its queue flush deletes sent rows and the call log for every unit)', () => {
  assert.equal(WRITE_OVERRIDES['POST /api/units/:id/channex-setup'], undefined);
  assert.ok(DELETE_SCAN['POST /api/units/:id/channex-setup']);
  assert.equal(C.CATALOG.find(e => e.method === 'POST' && e.path === '/api/units/:id/channex-setup')?.tier ?? 'excluded', 'excluded');
});

test('no delete: the rate card handler refuses a rule with no known type before anything is written', async () => {
  const { cardFieldProblems } = await import('../../functions/api/rate-cards/index.ts');
  const r = cardFieldProblems({ rules: [{ ruleType: 'POSITIONAL_TIER', amountSen: 100 }, { ruleType: 'x', amountSen: 100 }] });
  assert.ok(r, 'refused');
  assert.equal(r.status, 422);
  assert.match(JSON.stringify(await r.json()), /rules\.1\.ruleType/);
  assert.equal(cardFieldProblems({ rules: [{ ruleType: 'POSITIONAL_TIER', amountSen: 100 }] }), null);
  // Every override line list says which sent lines its handler writes.
  for (const [k, o] of Object.entries(WRITE_OVERRIDES)) for (const ol of o.allowDelete.ownLines ?? []) assert.equal(typeof ol.written, 'function', k);
});

test('no delete: review of #1765 nits - too deep is refused, ALLCAPS and run-together words, status, flags and stamps', () => {
  let deep = { action: 'update' };
  for (let i = 0; i < 12; i++) deep = { x: deep };
  assert.equal(C.isDeleteAction(deep), true, 'too deep to read through: refused');
  for (const b of [{ action: 'DELETEALL' }, { op: 'deleteall' }, { op: 'bulkremove' }, { actionType: 'delete' }, { action_type: 'Remove' }, { status: 'archived' }, { state: 'deleted' }, { remove: 'Y' }, { delete: 'on' }, { deleted_at: '2026-12-15' }, { archivedAt: 'now' }, { lines: [{ deletedAt: 1 }] }]) {
    assert.equal(C.isDeleteAction(b), true, JSON.stringify(b));
  }
  for (const b of [{ status: 'cancelled' }, { status: 'checked_in' }, { remove: 'N' }, { deleted_at: null }, { deletedAt: '' }, { note: 'DELETEALL later' }]) {
    assert.equal(C.isDeleteAction(b), false, JSON.stringify(b));
  }
  for (const p of ['/api/zz/:id/bulkDELETE', '/api/zz/DELETEAll', '/api/zz/:id/softdelete', '/api/zz/bulkremove']) assert.equal(C.isDeleteRoute('POST', p), true, p);
  for (const p of ['/api/zz/:id/cancel', '/api/zz/:id/confirm', '/api/zz/:id/unarchive']) assert.equal(C.isDeleteRoute('POST', p), false, p);
  // The it-support confirm relay stays offered, and the reason is written next to the rule.
  const src = fs.readFileSync(new URL('../../functions/_lib/mcpCatalog.ts', import.meta.url), 'utf8');
  assert.match(src, /it-support\/tickets\/:code\/confirm stays offered/);
  assert.equal(C.isRelayedWrite('POST', '/api/it-support/tickets/ZZ1/confirm'), false);
});

test('no delete: the way back is a known list, not "starts with un"; action words inside a key; other forms of a delete word', () => {
  // Words that start with "un" but are deletes are caught (they passed when any un- word was let through).
  for (const p of ['/api/zz/:id/unitdelete', '/api/zz/:id/undoremove', '/api/zz/:id/unpurge']) assert.equal(C.isDeleteRoute('POST', p), true, p);
  for (const b of [{ op: 'unitdelete' }, { action: 'undoremove' }]) assert.equal(C.isDeleteAction(b), true, JSON.stringify(b));
  // The way back stays allowed.
  for (const p of ['/api/zz/:id/unarchive', '/api/zz/:id/unhide', '/api/zz/:id/undelete', '/api/zz/:id/undo', '/api/zz/:id/unremove']) assert.equal(C.isDeleteRoute('POST', p), false, p);
  for (const b of [{ action: 'unarchive' }, { op: 'undo' }, { status: 'undeleted' }]) assert.equal(C.isDeleteAction(b), false, JSON.stringify(b));
  // An action word as a word of the key, and other forms of a delete word.
  for (const b of [{ statusCode: 'deleted' }, { kind: 'archival' }, { actionKind: 'purge' }, { status_code: 'DELETION' }, { lines: [{ stateName: 'removed' }] }]) {
    assert.equal(C.isDeleteAction(b), true, JSON.stringify(b));
  }
  for (const b of [{ statusCode: 'active' }, { roomType: 'twin' }, { kind: 'arrival' }, { note: 'archival copy' }]) assert.equal(C.isDeleteAction(b), false, JSON.stringify(b));
});

test('the tool description tells the truth about removals: the number it states is the catalogue\'s own (24 Dec 2026)', async () => {
  // The description said "Nothing is ever deleted, removed, hidden or archived through the AI Connector" while the
  // catalogue offered removals, among them owners_delete, properties_delete, reservations_payments_delete and
  // access_credentials_delete. That sentence sits where an AI trusts it most: one that had read it would not have
  // warned the person that approving owners_delete destroys an owner record. The count is now read off CATALOG, and
  // this test fails if a hand-written number, or the old sentence, ever comes back.
  const removals = C.CATALOG.filter(e => e.tier !== 'excluded' && e.method === 'DELETE');
  assert.ok(removals.length > 0, 'the catalogue does offer removals');

  const listed = X.CHANGE_TOOLS.find(t => t.name === 'list_write_actions');
  const d = listed.description;
  assert.doesNotMatch(d, /Nothing is ever deleted/i, 'the false sentence is gone');
  assert.match(d, new RegExp(`\\b${removals.length}\\b`), 'it states how many removals are offered');
  assert.equal(X.REMOVAL_ACTION_COUNT, removals.length, 'the number in the description is the catalogue\'s own');
  assert.match(d, /high-risk/i, 'it says every one of them is high-risk');
  assert.match(d, /read and shown on the approval card before/i, 'it says the row is read and shown first');

  // The same claim in the connector's own instructions, the text an AI reads before any tool.
  const src = fs.readFileSync(new URL('../../functions/_lib/mcpServer.ts', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /NOTHING IS EVER DELETED/i, 'the instructions no longer claim nothing is ever deleted');
  assert.match(src, /\$\{REMOVAL_DESC\}/, 'the instructions state the live count instead');

  // Every removal it promises to show really does carry a card and a page to read it from.
  for (const e of removals) {
    assert.equal(e.tier, 'high', `${e.id} is high-risk`);
    assert.ok(e.removal, `${e.id} carries a removal card`);
    assert.ok(e.read, `${e.id} reads the row before`);
  }
});

test('a route that takes any field at all is never offered, whatever OPEN_RULES says (24 Dec 2026)', () => {
  // Found by calling the connector: housekeeping_clean_prices_create, payroll_rules_set and settings_set each carried
  // body 'any' AND an OPEN_RULES line, and applyWriteRules turned their written "excluded" into high without anyone
  // narrowing the body. Two of the three are the payroll rules and the company settings; PUT /api/settings writes
  // security.require2faDepartments, so bodyAllowed - which returns true for every key when body is 'any' - left the
  // fence open on two-step sign-in. No approval card can show a before -> after for a field list of "any", and a PUT
  // puts every field the message leaves out back to its default.
  const any = C.CATALOG.filter(e => e.body === 'any');
  assert.ok(any.length > 0, 'the catalogue still has routes with an un-narrowed body');
  for (const e of any) {
    assert.equal(e.tier, 'excluded', `${e.id} takes any field, so it is not offered`);
    assert.ok(e.reason && e.reason.length > 40, `${e.id} says why in words`);
    assert.equal(C.fenceAdmits(e), false, `${e.id} is refused at the fence on the request itself`);
  }
  // The three the connector offered, by name, each with the reason its own security review wrote.
  for (const id of ['housekeeping_clean_prices_create', 'payroll_rules_set', 'settings_set']) {
    const e = C.catalogEntry(id);
    assert.equal(e.body, 'any', `${id} still takes any field`);
    assert.equal(e.tier, 'excluded', `${id} is shut`);
    assert.equal(e.open, undefined, `${id} is not marked open`);
  }
  // An open rule does not stand in for a body list nobody narrowed: all three are still in OPEN_RULES, and the guard,
  // not the absence of a rule, is what keeps them shut. Narrowing the body is what reopens them.
  for (const k of ['POST /api/housekeeping/clean-prices', 'PUT /api/payroll/rules', 'PUT /api/settings']) {
    const [m, path] = k.split(' ');
    assert.ok(O.openRuleFor(m, path), `${k} still carries its open rule`);
  }
  // Nothing offered anywhere takes an un-narrowed body.
  assert.deepEqual(C.CATALOG.filter(e => e.tier !== 'excluded' && e.body === 'any').map(e => e.id), []);
});
