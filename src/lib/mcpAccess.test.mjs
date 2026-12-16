// node --test src/lib/mcpAccess.test.mjs. The AI Connector's pure rules: which paths it may read, credential fields
// stripped from replies, PKCE, the redirect URI rule, the in-process secret, and Pages-style route matching
// (functions/_lib/mcpAccess.ts, mcpInner.ts, mcpRoutes.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

// The functions code imports its siblings without an extension (the bundler adds it); let Node try `.ts`.
register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, next) {
  try { return await next(s, c); } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return next(s + '.ts', c); throw e; }
}`));
const { classifyPath, pathIsCanonical, withholdSignInLinks, isSignInLink, LINK_WITHHELD, redactSecrets, pkceS256, validRedirectUri, isLoopbackRedirect, LOCAL_APP_LABEL, readablePaths, moduleCatalog, leakCheckPaths, analyseBody, appLabel, appForRedirect, registerVerdict, REGISTER_PER_IP_PER_HOUR, REGISTER_PER_HOUR } = await import('../../functions/_lib/mcpAccess.ts');
const { isMcpInner, mcpInnerSecret } = await import('../../functions/_lib/mcpInner.ts');
const { matchRoute } = await import('../../functions/_lib/mcpRoutes.ts');

test('PKCE S256 matches the RFC 7636 appendix B vector', async () => {
  assert.equal(await pkceS256('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk'), 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM');
});

test('paths: ordinary reads pass, normalised', () => {
  assert.deepEqual(classifyPath('/api/reservations'), { ok: true, path: '/api/reservations' });
  assert.deepEqual(classifyPath('/api/units/detail/?x=1'), { ok: true, path: '/api/units/detail' });
  assert.equal(classifyPath('/api/owners/abc/statements').ok, true);
});

test('paths: sign-in, security, credentials, webhooks, public pages and the connector are never read', () => {
  for (const p of ['/api/auth/session', '/api/auth', '/api/account', '/api/account/2fa', '/api/access-credentials', '/api/access-credentials/1',
    '/api/connect/verify-login', '/api/public/meetings/x', '/api/mcp', '/api/mcp/oauth/token', '/api/ai-connector/admin/overview', '/api/demo',
    '/api/integrations/channex-webhook', '/api/integrations/channex-webhook-setup', '/api/import/hostplatform', '/api/system/health/hub-report',
    '/api/supply-chain/engine-session', '/api/owners/1/reveal', '/api/owners/1/accounts/2/reveal', '/API/AUTH/session']) {
    assert.equal(classifyPath(p).ok, false, p);
  }
  // Prefix match is by whole segment: /api/authority would not be /api/auth.
  assert.equal(classifyPath('/api/authors').ok, true);
});

test('paths: traversal, encoding tricks and non-API paths are refused', () => {
  for (const p of ['/api/../auth/session', '/api//units', '/api/%2e%2e/auth', '/api/units%2fx', '/api\\units', 'api/units', '/units', '', `/api/${'x'.repeat(300)}`]) {
    assert.equal(classifyPath(p).ok, false, p);
  }
});

test('paths (security review, 14 Dec 2026): any "%", dot segments, ";", whitespace and control characters are refused', () => {
  for (const p of [
    // any percent-encoding, not only %2e / %2f / %5c: encoded letters reach a blocked prefix once something decodes them
    '/api/%75sers', '/api/%61uth/session', '/api/%41UTH/session', '/api/owners/1/%72eveal', '/api/owners/1/%52EVEAL', '/api/units/%6d', '/api/units/%', '/api/units/%zz',
    '/api/units%3f', '/api/units%23x', '/api/units%00',
    // dot segments, wherever they are
    '/api/./auth/session', '/api/units/./x', '/api/units/.', '/api/units/..', '/api/units/x/./', '/api/./', '/api/units/.?x=1',
    // mixed case of a blocked prefix and of /reveal
    '/api/Auth/session', '/api/ACCOUNT', '/api/owners/1/Reveal', '/api/owners/1/accounts/2/REVEAL',
    // ; (matrix parameters), whitespace and control characters
    '/api/units;x', '/api/auth;/session', '/api/units x', '/api/units\tx', '/api/units\nx', '/api/units\u0000', '/api/units\u007f', '/api/units\u2028x', '/api/units\u00a0x',
    // what new URL would change
    '/api/units/é', '/api/units/<x>', '/api/units/`x`',
  ]) {
    assert.equal(classifyPath(p).ok, false, JSON.stringify(p));
  }
  // The query is not the path: an encoded value in the query is fine.
  assert.deepEqual(classifyPath('/api/units?q=a%20b'), { ok: true, path: '/api/units' });
  assert.equal(classifyPath('/api/units/demo-1_a~b').ok, true);
  assert.equal(pathIsCanonical('/api/units/x.pdf'), true);
  assert.equal(pathIsCanonical('/api/units/.x'), true);
});

test('sign-in links (security review, 14 Dec 2026): withheld as fields and inside text, ordinary links kept', () => {
  for (const l of ['https://os.theconts.com/reset-password?token=abc', '/reset-password?token=abc', 'https://x.com/invite/abc123', 'https://x.com/accept-invite?id=1',
    'https://x.com/a?t=1', 'https://x.com/auth/magic?code=1', 'https://x.com/login/one-time/abc', 'https://x.com/x#access_token=1', 'www.x.com/verify?id=1',
    'https://x.com/api/mcp/proactive/unsubscribe?t=abc', 'https://x.com/%72eset-password'])
    assert.equal(isSignInLink(l), true, l);
  for (const l of ['https://os.theconts.com/finance/statements/abc/report', '/reservations/bookings?view=all&open=R1', '/api/guest-documents/1/pdf?format=pdf&for=connector', 'https://example.com/'])
    assert.equal(isSignInLink(l), false, l);
  const { value, withheld } = withholdSignInLinks({
    id: 'u1', resetLink: 'https://os.theconts.com/reset-password?token=abc', invite_url: 'https://x.com/i', magicLink: '', link: '/reservations/bookings?open=R1',
    threads: [{ snippet: 'Reset it here: https://os.theconts.com/reset-password?token=abc. Thanks', note: 'See /finance/statements/1/report' }],
    deep: { body: 'Join: https://x.com/invite?code=Z, or www.x.com/login?t=1' },
  });
  assert.equal(value.resetLink, LINK_WITHHELD);
  assert.equal(value.invite_url, LINK_WITHHELD);
  assert.equal(value.magicLink, '');
  assert.equal(value.link, '/reservations/bookings?open=R1');
  assert.equal(value.threads[0].snippet, `Reset it here: ${LINK_WITHHELD}. Thanks`);
  assert.equal(value.threads[0].note, 'See /finance/statements/1/report');
  assert.equal(value.deep.body, `Join: ${LINK_WITHHELD}, or ${LINK_WITHHELD}`);
  assert.deepEqual([...withheld].sort(), ['invite_url', 'resetLink', 'text']);
  assert.ok(!JSON.stringify(value).includes('token=abc'));
});

test('secrets: credential-shaped keys are removed at any depth, the rest kept', () => {
  const { value, removed } = redactSecrets({
    id: 1, password_hash: 'x', nested: [{ apiKey: 'k', name: 'A', totpSecret: 's', sub: { webhookSecret: 'w', accessToken: 't', amountSen: 5 } }],
    pin_hash: 'p', backupCodes: ['1'], refresh_token: 'r', ok: true,
  });
  assert.deepEqual(value, { id: 1, nested: [{ name: 'A', sub: { amountSen: 5 } }], ok: true });
  assert.deepEqual([...removed].sort(), ['accessToken', 'apiKey', 'backupCodes', 'password_hash', 'pin_hash', 'refresh_token', 'totpSecret', 'webhookSecret'].sort());
  assert.deepEqual(redactSecrets([1, 'a', null]).value, [1, 'a', null]);
});

test('redirect URIs: https on claude.ai, claude.com and chatgpt.com only (security review)', () => {
  assert.equal(validRedirectUri('https://claude.ai/api/mcp/auth_callback'), true);
  assert.equal(validRedirectUri('https://claude.com/api/mcp/auth_callback'), true);
  assert.equal(validRedirectUri('https://chatgpt.com/connector_platform_oauth_redirect'), true);
  assert.equal(validRedirectUri('https://CLAUDE.AI/api/mcp/auth_callback'), true);
  for (const bad of [
    'http://claude.ai/api/mcp/auth_callback',
    'https://claude.ai:8443/cb', 'https://evil.claude.ai.example/cb', 'https://notclaude.ai/cb', 'https://claude.ai.evil.example/cb',
    'https://user@claude.ai/cb', 'https://claude.ai/cb#frag', 'https://evil.example/cb', 'javascript:alert(1)', 'not a url',
  ]) assert.equal(validRedirectUri(bad), false, bad);
  assert.equal(appForRedirect('https://chatgpt.com/connector_platform_oauth_redirect'), 'ChatGPT');
  assert.equal(appForRedirect('https://claude.com/api/mcp/auth_callback'), 'Claude');
});

test('redirect URIs: loopback on this computer, RFC 8252 (owner decision, 14 Dec 2026)', async () => {
  const port = () => 1024 + Math.floor(Math.random() * 64000);
  for (let i = 0; i < 20; i++) {
    for (const ok of [`http://localhost:${port()}/callback`, `http://127.0.0.1:${port()}/oauth/callback?x=1`]) {
      assert.equal(validRedirectUri(ok), true, ok);
      assert.equal(isLoopbackRedirect(ok), true, ok);
      assert.equal(appForRedirect(ok), null, 'never named as Claude or ChatGPT');
    }
  }
  for (const ok of ['http://localhost/cb', 'http://127.0.0.1', 'http://localhost:65535/', 'http://localhost:6274/oauth/callback']) assert.equal(validRedirectUri(ok), true, ok);
  for (const bad of [
    'https://localhost.evil.com/cb', 'http://localhost.evil.com/cb', 'http://127.0.0.2/cb', 'http://127.0.0.2:8080/cb', 'http://[::1]/cb', 'http://[::1]:8080/cb',
    'http://user@localhost/cb', 'http://user:pw@127.0.0.1:9000/cb', 'http://localhost#x', 'http://localhost:8080/cb#x', 'http://example.com/cb',
    'http://evil.example:8080/cb', 'http://127.1/cb', 'http://0.0.0.0/cb', 'http://LOCALHOST/cb', 'http://localhost.:80/cb', 'http://localhost:99999/cb',
    'http://localhost:80@evil.com/cb', 'http://localhost\\@evil.com/cb', 'https://localhost/cb', 'ftp://localhost/cb', 'http://2130706433/cb',
  ]) {
    assert.equal(validRedirectUri(bad), false, bad);
    assert.equal(isLoopbackRedirect(bad), false, bad);
  }
  assert.match(LOCAL_APP_LABEL, /Local app on your computer \(e\.g\. Claude Code\), unverified/);
  // /register and /authorize both apply validRedirectUri; the consent screen names a loopback app LOCAL_APP_LABEL, unverified.
  const fs = await import('node:fs');
  const src = f => fs.readFileSync(new URL(`../../functions/api/${f}`, import.meta.url), 'utf8');
  assert.match(src('mcp/oauth/register.ts'), /!validRedirectUri\(u\)/);
  assert.match(src('mcp/oauth/authorize.ts'), /!validRedirectUri\(redirectUri\)/);
  const consent = src('ai-connector/consent/[id].ts');
  assert.match(consent, /local \? LOCAL_APP_LABEL/);
  assert.match(consent, /verified: !!known/);
  assert.match(consent, /!appForRedirect\(req\.redirectUri\) && !isLoopbackRedirect\(req\.redirectUri\)/);
});

