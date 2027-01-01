import { type Env, one } from './db';
import type { Session } from './auth';
import { levelsOfPeople } from './access';
import { engineLevels, mayUseScmEngine, sessionRef } from './scmEngine';
import { engineFetch } from './systemUpgrade';

const b64url = (bytes: ArrayBuffer | Uint8Array) =>
  btoa(String.fromCharCode(...new Uint8Array(bytes as ArrayBuffer))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

/** A one-minute statement, in the sign-on's shape, that this person's access has ended here. Marked `aud: 'end-access'`
 *  so it can never be taken as a sign-on (engine/backend/src/conts/sso.ts refuses any statement with an `aud`). */
export const endAccessStatement = (secret: string, email: string, now = Date.now()) =>
  statement(secret, { aud: 'end-access', email }, now);

async function statement(secret: string, claims: Record<string, unknown>, now: number): Promise<string> {
  const enc = new TextEncoder();
  const body = b64url(enc.encode(JSON.stringify({ ...claims, exp: now + 45_000 })));
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return `${body}.${b64url(await crypto.subtle.sign('HMAC', key, enc.encode(body)))}`;
}

/** Whether a role ever reaches the engine: mayUseScmEngine's rule (field accounts and owners never do). */
export const roleMayUseEngine = (role: string | null | undefined) => !!role && mayUseScmEngine({ role } as Session);

/** Tells the supply chain engine that this person's access here has ended (switched off, no longer an engine role,
 *  signed out everywhere, temporary password, password reset): the engine ends their sessions, signed passes and AI
 *  connector tokens at once, and keeps the account off until they sign on from here again (security finding DC-02).
 *  Without it an engine session outlived the person's access here by up to 7 days.
 *  Call it AFTER the change has committed, never inside a transaction: it waits on another server. Best effort and
 *  quick: it never fails the change that called it (a refusal is logged), and the engine's sign-on session runs out
 *  within about a day anyway. `who` passes the email and role as they were, for a change that alters them; without it
 *  they are read from the user row. A role that never reaches the engine is skipped. */
export async function endEngineAccess(env: Env, userId: string, who?: { email: string | null; role: string | null } | null): Promise<void> {
  if (!env.SCM_ENGINE_API || !env.SCM_ENGINE_SSO_SECRET) return;
  try {
    const row = who ?? (await one<{ email: string | null; role: string | null }>(env, 'SELECT email, role FROM users WHERE id = ?', userId));
    if (!row?.email || !roleMayUseEngine(row.role)) return;
    const statement = await endAccessStatement(env.SCM_ENGINE_SSO_SECRET, row.email.trim().toLowerCase());
    const res = await engineFetch(`${env.SCM_ENGINE_API.replace(/\/+$/, '')}/api/conts-sso/end`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ statement }), signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) console.warn(`[engine] ending supply chain access for user ${userId} was refused (${res.status})`);
  } catch (e) {
    console.warn(`[engine] ending supply chain access for user ${userId} failed:`, e);
  }
}

/** Tells the engine that this person's sign-in email changed, so it renames their account there. Same rules as
 *  endEngineAccess: after the commit, best effort, only for a role that reaches the engine. */
export async function renameEngineAccount(env: Env, userId: string, who: { email: string; newEmail: string; role: string }): Promise<void> {
  if (!env.SCM_ENGINE_API || !env.SCM_ENGINE_SSO_SECRET || !roleMayUseEngine(who.role)) return;
  try {
    const signed = await statement(env.SCM_ENGINE_SSO_SECRET,
      { aud: 'rename-account', email: who.email.trim().toLowerCase(), new_email: who.newEmail.trim().toLowerCase() }, Date.now());
    const res = await engineFetch(`${env.SCM_ENGINE_API.replace(/\/+$/, '')}/api/conts-sso/rename`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ statement: signed }), signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) console.warn(`[engine] renaming the supply chain account for user ${userId} was refused (${res.status})`);
  } catch (e) {
    console.warn(`[engine] renaming the supply chain account for user ${userId} failed:`, e);
  }
}

const RIGHTS_PER_MESSAGE = 50;

/** Tells the engine what these people may open now, after their job or the Permissions chart changed, so a supply chain
 *  screen already open follows at its next request instead of at their next sign-on. Nobody is signed out. Without
 *  `ids`: every active office account (a chart, department or position change can reach any of them); the engine changes
 *  only the accounts whose rights differ. Same rules as endEngineAccess: after the commit, best effort. */
export async function pushEngineRights(env: Env, ids?: string[]): Promise<void> {
  if (!env.SCM_ENGINE_API || !env.SCM_ENGINE_SSO_SECRET) return;
  try {
    const people = (await levelsOfPeople(env, ids)).filter(p => p.email && roleMayUseEngine(p.role))
      .map(p => ({ email: p.email.trim().toLowerCase(), role: p.role, access: engineLevels(p.levels) }));
    for (let i = 0; i < people.length; i += RIGHTS_PER_MESSAGE) {
      const part = people.slice(i, i + RIGHTS_PER_MESSAGE);
      const signed = await statement(env.SCM_ENGINE_SSO_SECRET, { aud: 'rights', email: part[0].email, people: part }, Date.now());
      const res = await engineFetch(`${env.SCM_ENGINE_API.replace(/\/+$/, '')}/api/conts-sso/rights`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ statement: signed }), signal: AbortSignal.timeout(5000),
      });
      if (!res.ok) console.warn(`[engine] bringing supply chain rights up to date was refused (${res.status})`);
    }
  } catch (e) {
    console.warn('[engine] bringing supply chain rights up to date failed:', e);
  }
}

/** Tells the engine that this browser signed out here: the supply chain sessions it opened end too. The person's other
 *  devices and their AI apps stay. Same rules as endEngineAccess: best effort, only for a role that reaches the engine. */
export async function endEngineSignIn(env: Env, session: Pick<Session, 'userId' | 'email' | 'role' | 'sid'>): Promise<void> {
  if (!env.SCM_ENGINE_API || !env.SCM_ENGINE_SSO_SECRET || !session.sid || !roleMayUseEngine(session.role)) return;
  try {
    const signed = await statement(env.SCM_ENGINE_SSO_SECRET,
      { aud: 'sign-out', email: session.email.trim().toLowerCase(), session: await sessionRef(session.sid) }, Date.now());
    const res = await engineFetch(`${env.SCM_ENGINE_API.replace(/\/+$/, '')}/api/conts-sso/sign-out`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ statement: signed }), signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) console.warn(`[engine] ending the supply chain sign-in of user ${session.userId} was refused (${res.status})`);
  } catch (e) {
    console.warn(`[engine] ending the supply chain sign-in of user ${session.userId} failed:`, e);
  }
}
