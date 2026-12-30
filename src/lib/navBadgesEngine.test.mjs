// node --test src/lib/navBadgesEngine.test.mjs. GET /api/nav/badges feeds the side menu on every screen and once a
// minute per open tab. Its Payment requests count comes from the supply chain engine over HTTP. Pinned:
//   · that call is already on its way while the database counts are read, so the menu waits for the slower of the
//     two and not for both in turn (24 Dec 2026: 584 to 673 ms on production with the call made last);
//   · a role that cannot open the company ledger never asks the engine.
// A stand-in database and engine; synthetic ZZTEST data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

// approvals.ts and fieldAccess.ts use TypeScript that type stripping cannot run (a parameter property). The menu only
// reads two counts from the first and nothing from the second, so stand-ins answer for both.
const APPROVALS_STUB = 'data:text/javascript,' + encodeURIComponent('export async function waitingCount() { return 0; } export async function approvalsEnabled() { return false; }');
const FIELD_STUB = 'data:text/javascript,' + encodeURIComponent('export async function moveLoginToRenovation() {}');
register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, next) {
  if (/\\/approvals(\\.ts)?$/.test(s)) return { url: ${JSON.stringify(APPROVALS_STUB)}, shortCircuit: true };
  if (/\\/fieldAccess(\\.ts)?$/.test(s)) return { url: ${JSON.stringify(FIELD_STUB)}, shortCircuit: true };
  try { return await next(s, c); } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return next(s + '.ts', c); throw e; }
}`));
const { signSession } = await import('../../functions/_lib/auth.ts');
const { onRequestGet } = await import('../../functions/api/nav/badges.ts');

const SESSION_SECRET = 'zztest-session-secret-0123456789abcdef';

async function badges(role) {
  let engineAsked = 0;
  let askedBeforeCountsCame = null;
  const env = {
    SCM_ENGINE_API: 'https://engine.zztest.invalid/',
    SCM_ENGINE_SITE: 'https://site.zztest.invalid/',
    SCM_ENGINE_SSO_SECRET: 'zztest-sso-secret-0123456789abcdef0123456789',
    SESSION_SECRET,
    TX: {
      unsafe: async sql => {
        if (/information_schema\.columns/.test(sql)) return [{ n: 1 }];
        // The menu's main counts: the database takes a moment, as it does over the network.
        if (/AS payouts_pending/.test(sql)) {
          await new Promise(r => setTimeout(r, 20));
          askedBeforeCountsCame = engineAsked > 0;
          return [{ today: 0, cleaning: 0, overdue: 0, maintenance: 0, inbox: 0, statements: 0, payouts_failed: 0, payouts_pending: 0, mail_failed: 0 }];
        }
        return [];
      },
    },
  };
  const token = await signSession(SESSION_SECRET, { userId: 'u-zz', email: 'zztest.person@zztest.invalid', role, fullName: 'ZZTEST Person' }, 1, 1);
  const request = new Request('https://erp.zztest.invalid/api/nav/badges', { headers: { cookie: `tc_session=${token}` } });
  const real = globalThis.fetch;
  globalThis.fetch = async () => { engineAsked++; return new Response('{"count":3}'); };
  let body;
  try { body = await (await onRequestGet({ request, env })).json(); } finally { globalThis.fetch = real; }
  return { body, engineAsked, askedBeforeCountsCame };
}

test('the engine is asked for payment requests while the database counts are still being read', async () => {
  const r = await badges('management');
  assert.equal(r.body.paymentRequests, 3);
  assert.equal(r.engineAsked, 1);
  assert.equal(r.askedBeforeCountsCame, true);
});

test('a role without the company ledger never asks the engine', async () => {
  const r = await badges('operations_staff');
  assert.equal(r.engineAsked, 0);
  assert.equal(r.body.paymentRequests, 0);
});