test('/register throttle: per address and overall, refusing when the counts are unknown', () => {
  assert.equal(registerVerdict({ ip: 0, all: 0 }), null);
  assert.match(registerVerdict({ ip: REGISTER_PER_IP_PER_HOUR, all: 0 }), /this address/);
  assert.match(registerVerdict({ ip: 0, all: REGISTER_PER_HOUR }), /Too many registrations/);
  assert.match(registerVerdict(null), /not available/);
});

test('inner secret: only this isolate\'s own value matches', () => {
  assert.equal(isMcpInner(null), false);
  assert.equal(isMcpInner(''), false);
  const s = mcpInnerSecret();
  assert.equal(s.length, 48);
  assert.equal(mcpInnerSecret(), s, 'stable within the isolate');
  assert.equal(isMcpInner(s), true);
  assert.equal(isMcpInner(s.slice(0, -1) + (s.endsWith('0') ? '1' : '0')), false);
  assert.equal(isMcpInner(s + '0'), false);
  assert.equal(isMcpInner('x'.repeat(48)), false);
});

const h = () => new Response('');
const ROUTES = [
  { path: '/api/units/:id/channels', method: 'GET', handler: h },
  { path: '/api/units/detail', method: 'GET', handler: h },
  { path: '/api/units/:id', method: 'GET', handler: h },
  { path: '/api/claims/:path*', method: '', handler: h },
  { path: '/api/units', method: 'GET', handler: h },
  { path: '/api/:path*', method: '', handler: h },
];

test('routes: matched like Pages, static before :param, the catch-all last', () => {
  assert.equal(matchRoute(ROUTES, '/api/units/detail').route.path, '/api/units/detail');
  const one = matchRoute(ROUTES, '/api/units/u-1');
  assert.equal(one.route.path, '/api/units/:id');
  assert.deepEqual(one.params, { id: 'u-1' });
  assert.deepEqual(matchRoute(ROUTES, '/api/units/u-1/channels').params, { id: 'u-1' });
  assert.equal(matchRoute(ROUTES, '/api/units/').route.path, '/api/units');
  assert.deepEqual(matchRoute(ROUTES, '/api/claims/requests/7').params, { path: ['requests', '7'] });
  assert.deepEqual(matchRoute(ROUTES, '/api/claims').params, {});
  assert.equal(matchRoute(ROUTES, '/api/nothing/here').route.path, '/api/:path*');
  assert.equal(matchRoute(ROUTES.slice(0, 5), '/api/nothing'), null);
});

test('modules and leak-check paths come from the readable GET routes', () => {
  const routes = [
    { method: 'GET', path: '/api/units' }, { method: 'GET', path: '/api/units/:id' }, { method: '', path: '/api/claims/:path*' },
    { method: 'GET', path: '/api/auth/session' }, { method: 'GET', path: '/api/owners/:id/reveal' }, { method: 'GET', path: '/api/reservations' },
  ];
  assert.deepEqual(readablePaths(routes, null), ['/api/reservations', '/api/units', '/api/units/:id']);
  assert.deepEqual(readablePaths(routes, '/api/units'), ['/api/units', '/api/units/:id']);
  assert.deepEqual(moduleCatalog(routes), [{ prefix: '/api/reservations', endpoints: 1 }, { prefix: '/api/units', endpoints: 2 }]);
  assert.deepEqual(leakCheckPaths(routes), ['/api/reservations', '/api/units']);
});

test('leak check reports field names, never values, and refusals as refused', () => {
  const r = analyseBody('/api/employees', 200, false, { data: [{ name: 'A', salarySen: 100, icNo: 'x', bankAccountRef: 'y', apiToken: 'z' }] }, ['apiToken']);
  assert.equal(r.outcome, 'opened');
  assert.deepEqual(r.sensitive, ['bankAccountRef', 'icNo', 'salarySen']);
  assert.deepEqual(r.hidden, ['apiToken']);
  assert.equal(JSON.stringify(r).includes('100'), false);
  assert.equal(analyseBody('/api/x', 403, true, null, []).outcome, 'refused');
  assert.equal(analyseBody('/api/x', 422, true, null, []).outcome, 'error');
});

test('app labels', () => {
  assert.equal(appLabel('Claude'), 'Claude');
  assert.equal(appLabel('ChatGPT connector'), 'ChatGPT');
  assert.equal(appLabel(''), 'AI app');
  assert.equal(appLabel('Cursor'), 'Cursor');
});

test('consent screen: says what the app may do in both switch states, never "read only" (security review follow-up)', async () => {
  const fs = await import('node:fs');
  const page = fs.readFileSync(new URL('../pages/AiConnectPage.tsx', import.meta.url), 'utf8');
  assert.doesNotMatch(page, /cannot create, change or delete/);
  assert.match(page, /Nothing changes until you confirm each one in the chat\. A high-risk change .* is never done from the chat: you approve it yourself in the ERP/);
  assert.match(page, /If management switches AI actions on, it can propose changes: each one runs only after you confirm it in the chat, and a high-risk one only after you approve it yourself in the ERP/);
  assert.doesNotMatch(page, /second confirm/, 'round 2: no second confirm in the chat any more');
  assert.match(page, /anything sent outside the company \(an email, a meeting invitation, a Mail Center reply\), is never done from the chat/, 'the Connect rule');
  const api = fs.readFileSync(new URL('../../functions/api/ai-connector/consent/[id].ts', import.meta.url), 'utf8');
  assert.match(api, /actions: await mcpActionsReady\(env\)/);
});

/* ---------- independent review of #1714 (14 Dec 2026) ---------- */

const { scrubText, scrubValue, withholdLinksInText, unescapeLinkText, isSecretKeyName, isSignInQueryKey } = await import('../../functions/_lib/mcpAccess.ts');
const { readFileSync, readdirSync } = await import('node:fs');

