import { type Env, one } from './db';
import type { Session } from './auth';
import { mayUseScmEngine } from './scmEngine';

const b64url = (bytes: ArrayBuffer | Uint8Array) =>
  btoa(String.fromCharCode(...new Uint8Array(bytes as ArrayBuffer))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

/** A one-minute statement, in the sign-on's shape, that this person's access has ended here. Marked `aud: 'end-access'`
 *  so it can never be taken as a sign-on (engine/backend/src/conts/sso.ts refuses any statement with an `aud`). */
export const endAccessStatement = (secret: string, email: string, now = Date.now()) =>
  statement(secret, { aud: 'end-access', email }, now);

async function statement(secret: string, claims: Record<string, string>, now: number): Promise<string> {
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
    const res = await fetch(`${env.SCM_ENGINE_API.replace(/\/+$/, '')}/api/conts-sso/end`, {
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
    const res = await fetch(`${env.SCM_ENGINE_API.replace(/\/+$/, '')}/api/conts-sso/rename`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ statement: signed }), signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) console.warn(`[engine] renaming the supply chain account for user ${userId} was refused (${res.status})`);
  } catch (e) {
    console.warn(`[engine] renaming the supply chain account for user ${userId} failed:`, e);
  }
}