test('S1: door, mailbox, lockbox, smart-lock and Wi-Fi codes never leave in any reply shape', () => {
  const CODE = '7319';
  // The reply shapes of every route that carries a code (grep: access_credentials.secret).
  const shapes = {
    // GET /api/units/export (functions/api/units/export.ts), also refused outright by the path gate
    unitsExport: { data: { u1: { mainDoorPasscode: CODE, mailboxPasscode: CODE, mailboxPasscode2: CODE, mailboxNo: '12', wifiUsername: 'w', wifiPassword: CODE } } },
    // GET /api/housekeeping/tasks/:id (field and office views)
    housekeeping: { id: 't1', access: [
      { id: 'c1', kind: 'smartlock_pin', label: 'Main door', instruction: 'Press # after', masked: `••${CODE.slice(-2)}`, hasCode: true, code: CODE },
      { id: 'c2', kind: 'wifi', label: 'Wi-Fi', instruction: null, masked: '', hasCode: false, code: null },
    ] },
    // GET /api/field/repairs/:id
    fieldRepair: { job: { id: 'j1' }, access: [{ id: 'c3', label: 'Lockbox', instruction: 'Behind the meter box', code: CODE }] },
    // other names a code may come under
    named: { doorCode: CODE, gate_code: CODE, lockPin: CODE, door_pin: CODE, pin: CODE, PIN: CODE, keypadCode: CODE, lockboxCode: CODE, smartLockPin: CODE, wifiPass: CODE, accessCode: CODE, passcode: CODE },
  };
  for (const [name, shape] of Object.entries(shapes)) {
    const out = JSON.stringify(scrubValue(shape));
    assert.ok(!out.includes(CODE), `${name}: ${out}`);
    assert.ok(!out.includes(CODE.slice(-2) + '"') || name === 'named', `${name} masked tail: ${out}`);
  }
  // What stays: labels, instructions, and fields that only look alike.
  const kept = scrubValue({ access: [{ id: 'c3', label: 'Lockbox', instruction: 'Behind the meter box', code: CODE }], banks: [{ code: 'MBB', name: 'Maybank' }],
    contractType: { code: 'PS GRR', label: 'x' }, shipping: 1, spin: 2, pinned: true, postcode: '47300', unitCode: 'A-1' });
  assert.equal(kept.access[0].label, 'Lockbox');
  assert.equal(kept.access[0].instruction, 'Behind the meter box');
  assert.equal(kept.banks[0].code, 'MBB');
  assert.equal(kept.contractType.code, 'PS GRR');
  for (const k of ['shipping', 'spin', 'pinned', 'postcode', 'unitCode']) assert.ok(k in kept, k);
  assert.equal(classifyPath('/api/units/export').ok, false);
  assert.equal(classifyPath('/api/units/export?x=1').ok, false);
});

test('S2: every tool text is scrubbed: plain text, notes before JSON, and JSON', () => {
  const link = 'https://os.theconts.com/reset-password?token=abc';
  assert.equal(scrubText(`The ERP says: open ${link} to continue.`), `The ERP says: open ${LINK_WITHHELD} to continue.`);
  const noted = scrubText(`Credential fields removed: x.\n${JSON.stringify({ body: `see ${link}`, pin: '1234' })}`);
  assert.ok(!noted.includes('token=abc') && !noted.includes('1234'), noted);
  assert.ok(noted.startsWith('Credential fields removed: x.\n'));
  assert.deepEqual(JSON.parse(scrubText(JSON.stringify([{ inviteUrl: 'https://x.com/i', ok: 1 }]))), [{ inviteUrl: LINK_WITHHELD, ok: 1 }]);
  assert.equal(scrubText('Booked for 14:00.'), 'Booked for 14:00.');
});

test('S3: the link matcher is not bypassed', () => {
  const hidden = (t) => withholdLinksInText(t).text;
  // bare host.tld/path links
  assert.equal(hidden('go to os.theconts.com/reset-password?id=1 now'), `go to ${LINK_WITHHELD} now`);
  assert.equal(hidden('accounts.example.co/login/abc'), LINK_WITHHELD);
  assert.equal(hidden('email me at a@b.com/'), 'email me at a@b.com/');
  // tracking wrappers: query values decoded up to 3 rounds and checked again
  assert.equal(hidden('https://track.example.com/c?u=https%3A%2F%2Fos.theconts.com%2Freset-password%3Ftoken%3Dabc'), LINK_WITHHELD);
  assert.equal(hidden('https://t.example.com/r?u=https%253A%252F%252Fx.com%252Finvite%252Fabc'), LINK_WITHHELD);
  assert.equal(hidden('https://t.example.com/r?u=x.com%2Fmagic%3Fid%3D1'), LINK_WITHHELD);
  // key substrings, not only exact keys
  for (const k of ['access_token', 'oobCode', 'apiKey', 'auth_code', 'authToken', 'x-api-key', 'x_sig', 'signature', 'sessionid', 'invitationId', 'magic_id', 'resetKey', 'ticketNo', 'otpValue', 'code', 'key', 'auth', 'reset_code', 'verify_code'])
    assert.equal(hidden(`https://x.com/a?${k}=1`), LINK_WITHHELD, k);
  // HTML entities and JSON's \/
  assert.equal(hidden('https:&#x2F;&#x2F;x.com&#x2F;a?token=1'), LINK_WITHHELD);
  assert.equal(hidden('https:&#47;&#47;x.com&#47;reset'), LINK_WITHHELD);
  assert.equal(hidden('https:&sol;&sol;x.com&sol;a?x=1&amp;token=1'), LINK_WITHHELD);
  assert.equal(hidden('https:\\/\\/x.com\\/invite\\/abc'), LINK_WITHHELD);
  assert.equal(unescapeLinkText('a&amp;b &#x2F; \\/'), 'a&b / /');
  // ordinary links stay as they were, escapes included
  assert.equal(hidden('https:\\/\\/x.com\\/finance\\/statements\\/1'), 'https:\\/\\/x.com\\/finance\\/statements\\/1');
  assert.equal(hidden('/reservations/bookings?view=all&open=R1'), '/reservations/bookings?view=all&open=R1');
  // /reveal under any ending
  for (const p of ['/api/guests/1/reveal', '/api/guests/1/reveal.json', '/api/guests/1/reveal/x', '/api/owners/1/accounts/2/Reveal.csv'])
    assert.equal(classifyPath(p).ok, false, p);
  assert.equal(classifyPath('/api/guests/1/revealed').ok, true);
});

test('meeting video links lose their password keys, the link stays', () => {
  assert.equal(withholdLinksInText('Join https://zoom.us/j/123?pwd=abcDEF').text, 'Join https://zoom.us/j/123');
  assert.equal(withholdLinksInText('https://x.webex.com/m?MTID=1&passcode=9&Pass=2').text, 'https://x.webex.com/m?MTID=1');
  assert.deepEqual(scrubValue({ videoUrl: 'https://zoom.us/j/9?pwd=x&uname=a' }), { videoUrl: 'https://zoom.us/j/9?uname=a' });
  assert.equal(withholdLinksInText('https://meet.google.com/abc-defg-hij').text, 'https://meet.google.com/abc-defg-hij');
});

/* ---------- re-review of #1714 (14 Dec 2026) ---------- */

test('S5: field names are matched by words, so ordinary fields that only contain "sso", "pin", "token" or "lock" stay', () => {
  for (const k of ['nightsSold', 'accessories', 'accessories_cost_sen', 'isSofa', 'businessOutcome', 'ACCESSORY', 'accessOnTake', 'sharesSoFar', 'termsSource',
    'closePastStaysSometimes', 'input_tokens', 'output_tokens', 'maxTokens', 'cache_read_tokens', 'shipping', 'spin', 'pinned', 'isPinned', 'blockCode', 'block_code',
    'aggregateCode', 'outdoor_code', 'delegate_code', 'postcode', 'barcode', 'unitCode', 'accessLevel', 'lockedAt', 'secretary', 'keyword', 'monkey', 'code', 'key'])
    assert.equal(isSecretKeyName(k), false, k);
  for (const k of ['password', 'password_hash', 'mustChangePassword', 'apiKey', 'api_key', 'accessToken', 'refresh_token', 'totpSecret', 'webhookSecret', 'SSO', 'ssoToken',
    'sso_id', 'pin', 'PIN', 'pinHash', 'door_pin', 'lockPin', 'mailboxPin', 'smartLockPin', 'mainDoorPasscode', 'mailboxPasscode2', 'wifiPassword', 'wifiPass', 'doorCode',
    'gate_code', 'lockCode', 'unlockCode', 'keypadCode', 'lockboxCode', 'alarm_code', 'accessCode', 'backupCodes', 'session_id', 'privateKey', 'signing_key', 'pwd'])
    assert.equal(isSecretKeyName(k), true, k);
  const kept = scrubValue({ nightsSold: 10, accessories: ['x'], accessories_cost_sen: 1, isSofa: true, businessOutcome: 'ok' });
  assert.deepEqual(kept, { nightsSold: 10, accessories: ['x'], accessories_cost_sen: 1, isSofa: true, businessOutcome: 'ok' });
});

test('over-withholding: ordinary query keys stay, credential keys go', () => {
  for (const k of ['assignee', 'keyword', 'author', 'barcode', 'designation', 'postcode', 'authuser', 'open', 'view', 'tab', 'q', 'month', 'task', 'page', 'pageSize', 'sort', 'codeName', 'keys', 'key_id', 'sessions_count'])
    assert.equal(isSignInQueryKey(k), false, k);
  for (const u of ['https://os.theconts.com/api/tasks?assignee=none', 'https://x.com/s?keyword=a&author=b', 'https://x.com/p?barcode=1&designation=2&postcode=47300'])
    assert.equal(withholdLinksInText(u).text, u, u);
});

test("the connector's own links and paths are never withheld", () => {
  const dir = new URL('../../functions/_lib/', import.meta.url);
  const found = new Set();
  for (const f of readdirSync(dir).filter(f => /^mcp.*\.ts$/.test(f))) {
    const src = readFileSync(new URL(f, dir), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    for (const m of src.matchAll(/(['`])((?:\$\{[^}]*\}|[^'`\s\\])*?\/(?:[A-Za-z0-9._~:%\-/?=&]|\$\{[^}]*\})+)\1/g)) if (/^(\/|\$\{)/.test(m[2])) found.add(m[2]);
  }
  assert.ok(found.size > 300, `found ${found.size}`);
  // Sent only in the morning brief email, never in a tool reply: an unsubscribe link carries its token.
  const emailOnly = new Set(['${origin}/api/mcp/proactive/unsubscribe?t=${encodeURIComponent(token)}']);
  for (const raw of found) {
    if (emailOnly.has(raw)) continue;
    const s = raw.replace(/\$\{[^}]*\}/g, 'X1');
    const link = s.startsWith('/') ? `https://os.theconts.com${s}` : `https://os.theconts.com/${s}`;
    assert.equal(withholdLinksInText(link).text, link, raw);
    assert.equal(withholdLinksInText(s).text, s, raw);
  }
});

test('HTML: escapes are undone only to find a link; the rest of the text keeps its encoding', () => {
  const html = '<p>&lt;script&gt;alert(1)&lt;/script&gt; <a href="https:&#x2F;&#x2F;x.com&#x2F;reset?id=1">here</a> &amp; more</p>';
  const out = withholdLinksInText(html).text;
  assert.equal(out, `<p>&lt;script&gt;alert(1)&lt;/script&gt; <a href="${LINK_WITHHELD}">here</a> &amp; more</p>`);
  assert.equal(withholdLinksInText('a &lt;b&gt; https:\\/\\/x.com\\/invite\\/1 c').text, `a &lt;b&gt; ${LINK_WITHHELD} c`);
});

test('access items: door-type kinds lose their code; a payment method keeps its code', () => {
  const v = scrubValue({ methods: [{ kind: 'card', code: 'VISA', label: 'Visa', masked: '•••• 4242' }, { kind: 'lift_card', code: 'L1' }],
    access: [{ kind: 'mailbox_pin', code: '1234' }, { kind: 'smart_lock', masked: '••34', label: 'Front' }, { kind: 'wifi', code: 'pw' }, { kind: 'gate_remote', code: '9' }] });
  assert.equal(v.methods[0].code, 'VISA');
  assert.equal(v.methods[0].masked, '•••• 4242');
  assert.equal(v.methods[1].code, 'L1');
  assert.ok(v.access.every(a => !('code' in a) && !('masked' in a)), JSON.stringify(v.access));
});

test('meeting text: a passcode, password or PIN written beside a meeting link is withheld', () => {
  const t = 'Join Zoom https://zoom.us/j/123?pwd=abc\nMeeting ID: 123 456\nPasscode: 987654\nPIN: 4321, Password = s3cr3t';
  const out = withholdLinksInText(t).text;
  assert.ok(!/987654|4321|s3cr3t|pwd=abc/.test(out), out);
  assert.ok(out.includes('Meeting ID: 123 456'), out);
  assert.ok(out.includes('https://zoom.us/j/123'), out);
  // Without a meeting host nothing like it is touched.
  assert.equal(withholdLinksInText('PIN: 4321 for the printer').text, 'PIN: 4321 for the printer');
});

/* ---------- re-review of #1714 @3c50c464 ---------- */

const { MAX_SCRUB_CHARS, TOO_LONG_WITHHELD, isOwnHost } = await import('../../functions/_lib/mcpAccess.ts');

test('M1: 5 MB of text, with and without entities, scrubs under a 96 MB heap', async () => {
  const { execFileSync } = await import('node:child_process');
  const lib = new URL('../../functions/_lib/', import.meta.url).href;
  const code = `
    import { register } from 'node:module';
    register('data:text/javascript,' + encodeURIComponent(\`export async function resolve(s, c, next) {
      try { return await next(s, c); } catch (e) { if (s.startsWith('.') && !/\\\\.[a-z]+$/.test(s)) return next(s + '.ts', c); throw e; }
    }\`));
    const A = await import('${lib}mcpAccess.ts');
    const G = await import('${lib}mcpGetDocument.ts');
    const unit = 'Line of text with a link https://os.theconts.com/finance/statements/1 and more words here. ';
    const plain = unit.repeat(Math.floor(5_000_000 / unit.length));
    const ent = ('a &amp; b &lt;x&gt; c &#x2F; d \\\\/ e ' + unit).repeat(Math.floor(5_000_000 / (unit.length + 34)));
    const link = ' https:&#x2F;&#x2F;x.com&#x2F;reset-password?token=abc ';
    const r1 = A.withholdLinksInText(plain); if (r1.hit) throw new Error('plain hit');
    const r2 = A.withholdLinksInText(ent.slice(0, 4_900_000) + link); if (!r2.text.includes('(link withheld)') || !r2.text.includes('&lt;x&gt;')) throw new Error('entity text');
    const f = G.scrubTextFile(new TextEncoder().encode(ent.slice(0, 4_900_000) + link), 'text/html', 'a.html'); if (!f) throw new Error('file refused');
    console.log('ok', Math.round(process.memoryUsage().heapUsed / 1e6));
  `;
  const out = execFileSync(process.execPath, ['--experimental-strip-types', '--no-warnings', '--max-old-space-size=96', '--input-type=module', '-e', code], { encoding: 'utf8', timeout: 120_000 });
  assert.match(out, /^ok \d+/m);
});

test('M1: over the cap a string is withheld whole, never passed on unchecked', () => {
  const big = 'x'.repeat(MAX_SCRUB_CHARS + 1);
  assert.equal(withholdLinksInText(big).text, TOO_LONG_WITHHELD);
  assert.equal(scrubText(big), TOO_LONG_WITHHELD);
  assert.deepEqual(scrubValue({ note: big, id: 1 }), { note: TOO_LONG_WITHHELD, id: 1 });
});

test('S1: one-word credential names are caught by their shape; counters and look-alikes stay', () => {
  for (const k of ['accesstoken', 'refreshtoken', 'secretkey', 'clientsecret', 'passwordhash', 'pinhash', 'mainDoorpasscode', 'ACCESSTOKEN', 'passHash', 'pwHash', 'pw',
    'idtoken', 'apikey', 'privatekey', 'secretvalue', 'passwordReset', 'entryCode', 'keyCode', 'wifiKey', 'networkKey', 'entry_code', 'wifi_key'])
    assert.equal(isSecretKeyName(k), true, k);
  for (const k of ['tokens', 'input_tokens', 'maxtokens', 'secretary', 'secretaryName', 'hash', 'fileHash', 'keyboard', 'monkey', 'keys', 'keyId', 'networkName', 'entryDate', 'nightsSold'])
    assert.equal(isSecretKeyName(k), false, k);
});

test('S2: more credential query keys, the same single-word shapes, and ;name= path parameters', () => {
  for (const k of ['secret', 'client_secret', 'jsessionid', 'JSESSIONID', 'phpsessid', 'PHPSESSID', 'SAMLResponse', 'samlresponse', 'pin', 'idtoken', 'id_token', 'logintoken', 'usertoken', 'accesstoken', 'clientsecret'])
    assert.equal(isSignInQueryKey(k), true, k);
  assert.equal(withholdLinksInText('https://app.example.com/home;jsessionid=ABC123').text, LINK_WITHHELD);
  assert.equal(withholdLinksInText('https://app.example.com/a;x=1/b?y=2').text, 'https://app.example.com/a;x=1/b?y=2');
});

test("S3: /api/ is exempt from sign-in path words only on relative links and The Conts' own hosts", () => {
  for (const h of ['os.theconts.com', 'erp.theconts.com', 'owner.theconts.com', 'theconts.com', 'theconts-scm.pages.dev', 'abc123.theconts-os.pages.dev']) assert.equal(isOwnHost(h), true, h);
  for (const h of ['evil.com', 'theconts.com.evil.com', 'nottheconts.com', 'evil.pages.dev']) assert.equal(isOwnHost(h), false, h);
  assert.equal(withholdLinksInText('/api/owners/1/invite?x=1').text, '/api/owners/1/invite?x=1');
  assert.equal(withholdLinksInText('https://os.theconts.com/api/owners/1/invite').text, 'https://os.theconts.com/api/owners/1/invite');
  assert.equal(withholdLinksInText('https://evil.com/api/invite/abc').text, LINK_WITHHELD);
  assert.equal(withholdLinksInText('https://auth.example.com/api/v1/reset-password/abc').text, LINK_WITHHELD);
});

test('meeting text: passcodes without a colon, on the next line, PIN and 密码, only beside a meeting host, only code-like values', () => {
  const t = 'Zoom: https://zoom.us/j/1\nPasscode 998877\nPassword:\n  ab12cd\nPIN 1234\n密码: 7788\n会议密码：5566\nPassword: required';
  const out = withholdLinksInText(t).text;
  for (const v of ['998877', 'ab12cd', '1234', '7788', '5566']) assert.ok(!out.includes(v), `${v}: ${out}`);
  assert.ok(out.includes('Password: required'), out);
  assert.equal(withholdLinksInText('Passcode 998877 for the gym').text, 'Passcode 998877 for the gym');
});

/* ---------- scrub limits (after #1714) ---------- */

const { MAX_LINK_CHARS, MAX_JSON_PARSE_CHARS, scrubJsonText, OWN_PAGES_PROJECTS } = await import('../../functions/_lib/mcpAccess.ts');

test('scrub limits: the worst input shapes of the get_file path fit a 60 MB heap', async () => {
  const { execFileSync } = await import('node:child_process');
  const lib = new URL('../../functions/_lib/', import.meta.url).href;
  for (const shape of ['query', 'deep', 'jarr', 'jrec', 'mime', 'qp', 'slash2']) {
    const code = `
      import { register } from 'node:module';
      register('data:text/javascript,' + encodeURIComponent(\`export async function resolve(s, c, next) {
        try { return await next(s, c); } catch (e) { if (s.startsWith('.') && !/\\\\.[a-z]+$/.test(s)) return next(s + '.ts', c); throw e; }
      }\`));
      const G = await import('${lib}mcpGetDocument.ts');
      const N = 4_900_000;
      const rep = (u) => u.repeat(Math.ceil(N / u.length)).slice(0, N);
      let text, mime = 'text/plain', name = 'a.txt';
      switch ('${shape}') {
        case 'query': text = 'https://e.x/p?' + rep('a=b&'); break;
        case 'deep': { let u = 'https://e.x/q?' + rep('a=b&').slice(0, N - 60); for (let i = 0; i < 3; i++) u = 'https://e.x/w?u=' + encodeURIComponent(u); text = u.slice(0, N + 200); break; }
        case 'jarr': text = '[' + rep('{},').slice(0, -1) + ']'; mime = 'application/json'; name = 'a.json'; break;
        case 'jrec': text = '[' + rep('{"a":1,"b":"x"},'); text = text.slice(0, text.lastIndexOf('},') + 1) + ']'; mime = 'application/json'; name = 'a.json'; break;
        case 'mime': { const b = Buffer.from(rep('see https://e.x/r?token=abc ok ').slice(0, Math.floor(N * 0.7))).toString('base64').replace(/(.{76})/g, '$1\\n'); text = 'Content-Type: text/plain\\nContent-Transfer-Encoding: base64\\n\\n' + b; mime = 'message/rfc822'; name = 'a.eml'; break; }
        case 'qp': text = 'Content-Type: text/plain\\nContent-Transfer-Encoding: quoted-printable\\n\\n' + rep('h=C3=A9 https://e.x/r?tok=\\nen=3D1 '); mime = 'message/rfc822'; name = 'a.eml'; break;
        case 'slash2': text = rep('https:\\\\/\\\\/e.x\\\\/r?token=1 '); break;
      }
      const bytes = new TextEncoder().encode(text); text = null;
      const out = G.scrubTextFile(bytes, mime, name);
      if (!out) throw new Error('refused');
      const s = new TextDecoder().decode(out);
      if (/token=abc|token=1|tok=/.test(s.slice(0, 200000))) throw new Error('not scrubbed');
      console.log('ok');
    `;
    const out = execFileSync(process.execPath, ['--experimental-strip-types', '--no-warnings', '--max-old-space-size=60', '--input-type=module', '-e', code], { encoding: 'utf8', timeout: 180_000 });
    assert.match(out, /^ok/m, shape);
  }
});

test('scrub limits: a link over 8 KB is withheld unparsed; large JSON is scrubbed as text', () => {
  const long = `https://e.x/p?${'a=b&'.repeat(MAX_LINK_CHARS / 4)}`;
  assert.equal(withholdLinksInText(`see ${long} ok`).text, `see ${LINK_WITHHELD} ok`);
  assert.equal(isSignInLink(long), true);
  const rows = Array.from({ length: 30_000 }, (_, i) => ({ id: i, name: 'row', password: 'p' + i, resetLink: 'https://x.com/r', url: i === 7 ? 'https://x.com/reset-password?token=t' : '/reservations/bookings?open=R1' }));
  const big = JSON.stringify(rows);
  assert.ok(big.length > MAX_JSON_PARSE_CHARS);
  const out = scrubText(big);
  assert.ok(!/"password":"p/.test(out) && !out.includes('token=t') && !out.includes('"resetLink":"https'), out.slice(0, 300));
  assert.ok(out.includes('"password":null') && out.includes('/reservations/bookings?open=R1'));
  assert.deepEqual(JSON.parse(out)[0], { id: 0, name: 'row', password: null, resetLink: LINK_WITHHELD, url: '/reservations/bookings?open=R1' });
  assert.equal(scrubJsonText('{"a":1,"b":"x"}'), '{"a":1,"b":"x"}');
});

test('scrub limits S2: more credential name shapes; map pins and look-alikes stay', () => {
  for (const k of ['doorpin', 'gatepass', 'lockpassword', 'lockboxcodes', 'mailboxpasscode', 'keyboxcode', 'smartlockpin', 'keypadcode', 'alarmpin', 'unlockcode', 'entrycodes', 'accesspass', 'wifipasscode',
    'door_pin', 'smartLockPasscode', 'authkey', 'authKey', 'masterKey', 'hmac_key', 'privkey', 'encryptionKey', 'jwt', 'bearer', 'authorization', 'Authorization', 'cookie', 'credential', 'credentials',
    'verificationCode', 'reset_code', 'smsCode', 'otpcode', 'loginCodes', 'recoverycodes', 'cvv', 'cvc'])
    assert.equal(isSecretKeyName(k), true, k);
  for (const k of ['mapPin', 'pinLat', 'pinLng', 'pinLocation', 'dropPin', 'pinCount', 'pinColor', 'blockCode', 'passKey', 'needs_pass_key', 'wifiName', 'entryDate', 'keyboard', 'monkey', 'turnkey', 'doorNumber', 'lockType', 'accessLevel'])
    assert.equal(isSecretKeyName(k), false, k);
  assert.equal(isSecretKeyName('pin'), true);
  assert.equal(isSecretKeyName('doorPin'), true);
});

test("scrub limits: own hosts are the real Pages projects and their previews; an absolute placeholder host is not own", () => {
  for (const h of ['theconts.com', 'os.theconts.com', ...OWN_PAGES_PROJECTS.map(p => `${p}.pages.dev`), 'abc123.theconts-os.pages.dev', 'staging-preview.theconts-os.pages.dev'])
    assert.equal(isOwnHost(h), true, h);
  for (const h of ['x', 'theconts.pages.dev', 'theconts-evil.pages.dev', 'x.theconts-evil.pages.dev', 'evil.theconts.pages.dev', 'theconts-erp.pages.dev', 'a.b.theconts-os.pages.dev', 'theconts.com.evil.com'])
    assert.equal(isOwnHost(h), false, h);
  assert.equal(withholdLinksInText('https://x/api/auth/magic/abc').text, LINK_WITHHELD);
  assert.equal(withholdLinksInText('https://theconts-evil.pages.dev/api/invite/accept/abc').text, LINK_WITHHELD);
  assert.equal(withholdLinksInText('https://abc.theconts-os.pages.dev/api/owners/1/invite').text, 'https://abc.theconts-os.pages.dev/api/owners/1/invite');
});

test('scrub limits (re-review S1): text mode over 1 MB withholds what the parsed path withholds', async () => {
  const { JSON_TEXT_WITHHELD } = await import('../../functions/_lib/mcpAccess.ts');
  const filler = Array.from({ length: 24_000 }, (_, i) => ({ id: i, note: 'ordinary row of the export' }));
  const cases = [
    { password: { old: 'S3cr3tA', new: 'S3cr3tB' } },
    { secrets: ['S3cr3tC', { k: 'S3cr3tD' }] },
    { backupCodes: ['S3cr3tE', 'S3cr3tF'] },
    { pins: [984401, 984402] },
    { credentials: { user: 'u', pass: 'S3cr3tG' } },
    { access: [{ kind: 'smartlock_pin', label: 'Front', code: '904455' }] },
    { access: [{ hasCode: true, masked: '••55', code: '909988' }] },
    { access: [{ code: '907766', instruction: 'Key in the code, then push' }] },
  ];
  const secrets = /S3cr3t|984401|984402|904455|••55|909988|907766/;
  for (const c of cases) {
    const parsed = scrubText(JSON.stringify(c));
    assert.ok(!secrets.test(parsed), `parsed: ${parsed}`);
    const big = JSON.stringify({ ...c, rows: filler });
    assert.ok(big.length > MAX_JSON_PARSE_CHARS);
    const text = scrubText(big);
    assert.ok(!secrets.test(text), `text mode: ${text.slice(0, 300)}`);
    assert.doesNotThrow(() => JSON.parse(text), JSON.stringify(c));
  }
  // Escaped names are read as JSON reads them.
  const esc = `{"\\u0070assword":"S3cr3tH","reset\\u004cink":"https://x.com/r","rows":${JSON.stringify(filler)}}`;
  const out = scrubText(esc);
  assert.ok(!out.includes('S3cr3tH') && !out.includes('https://x.com/r'), out.slice(0, 200));
  // A credential whose value never closes: the whole text is withheld.
  assert.equal(scrubText(`{"rows":${JSON.stringify(filler)},"password":{"a":"S3cr3tI"`), JSON_TEXT_WITHHELD);
  // A card's "code" in a file with no access items stays.
  const cards = scrubText(JSON.stringify({ cards: [{ kind: 'visa', code: 'VS' }], rows: filler }));
  assert.ok(cards.includes('"code":"VS"'));
});

test('scrub limits (re-review 2): text mode looks inside code/masked/pin values that are not access codes', async () => {
  const { JSON_TEXT_WITHHELD, MAX_JSON_TEXT_EDITS } = await import('../../functions/_lib/mcpAccess.ts');
  const pad = 'p'.repeat(MAX_JSON_PARSE_CHARS + 50);
  const out = scrubText(`{"pad":"${pad}","error":{"code":{"status":401,"token":"TOK1","password":"PW1"}},"masked":[{"apiKey":"K1"}]}`);
  assert.ok(!/TOK1|PW1|K1/.test(out), out.slice(-200));
  assert.ok(out.includes('"status":401'));
  // A credential string that never closes, like an object that never closes: withheld.
  assert.equal(scrubText(`{"pad":"${pad}","password":"P1 and more`), JSON_TEXT_WITHHELD);
  // An invalid escape in a name: withheld.
  assert.equal(scrubText(`{"pad":"${pad}","pass\\word":"P4"}`), JSON_TEXT_WITHHELD);
  // A long name is still judged.
  assert.ok(!scrubText(`{"pad":"${pad}","${'a'.repeat(130)}password":"P3"}`).includes('P3'));
  // Too many edits: withheld rather than holding them all.
  const many = '["' + pad + '",' + Array(MAX_JSON_TEXT_EDITS + 10).fill('{"pw":1}').join(',') + ']';
  assert.equal(scrubText(many), JSON_TEXT_WITHHELD);
});

test('scrub limits (re-review 2): fuzz, text mode over 1 MB never keeps what scrubValue removes', () => {
  let seed = 7; const R = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  const pick = a => a[Math.floor(R() * a.length)];
  const KEYS = ['a', 'name', 'note', 'password', 'apiKey', 'backupCodes', 'credentials', 'token', 'doorCode', 'pin', 'pinLocation', 'code', 'masked', 'kind', 'label', 'hasCode', 'instruction', 'resetUrl', 'x'];
  const TRICKY = ['plain', 'with "quote"', 'back\\slash', '\\"password\\": \\"', '}{][', ':,', '"password": "LEAK"', ' ', 'emoji😀', 'end\\'];
  const pad = 'p'.repeat(MAX_JSON_PARSE_CHARS + 50);
  let n = 0; const marks = [];
  const gen = (d) => {
    const r = R();
    if (d > 4 || r < 0.3) { const m = `M${n++}`; marks.push(m); return pick(TRICKY) + m; }
    if (r < 0.4) return Math.floor(R() * 1000);
    if (r < 0.6) return Array.from({ length: 1 + Math.floor(R() * 3) }, () => gen(d + 1));
    const o = {};
    for (let i = 0, k = 1 + Math.floor(R() * 4); i < k; i++) { const key = pick(KEYS); o[key] = key === 'kind' ? pick(['smartlock_pin', 'wifi', 'note', 'card']) : gen(d + 1); }
    return o;
  };
  for (let it = 0; it < 400; it++) {
    n = 0; marks.length = 0;
    const obj = { items: [gen(0), gen(0), gen(0)] };
    const small = JSON.stringify(scrubValue(obj));
    const big = scrubText(JSON.stringify({ pad, ...obj }, null, R() < 0.5 ? 1 : 0));
    for (const m of marks) {
      const re = new RegExp(m + '(?!\\d)');
      assert.ok(re.test(small) || !re.test(big), `${m} kept in text mode: ${JSON.stringify(obj).slice(0, 300)}`);
    }
  }
});

test('scrub limits (re-review 3): crafted nesting and long names stay linear', () => {
  const pad = 'p'.repeat(MAX_JSON_PARSE_CHARS + 50);
  const time = (f) => { const t0 = performance.now(); const r = f(); return [performance.now() - t0, r]; };
  for (const [open, close] of [['"code":{', '}'], ['"masked":[{', '}]']]) {
    const d = 80_000;
    const [ms, out] = time(() => scrubText(`{"pad":"${pad}",${open.repeat(d)}"token":"TOK9"${close.repeat(d)}}`));
    assert.ok(ms < 1000, `${open} x${d}: ${ms} ms`);
    assert.ok(!out.includes('TOK9'));
  }
  const camel = 'aB'.repeat(500_000);
  for (const [label, f] of [
    ['isSecretKeyName', () => isSecretKeyName(camel)],
    ['text mode', () => scrubText(`{"pad":"${pad}","${camel}":1}`)],
    ['parsed path', () => scrubValue({ [camel]: 1 })],
  ]) { const [ms] = time(f); assert.ok(ms < 1000, `${label}: ${ms} ms`); }
  // Still caught: a long run of letters ending in a credential word, and joined shapes at the end of a long name.
  assert.equal(isSecretKeyName('a'.repeat(1_000_000) + 'password'), true);
  assert.equal(isSecretKeyName('aB'.repeat(10_000) + 'Door_Pin'), true);
  assert.equal(isSecretKeyName('aB'.repeat(10_000) + 'SmartLockPasswords'), true);
});

test('scrub limits (re-review 4): names are looked for between values only, in linear time', () => {
  const time = (f) => { const t0 = performance.now(); const r = f(); return [performance.now() - t0, r]; };
  // An HTML email body (escaped quotes) in a JSON file over 1 MB.
  const html = '<p class="x">Hello <a href="https://e.x/page">link</a></p>\n'.repeat(Math.ceil(1_000_000 / 60)).slice(0, 1_000_000);
  const mail = JSON.stringify({ id: 1, subject: 'Re: hi', body: html, password: 'PW7', other: 'pad'.repeat(400_000) });
  const [ms1, out1] = time(() => scrubText(mail));
  assert.ok(ms1 < 1000, `html in json: ${ms1} ms`);
  assert.ok(!out1.includes('PW7') && out1.includes('<a href=\\"https://e.x/page\\">'));
  // Crafted: \"a\": over and over, inside a value and as bare text.
  for (const s of [`{"pad":"${'p'.repeat(MAX_JSON_PARSE_CHARS + 50)}","v":"${'\\"a\\":'.repeat(160_000)}"}`, '\\"a\\":'.repeat(160_000)]) {
    const [ms] = time(() => scrubText(s));
    assert.ok(ms < 1000, `crafted ${s.length}: ${ms} ms`);
  }
  // A name over any fixed bound is still read and judged.
  const long = `{"pad":"${'p'.repeat(MAX_JSON_PARSE_CHARS + 50)}","${'a'.repeat(300_000)}password":"PW8"}`;
  assert.ok(!scrubText(long).includes('PW8'));
});

test('scrub limits (re-review 5): a JSON lexer, strings in lists skipped; embedded JSON; non-strict JSON; caps', async () => {
  const { keyWords } = await import('../../functions/_lib/mcpAccess.ts');
  const pad = 'p'.repeat(MAX_JSON_PARSE_CHARS + 50);
  const big = (s) => s[0] === '{' ? `{"pad":"${pad}",${s.slice(1)}` : `["${pad}",${s.slice(1)}`;
  const cases = [
    '["a", ":", {"password":"SECRET1"}]',
    '{"x":["", ":"],"password":"SECRET1"}',
    '{"data":"{\\"password\\":\\"SECRET1\\"}"}',
    JSON.stringify({ d: JSON.stringify({ e: JSON.stringify({ password: 'SECRET1' }) }) }),
    '{"code":"{\\"token\\":\\"SECRET1\\"}"}',
    '["{\\"apiKey\\":\\"SECRET1\\"}"]',
    '{"a":1,\\"password":"SECRET1"}',
  ];
  for (const c of cases) {
    assert.ok(!scrubText(c).includes('SECRET1'), `small: ${c}`);
    assert.ok(!scrubText(big(c)).includes('SECRET1'), `over 1 MB: ${c}`);
  }
  // Under 1 MB but not strict JSON: NDJSON, a trailing comma, a comment.
  for (const c of ['{"a":1}\n{"password":"SECRET1"}', '{"a":1,"password":"SECRET1",}', '{"a":1, // note\n"password":"SECRET1"}'])
    assert.ok(!scrubText(c).includes('SECRET1'), c);
  // Prose and the embedded JSON's other fields stay.
  assert.equal(scrubText('He said "hello" and "bye": done'), 'He said "hello" and "bye": done');
  assert.deepEqual(JSON.parse(JSON.parse(scrubText('{"data":"{\\"password\\":\\"S\\",\\"n\\":1}"}')).data), { n: 1 });
  // keyWords: linear on capitals, same words as before.
  const t0 = performance.now(); keyWords('A'.repeat(1_000_000)); assert.ok(performance.now() - t0 < 1000);
  assert.deepEqual(keyWords('SSOToken'), ['sso', 'token']);
  assert.deepEqual(keyWords('XMLHttpRequest'), ['xml', 'http', 'request']);
  assert.deepEqual(keyWords('APIKeyHMACSecret'), ['api', 'key', 'hmac', 'secret']);
});

test('scrub limits (re-review 6): first NDJSON line, broken embedded JSON, lone quotes, deep encoding, escaped JSON in prose', () => {
  const enc = (o, n) => { let s = JSON.stringify(o); for (let i = 1; i < n; i++) s = JSON.stringify({ d: s }); return s; };
  const cases = [
    '{"password":"SECRET1"}\n{"b":1}', '[{"token":"SECRET1"}]\n[1]', 'note: {"password":"SECRET1"}\n{"b":1}',
    '{"d":"{\\"password\\":\\"SECRET1\\""}', '{"d":"{\\"password\\":\\"SECRET1\\",}"}',
    '{"d":"{\\"password\\":\\"SECRET1\\"}\\q"}', '{"d":"{\\"password\\":\\"SECRET1\\"}\t"}',
    'Size 5" monitor. Config: {"apiKey":"SECRET1"}', 'Unexpected token " in JSON {"user":"a","password":"SECRET1"}', 'He said "hi. {"password":"SECRET1"}',
    enc({ password: 'SECRET1' }, 4), enc({ password: 'SECRET1' }, 5),
    '{"d":" {\\"password\\":\\"SECRET1\\"}",}', '{"d":"\\n{\\"password\\":\\"SECRET1\\"}"}',
    'log: {\\"password\\":\\"SECRET1\\"}', '{"{\\"password\\":\\"SECRET1\\"}":1}',
  ];
  const pad = 'p'.repeat(MAX_JSON_PARSE_CHARS + 100);
  for (const c of cases) {
    assert.ok(!scrubText(c).includes('SECRET1'), `small: ${c}`);
    assert.ok(!scrubText(`${c}\n${pad}`).includes('SECRET1'), `over 1 MB: ${c}`);
  }
  // Names about a credential are not credentials; formatting is kept when nothing is removed.
  assert.deepEqual(scrubValue({ passwordPolicy: 3, tokenCount: 2, tokenExpiresAt: '2026-12-01T10:00:00Z', passwordUpdatedAt: null, hasPassword: true }),
    { passwordPolicy: 3, tokenCount: 2, tokenExpiresAt: '2026-12-01T10:00:00Z', passwordUpdatedAt: null, hasPassword: true });
  for (const c of ['{"a": 1,\n  "b": 2}\n', 'notes\n{"a":1}\n', '{"a":1}\n{"b":2}\n', 'Size 5" monitor, 3" legs, {"name":"x"}']) assert.equal(scrubText(c), c);
});

test('scrub limits (re-review 7): duplicate keys, JSON in prose strings, about-names by value, prose kept, key=value lines', () => {
  const pad = 'p'.repeat(MAX_JSON_PARSE_CHARS + 100);
  const leaks = [
    '{"user":{"password":"SECRET1"},"user":{"name":"a"}}', '{"url":"https://x.com/reset?token=SECRET1","url":"https://example.com"}',
    '{"payload":"{\\"user\\":{\\"token\\":\\"SECRET1\\"},\\"user\\":{}}"}',
    '{"log":"request body {\\"password\\":\\"SECRET1\\"}"}', '{"note":"Size 5\\" monitor. Config: {\\"apiKey\\":\\"SECRET1\\"}"}', '{"log":"body: {\\"password\\":\\"SECRET1\\","}',
    '{"passcodeSet":["SECRET1"]}', '{"accessCodeSet":"SECRET1"}', '{"tokenSet":{"value":"SECRET1"}}', '{"secretType":"SECRET1"}', '{"apiKeyType":"SECRET1"}',
    '{"secret_date":"SECRET1"}', '{"wifi_password_at":"SECRET1"}', '{"is_token":"SECRET1"}', '{"doorPinRequired":"SECRET1"}', '{"passwordChanged":"SECRET1"}',
    `Size 5" x {"${'a'.repeat(300)}password":"SECRET1"}`, 'Size 5" x {"password"&#58;"SECRET1"}', 'Size 5" x {"password"：:"SECRET1"}'.replace('：:', '：'),
    'host: db\npassword: SECRET1\nport: 5432', 'DB_PASSWORD=SECRET1',
  ];
  for (const c of leaks) {
    assert.ok(!scrubText(c).includes('SECRET1'), `small: ${c}`);
    assert.ok(!scrubText(`${c}\n${pad}`).includes('SECRET1'), `over 1 MB: ${c}`);
  }
  // Prose that only mentions a credential name is kept whole, at both sizes.
  for (const c of ['TV 55" mount. API "token": rotated by IT']) {
    assert.equal(scrubText(c), c);
    assert.equal(scrubText(`${c}\n${pad}`), `${c}\n${pad}`);
  }
  const list = JSON.stringify(Array.from({ length: 30000 }, (_, i) => i === 7 ? { error: 'field "password": required' } : { id: i, n: 'row of the list' }));
  assert.ok(list.length > MAX_JSON_PARSE_CHARS);
  // Not withheld whole: the list comes back, only the word after the quoted name goes (a non-JSON value).
  const listOut = JSON.parse(scrubText(list));
  assert.equal(listOut.length, 30000);
  assert.equal(listOut[7].error, 'field "password": null');
  // A key=value line keeps its name; only the value goes.
  assert.equal(scrubText('host: db\npassword: SECRET1\nport: 5432'), 'host: db\npassword: (withheld)\nport: 5432');
});

test('scrub limits (re-review 8): quoted names after lone quotes, non-JSON values, numbers to a delimiter, credential lines', () => {
  const pad = 'p'.repeat(MAX_JSON_PARSE_CHARS + 100);
  const leaks = [
    'Sofa 5" gap "password": "SECRET1"', 'Bed 60" wide (payload "apiKey":"SECRET1")', 'Sofa 5" gap; "password": "SECRET1"', 'Bed 60" wide; payload: "apiKey": "SECRET1", "x": 1',
    'body="password": "SECRET1"', `{note:'Sofa 5" gap. body \\"password\\": \\"SECRET1\\"'}`,
    '{"password": SECRET1}', 'body {"password": SECRET1, "a":1}', `{"password": 'SECRET1'}`, '{"password": `SECRET1`}', '{"pin": +SECRET1}',
    JSON.stringify({ log: '{"password": SECRET1}' }), JSON.stringify({ log: 'body {"password": SECRET1, "a":1}' }),
    '{"pinCode": 0xSECRET1}', '{"tokenType": 1SECRET1}', JSON.stringify({ note: 'Password: SECRET1' }),
    'PIN: SECRET1', '* Password: SECRET1', '> PIN: SECRET1', '• Door code: SECRET1', 'Re: password: SECRET1',
    'Wi-Fi password: SECRET1', 'door pin: SECRET1', '密码: SECRET1', '密碼：SECRET1', 'PIN码: SECRET1', 'Kata laluan: SECRET1', 'Kod pintu: SECRET1',
  ];
  for (const c of leaks) {
    assert.ok(!scrubText(c).includes('SECRET1'), `small: ${c}`);
    assert.ok(!scrubText(`${c}\n${pad}`).includes('SECRET1'), `over 1 MB: ${c}`);
    assert.ok(!JSON.stringify(scrubValue({ v: c })).includes('SECRET1'), `in a field: ${c}`);
  }
  assert.equal(scrubText('{"pinCode": 0x1F2E}'), '{"pinCode": null}');
  for (const c of ['Password: must be changed', 'PIN: please collect at counter', 'OTP: sent to customer phone', 'Credential fields removed: x.']) {
    assert.equal(scrubText(c), c);
    assert.equal(scrubText(`${c}\n${pad}`), `${c}\n${pad}`);
  }
});

test('scrub limits (re-review 9): word passphrases, raw label strings, long values, guest-message labels', () => {
  const pad = 'p'.repeat(MAX_JSON_PARSE_CHARS + 100);
  const secret = /SECRET1|correct horse battery staple|sunflower garden villa/;
  const leaks = [
    'Password: correct horse battery staple', 'Wi-Fi password: sunflower garden villa', '{"password": correct horse battery staple}', '{"wifiPassword": sunflower garden villa, "x":1}',
    'Sofa 5" "password": correct horse battery staple', 'Sofa 5" "password": ' + 'lorem ipsum '.repeat(20) + 'SECRET1',
    'Password for Wi-Fi: SECRET1', 'The Wi-Fi password for unit 12: SECRET1', 'Door code is: SECRET1', '1. Password: SECRET1', '2) PIN: SECRET1',
    '<b>Password:</b> SECRET1', '<strong>Door code</strong>: SECRET1', '**Password:** SECRET1', 'WiFi密码: SECRET1', '新密码：SECRET1', 'Kata laluan WiFi: SECRET1', 'Kod pintu utama: SECRET1',
  ];
  for (const c of leaks) {
    assert.ok(!secret.test(scrubText(c)), `small: ${c}`);
    assert.ok(!secret.test(scrubText(`${c}\n${pad}`)), `over 1 MB: ${c}`);
    assert.ok(!secret.test(JSON.stringify(scrubValue({ v: c }))), `in a field: ${c}`);
  }
  assert.equal(scrubText('**Password:** hunter2'), '**Password:** (withheld)');
  for (const c of ['He said "File: C:\\Users\\x" again', 'log "Path: C:\\temp\\a.txt" done', 'Password: must be changed', 'PIN: please collect at counter', 'Map pin: Lot 5']) {
    assert.equal(scrubText(c), c);
    assert.equal(scrubText(`${c}\n${pad}`), `${c}\n${pad}`);
  }
  const t0 = performance.now();
  const big = scrubValue({ n: 'Password: ' + 'ab '.repeat(2_700_000) });
  assert.ok(performance.now() - t0 < 1000);
  assert.equal(big.n, 'Password: (withheld)');
});

test('scrub labels (follow-up to #1719): escaped line breaks, a tighter prose rule, labels mid-line and in more shapes', () => {
  const pad = 'p'.repeat(MAX_JSON_PARSE_CHARS + 100);
  const V = /hunter2|SECRET1|4455|meet me at the pier|love to travel|welcome to sunflower|rumah di pier/;
  const leaks = [
    'x "Note: C:\\x\\nPassword: hunter2" y',
    'Password: meet me at the pier', 'Wi-Fi password: love to travel', 'PIN: welcome to sunflower', 'Kata laluan: rumah di pier',
    'Here is the guest Wi-Fi password: hunter2', 'SSID: Villa, Password: hunter2', 'WiFi name: Villa / pass: hunter2', 'a | Password: hunter2', 'x; PIN: SECRET1',
    'Password (Wi-Fi): hunter2', 'Wi-Fi/Door code: SECRET1', 'Guest & staff password: hunter2', '`password`: hunter2', '2nd password: hunter2', '<p>Password: hunter2', '- [ ] Password: hunter2',
    'Re: Fwd: Re: Password: hunter2', '\u3000Password\u3000: hunter2', 'WiFi 密码：hunter2', '房门PIN: 4455', 'Kata-laluan: hunter2', 'Pass: hunter2', 'Passcode 4455', 'Contraseña: hunter2',
  ];
  for (const c of leaks) {
    assert.ok(!V.test(scrubText(c)), `small: ${c}`);
    assert.ok(!V.test(scrubText(`${c}\n${pad}`)), `over 1 MB: ${c}`);
    assert.ok(!V.test(JSON.stringify(scrubValue({ v: c }))), `in a field: ${c}`);
    assert.ok(!V.test(scrubText(`${JSON.stringify({ note: c })}\n${pad}`)), `in a field over 1 MB: ${c}`);
  }
  for (const c of ['Password: please collect at counter', 'Password: must be at least eight characters', 'OTP: sent to customer phone', 'TV 55" mount. API "token": rotated by IT',
    'Credential fields removed: x.', 'Map pin: Lot 5', 'He said "File: C:\\Users\\x" again', 'SSID: Villa, Checkout: 11am', 'Password is required']) {
    assert.equal(scrubText(c), c);
    assert.equal(scrubText(`${c}\n${pad}`), `${c}\n${pad}`);
  }
});

const PAD_1755 = 'p'.repeat(MAX_JSON_PARSE_CHARS + 100);
test('#1755 review 1: label separators are not word characters, so a failed label try is linear', () => {
  // Separators are not word characters: a failed label try is linear (a&a&... doubled per extra &).
  for (const sep of ['&', '/', ' & ', ',', '.']) {
    const x = ('a' + sep).repeat(Math.ceil(10_000 / (sep.length + 1))) + ' ' + 'zz '.repeat(20) + '\nb: x';
    const t0 = performance.now();
    assert.equal(scrubText(x), x);
    assert.ok(performance.now() - t0 < 1000, `slow with ${JSON.stringify(sep)}`);
  }
});

test('#1755 review 2: a label inside a JSON string withholds up to its closing quote, not the rest of the line', () => {
  const pad = PAD_1755;
  // A label inside a JSON string withholds up to the string's closing quote, not to the end of the line.
  const row = '{"note":"Guest, PIN: 1234 at door","unit":"A-1","amount":20}';
  for (const out of [scrubText(`${row}\n${pad}`), scrubText(`${row} ${pad}`)]) {
    assert.ok(out.startsWith('{"note":"Guest, PIN: (withheld)","unit":"A-1","amount":20}'), out.slice(0, 80));
  }
  assert.equal(scrubText(`${row}\n${row}`), `{"note":"Guest, PIN: (withheld)","unit":"A-1","amount":20}\n{"note":"Guest, PIN: (withheld)","unit":"A-1","amount":20}`);
  const rows = Array.from({ length: 9000 }, (_, i) => ({ id: i, note: i === 5 ? 'Guest, PIN: zk91q at door' : 'x'.repeat(120) }));
  const big = scrubText(JSON.stringify(rows));
  assert.ok(big.length > MAX_JSON_PARSE_CHARS && !big.includes('zk91q'));
  assert.deepEqual(JSON.parse(big).map((r) => r.id), rows.map((r) => r.id));
  // In prose a quote does not end a value (see the re-review test below): only a string opened after { [ , : and
  // closed before } ] , : or the end of the line does.
  for (const c of ['x "Note: C:\\x\\nPassword: hunter2" y', `x "Note: C:\\x\\nPassword: hunter2" y\n${pad}`]) assert.ok(!scrubText(c).includes('hunter2'));
  assert.equal(scrubText('["Note: C:\\\\x\\nPassword: hunter2", "y"]'), '["Note: C:\\\\x\\nPassword: (withheld)","y"]');
  assert.equal(scrubText('Password: (withheld) by policy\nPIN: (withheld)'), 'Password: (withheld) by policy\nPIN: (withheld)');
});

test('#1755 review 3-4: a value ends before the next label, nouns after a credential word, codes right after a no-colon label', () => {
  const pad = PAD_1755;
  // A withheld value ends at , ; | / before another label; a credential word before another noun is not a label.
  const kept = [
    ['Check-in: 3pm, Door code: 4455, Checkout: 11am, Parking: B2', 'Check-in: 3pm, Door code: (withheld), Checkout: 11am, Parking: B2'],
    ['Wifi: Villa / Password: hunter2 | Parking: B2', 'Wifi: Villa / Password: (withheld) | Parking: B2'],
    ['Password: abc,def', 'Password: (withheld)'], ['Password: abc, def; ghi', 'Password: (withheld)'],
    ['Item: Door lock, PIN pad, qty: 2, price: RM120', null], ['Password policy: must be at least twelve characters', null],
    ['Password reset: RM50', null], ['Password reset: hunter2', 'Password reset: (withheld)'],
    // A no-colon code comes right after the label and looks like one.
    ['Kata laluan 2024 baharu', null], ['pass 1st floor gate', null], ['Passcode 4455 for the door', 'Passcode (withheld) for the door'], ['Password is abc123', 'Password is (withheld)'],
  ];
  for (const [c, want] of kept) {
    assert.equal(scrubText(c), want ?? c);
    assert.equal(scrubText(`${c}\n${pad}`), `${want ?? c}\n${pad}`);
    assert.equal(scrubValue({ v: c }).v, want ?? c);
  }
});

test('#1755 re-review: a word after a credential label keeps only prose, dates, yes / no or money; bare numbers only for counts; quotes in prose', () => {
  const pad = PAD_1755;
  const V = /4455|hunter2|tide88|sunflower|SECRET|nter2/;
  const leaks = ['Door code changed to: 4455', 'PIN pad: 4455', 'Password field: hunter2', 'Password manager: hunter2', 'Wi-Fi password policy: tide88',
    'Password hint: sunflower', 'Password reset by: hunter2', 'Password update status: hunter2', 'PIN changed at: 4455', 'PIN changed on: 4455',
    'Door code updated today: 4455', 'New door code (changed): 4455', 'Password changed, new: hunter2', 'PIN updated: 4455', 'PIN changed: 4455',
    'Door code changed: 4455', 'Bed 60" long\nPassword: ab"SECRET', 'He said "hi\nPassword: hu"nter2"', 'Size 5" monitor, Password: ab"SECRET',
    'Password: a,b,c/hunter2: x'];
  for (const c of leaks) {
    assert.ok(!V.test(scrubText(c)), `small: ${c}`);
    assert.ok(!V.test(scrubText(`${c}\n${pad}`).slice(0, 200)), `over 1 MB: ${c}`);
    assert.ok(!V.test(JSON.stringify(scrubValue({ v: c }))), `in a field: ${c}`);
    assert.ok(!V.test(scrubText(`${JSON.stringify({ note: c })}\n${pad}`).slice(0, 200)), `in a field over 1 MB: ${c}`);
  }
  for (const c of ['Item: Door lock, PIN pad, qty: 2, price: RM120', 'Password reset: RM50', 'Password reset fee: RM 35.00', 'Password policy: must be changed every month',
    'PIN length: 6', 'Password attempts: 3', 'Password changed: 2024-05-01', 'Password reset: yes', 'Door code changed by the owner on Monday']) {
    assert.equal(scrubText(c), c);
    assert.equal(scrubText(`${c}\n${pad}`), `${c}\n${pad}`);
  }
});

test('#1755 follow-up: a date keeps no code, written dates, " | " ends a value, hints withheld, RM plus 4-8 digits withheld', () => {
  const pad = PAD_1755;
  const V = /4455|first dog/;
  const leaks = ['Door code changed: 2024-12-15 4455', 'Door code changed: 4455-12-15', 'Door code changed: 2024-13-15', 'Door code changed: 2024-12-15T44:55',
    'Password hint: must be the name of my first dog', 'Password reset: RM 4455', 'Password reset: RM4455'];
  for (const c of leaks) {
    assert.ok(!V.test(scrubText(c)) && scrubText(c).includes('(withheld)'), `small: ${c}`);
    assert.ok(!V.test(scrubText(`${c}\n${pad}`).slice(0, 200)), `over 1 MB: ${c}`);
    assert.ok(!V.test(JSON.stringify(scrubValue({ v: c }))), `in a field: ${c}`);
  }
  // A date-like value of an about-name (a JSON key) is the same rule.
  assert.deepEqual(scrubValue({ pin_changed: '2024-12-15 4455' }), {});
  assert.deepEqual(scrubValue({ pin_changed: '2024-12-15 14:55' }), { pin_changed: '2024-12-15 14:55' });
  for (const c of ['Door code changed: 2024-12-15', 'Door code changed: 2024-12-15 14:55', 'Door code changed: 2024-12-15T14:55:01.123Z', 'Door code changed: 12 Dec',
    'Door code changed: 12 December 2024', 'Door code changed: Dec 12, 2024', 'Password reset: RM 450.00', 'Password reset: RM1,200']) {
    assert.equal(scrubText(c), c);
    assert.equal(scrubText(`${c}\n${pad}`), `${c}\n${pad}`);
  }
  assert.equal(scrubText('Pin pad: 1 | RM 450.00'), 'Pin pad: (withheld) | RM 450.00');
  assert.equal(scrubText('Item | Pin pad: 1 | RM 450.00 | qty 2'), 'Item | Pin pad: (withheld) | RM 450.00 | qty 2');
});
