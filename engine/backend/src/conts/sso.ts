// Conts only (not part of Houzs's code): single sign-on from Property OS.
//
// Property OS already knows who is signed in. Its server asks this endpoint for an engine session on that
// person's behalf, proving the request is its own with an HMAC over a short-lived assertion. The browser
// never sees the shared secret, and nobody types a second password. The person's engine account is found
// by email and created on first use, so staff are managed in one place: Property OS.
import { Hono } from "hono";
import type { Env } from "../types";
import { createSession, mintSessionPass } from "../services/auth";
import { ssoAudit } from "./sso-account";
import { bustUserSessions } from "../services/sessionCache";
import { revokeUser } from "../services/session-revocation";
import { type ContsAccess, LEDGER_AREA, MAIL_AREA, parseContsAccess, isFullEverywhere, hasAnyAccess, contsPermissions, contsRoleName, saveContsRoleAccess } from "./access";
import { ledgerPermissions } from "./ledger-access";
import { provisionPersonalMailbox } from "../lib/mail-provision";
import { createStepTimer, serverTimingHeader } from "../scm/lib/step-timer";
import { CONTS_ACCESS_ENDED, CONTS_SSO_SOURCE, SSO_ONE_READ_TTL_SECONDS, SSO_SESSION_TTL_SECONDS, endContsAccess, endContsSessions, isContsSsoAccount, isSessionRef, markSession, renameContsAccount } from "./sso-account";

/** Mail Center opens for View / Edit / Full on Mail, and for Full everywhere (the "*" role). */
export const mayUseMailCenter = (access: ContsAccess) => (access[MAIL_AREA] ?? "none") !== "none" || isFullEverywhere(access);

type ContsEnv = Env & { CONTS_SSO_SECRET?: string };
/** A statement signed by Property OS. `purpose` marks one made for something other than sign-on (the Dream Crafter AI
 *  Connector's Allow screen and its hourly re-check, conts/mcp/): such a statement never signs anyone in. */
export interface Assertion { email: string; name: string; role: string; exp: number; access?: unknown; purpose?: unknown; aud?: unknown; request?: unknown; allowed?: unknown; refusal?: unknown; new_email?: unknown; jti?: unknown; session?: unknown; people?: unknown }

const MAX_AGE_MS = 60_000;
const b64url = (bytes: ArrayBuffer | Uint8Array) =>
  btoa(String.fromCharCode(...new Uint8Array(bytes as ArrayBuffer))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const fromB64url = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));

export async function verifyAssertion(secret: string, token: string): Promise<Assertion | null> {
  const [body, sig] = token.split(".");
  if (!body || !sig) return null;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
  let ok = false;
  try { ok = await crypto.subtle.verify("HMAC", key, fromB64url(sig), new TextEncoder().encode(body)); } catch { return null; }
  if (!ok) return null;
  try {
    const a = JSON.parse(new TextDecoder().decode(fromB64url(body))) as Assertion;
    if (!a.email || typeof a.exp !== "number" || a.exp < Date.now() || a.exp > Date.now() + MAX_AGE_MS) return null;
    return a;
  } catch { return null; }
}

/** A statement that carries an id (`jti`) is taken once; one without is taken as before (Property OS does not send one
 *  yet). Remembered in KV for twice the statement's minute. With no KV, or a KV error, the statement is taken: its
 *  minute still limits it. */
export async function takeStatementOnce(env: Env, a: Assertion): Promise<boolean> {
  if (a.jti === undefined) return true;
  if (typeof a.jti !== "string" || a.jti.length < 16 || a.jti.length > 128) return false;
  const kv = env.SESSION_CACHE;
  if (!kv) return true;
  const key = `sso-jti:${a.jti}`;
  try {
    if (await kv.get(key)) return false;
    await kv.put(key, "1", { expirationTtl: Math.ceil((2 * MAX_AGE_MS) / 1000) });
  } catch (e) {
    console.warn("[conts-sso] statement replay check unavailable", e);
  }
  return true;
}

/** The engine role for a Property OS account. Full in every area gets the full-access role, as before the
 *  Permissions chart existed; anything less gets an engine role named after a fingerprint of its access levels
 *  ("Conts: staff 3f9a1b2c"), so people with the same access share a role and people with different access never
 *  do. Access is per department, position and person now, so a role named after the Conts role alone would have
 *  its keys rewritten by whoever signed on last. Field roles and owners never reach here: Property OS refuses
 *  them, and they are refused again below. */
const OFFICE = new Set(["management", "finance_admin", "operations_manager", "operations_staff"]);

/** The first 8 hex characters of a SHA-256 over the levels, area names sorted so the order they arrive in
 *  never matters. */
export async function accessFingerprint(access: ContsAccess): Promise<string> {
  const text = JSON.stringify(Object.keys(access).sort().map((k) => [k, access[k]]));
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest).slice(0, 4)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Writes a Conts role's permission keys, creating the role the first time. */
async function upsertRole(env: Env, name: string, description: string, permissions: string): Promise<{ id: number | null; isNew: boolean }> {
  const found = await env.DB.prepare(`SELECT id, permissions FROM roles WHERE name = ?`).bind(name).first<{ id: number; permissions: string }>();
  if (!found) {
    await env.DB.prepare(`INSERT INTO roles (name, description, permissions, is_system, scope_to_pic) VALUES (?, ?, ?, 0, 0)`)
      .bind(name, description, permissions).run();
  } else if (found.permissions !== permissions) {
    await env.DB.prepare(`UPDATE roles SET permissions = ? WHERE id = ?`).bind(permissions, found.id).run();
    // A signed pass carries the role's rights until it runs out, so everyone holding the role has theirs voided.
    await ssoAudit(env, "role.permissions_update", "role", found.id, `Property OS sign-on rewrote the rights of role ${name}`, { before: found.permissions, after: permissions });
    const holders = await env.DB.prepare(`SELECT id FROM users WHERE role_id = ?`).bind(found.id).all<{ id: number }>();
    const now = Date.now();
    for (const h of holders.results) await revokeUser(env, Number(h.id), now);
  }
  if (found) return { id: found.id, isNew: false };
  const created = await env.DB.prepare(`SELECT id FROM roles WHERE name = ?`).bind(name).first<{ id: number }>();
  await ssoAudit(env, "role.create", "role", created?.id ?? null, `Property OS sign-on made role ${name}`, { after: permissions });
  return { id: created?.id ?? null, isNew: true };
}

export async function roleIdFor(
  env: Env,
  contsRole: string,
  access: ContsAccess,
  deferWrite?: (write: () => Promise<unknown>) => void,
): Promise<number | null> {
  if (!OFFICE.has(contsRole) || !hasAnyAccess(access)) return null;
  if (isFullEverywhere(access)) {
    // The Conts ledger roles below hold "*" too; the full-access role is the one that is not one of them.
    const full = () => env.DB.prepare(`SELECT id FROM roles WHERE permissions LIKE '%"*"%' AND name NOT LIKE 'Conts: %' ORDER BY id LIMIT 1`).first<{ id: number }>();
    let r = await full();
    if (!r) {
      // A new instance has no roles at all (production's first sign-on was refused for this, 8 Oct 2026):
      // the full-access role is made here, named as Houzs names it.
      await env.DB.prepare(`INSERT INTO roles (name, description, permissions, is_system, scope_to_pic) VALUES (?, ?, ?, 1, 0)`)
        .bind("Owner", "Full access, for accounts with Full in every area of Property OS", JSON.stringify(["*"])).run();
      r = await full();
      await ssoAudit(env, "role.create", "role", r?.id ?? null, "Property OS sign-on made the full-access role Owner", { after: ["*"] });
    }
    const ledger = access[LEDGER_AREA] ?? "none";
    if (!r || ledger === "none") return r?.id ?? null;
    // Full everywhere with the Ledger: the full-access role's own keys plus the ledger's, one role per
    // ledger level so two people at different levels never rewrite one shared role.
    const base = await env.DB.prepare(`SELECT permissions FROM roles WHERE id = ?`).bind(r.id).first<{ permissions: string }>();
    let keys: string[] = [];
    try { keys = JSON.parse(base?.permissions ?? "[]") as string[]; } catch { keys = []; }
    if (!keys.includes("*")) keys = ["*", ...keys];
    const permissions = JSON.stringify([...new Set([...keys, ...ledgerPermissions(ledger)])]);
    return (await upsertRole(env, contsRoleName(`full + ledger ${ledger}`), "Full access plus the ledger, set from the Permissions chart in Property OS", permissions)).id;
  }
  const name = contsRoleName(`staff ${await accessFingerprint(access)}`);
  const permissions = JSON.stringify(contsPermissions(access));
  const role = await upsertRole(env, name, "Set from the Permissions chart in Property OS", permissions);
  if (role.isNew || !deferWrite) await saveContsRoleAccess(env, name, access);
  else deferWrite(() => saveContsRoleAccess(env, name, access));
  return role.id;
}

/** The person's role here becomes `roleId`: their signed passes are void and the cached copy goes, so a screen already
 *  open has the new rights at its next request. Their sessions stay. */
async function moveToRole(env: Env, user: { id: number; role_id: number }, roleId: number, email: string, contsRole: string): Promise<void> {
  await env.DB.prepare(`UPDATE users SET role_id = ? WHERE id = ?`).bind(roleId, user.id).run();
  await bustUserSessions(env, user.id);
  await ssoAudit(env, "user.role_change", "user", user.id, `Property OS moved ${email} to another role`, { before: { role_id: user.role_id }, after: { role_id: roleId }, conts_role: contsRole });
}

/** What Property OS says these people may open now. Only accounts it owns that are switched on; nobody is signed on or
 *  made here. A person whose levels open nothing has their access ended. Returns how many changed. */
export async function applyRights(env: Env, people: unknown): Promise<number> {
  const roles = new Map<string, number | null>();
  let changed = 0;
  for (const p of Array.isArray(people) ? (people as ({ email?: unknown; role?: unknown; access?: unknown } | null)[]) : []) {
    const access = parseContsAccess(p?.access);
    if (!p || !access || typeof p.email !== "string" || typeof p.role !== "string") continue;
    const email = p.email.toLowerCase().trim();
    const user = await env.DB.prepare(`SELECT id, status, role_id, sso_source FROM users WHERE email = ?`).bind(email)
      .first<{ id: number; status: string; role_id: number; sso_source: string | null }>();
    if (!user || user.status !== "active" || !isContsSsoAccount(user)) continue;
    const levels = `${p.role} ${await accessFingerprint(access)}`;
    if (!roles.has(levels)) roles.set(levels, await roleIdFor(env, p.role, access));
    const roleId = roles.get(levels) ?? null;
    if (roleId === user.role_id) continue;
    if (roleId) await moveToRole(env, user, roleId, email, p.role);
    else await endContsAccess(env, email);
    changed++;
  }
  return changed;
}

const app = new Hono<{ Bindings: ContsEnv }>();

/** POST /api/conts-sso { assertion } -> { token, session_pass? }. Server to server only. */
export type PreparedAccount = { ok: true; userId: number } | { ok: false; status: 403 | 500; error: string };

/** The engine account for a verified statement: found by email or made, its role set from the levels the statement
 *  carries (a promotion or demotion in Property OS applies here), refused when the role opens nothing or the account
 *  is switched off. Used by the sign-on below and by the Dream Crafter AI Connector (conts/mcp/routes.ts). */
export async function prepareAccount(env: Env, a: Assertion, access: ContsAccess, deferWrite?: (write: () => Promise<unknown>) => void): Promise<PreparedAccount> {
  const email = a.email.toLowerCase().trim();
  const roleId = await roleIdFor(env, a.role, access, deferWrite);
  if (!roleId) return { ok: false, status: 403, error: "This account does not have access to supply chain." };
  type Row = { id: number; status: string; status_reason: string | null; role_id: number; sso_source: string | null };
  const read = () => env.DB.prepare(`SELECT id, status, status_reason, role_id, sso_source FROM users WHERE email = ?`).bind(email).first<Row>();
  let user = await read();
  if (!user) {
    // Made here, so Property OS owns it: no password, no reset link, no invitation ever opens it (DC-02).
    await env.DB.prepare(`INSERT INTO users (email, name, role_id, status, sso_source) VALUES (?, ?, ?, 'active', ?)`).bind(email, a.name || email, roleId, CONTS_SSO_SOURCE).run();
    user = await read();
    await ssoAudit(env, "user.create", "user", user?.id ?? null, `Property OS sign-on made the account ${email}`, { email, role_id: roleId, conts_role: a.role });
  } else {
    // The role follows Property OS: a promotion or demotion there applies here at the next sign-in, if /rights below
    // has not brought it already.
    if (user.role_id !== roleId) await moveToRole(env, user, roleId, email, a.role);
    if (user.status !== "active" && user.status_reason === CONTS_ACCESS_ENDED) {
      // Property OS ended the access earlier (POST /end) and now vouches for the person again: switch it back on.
      // An account switched off in the engine itself has another reason and stays off.
      await env.DB.prepare(`UPDATE users SET status = 'active', status_reason = NULL WHERE id = ? AND status_reason = ?`).bind(user.id, CONTS_ACCESS_ENDED).run();
      await ssoAudit(env, "user.reactivate", "user", user.id, `Property OS sign-on switched ${email} back on`, null);
      user = { ...user, status: "active" };
    } else if (user.status === "invited") {
      // Invited here before they ever signed on: Property OS vouches for them, so the invitation is no longer needed.
      await env.DB.prepare(`UPDATE users SET status = 'active' WHERE id = ? AND status = 'invited'`).bind(user.id).run();
      await env.DB.prepare(`DELETE FROM invitations WHERE email = ? AND accepted_at IS NULL`).bind(email).run();
      await ssoAudit(env, "user.activate", "user", user.id, `Property OS sign-on activated the invited account ${email}`, null);
      user = { ...user, status: "active" };
    }
  }
  if (!user) return { ok: false, status: 500, error: "The account could not be prepared." };
  if (user.status !== "active") return { ok: false, status: 403, error: "Account is disabled" };
  if (user.sso_source !== CONTS_SSO_SOURCE) {
    // An account made before the mark, or by an invitation, has now signed on through Property OS: from here on
    // Property OS owns it too, so its access ends when Property OS ends it. Only once the sign-on succeeds: a refused
    // attempt (an account switched off here) leaves the account as it was.
    await env.DB.prepare(`UPDATE users SET sso_source = ? WHERE id = ?`).bind(CONTS_SSO_SOURCE, user.id).run();
  }
  return { ok: true, userId: user.id };
}

/** POST /api/conts-sso { assertion, once? } -> { token, session_pass? }. Server to server only. `once` asks for a
 *  five-minute session for one server-side call (no signed pass), which Property OS signs out after the call. */
app.post("/", async (c) => {
  const routeTimer = createStepTimer("sso");
  const secret = c.env.CONTS_SSO_SECRET;
  if (!secret || secret.length < 32) return c.json({ error: "Single sign-on is not set up." }, 503);
  const body = await c.req.json<{ assertion?: string; once?: unknown }>().catch(() => null);
  const a = body?.assertion ? await verifyAssertion(secret, body.assertion) : null;
  // A statement made for something else (an AI Connector purpose, or an `aud` such as the end-of-access message
  // below) never signs anyone in.
  if (!a || a.purpose !== undefined || a.aud !== undefined) return c.json({ error: "Sign-in could not be verified." }, 401);
  if (!(await takeStatementOnce(c.env, a))) return c.json({ error: "Sign-in could not be verified." }, 401);
  const once = body?.once === true;

  const access = parseContsAccess(a.access);
  if (!access) return c.json({ error: "Sign-in did not say what this account may open." }, 401);
  routeTimer.lap("verify");
  const writesAfterSignIn: Array<() => Promise<unknown>> = [];
  const prepared = await prepareAccount(c.env, a, access, (write) => writesAfterSignIn.push(write));
  routeTimer.lap("user");
  if (!prepared.ok) return c.json({ error: prepared.error }, prepared.status);
  const userId = prepared.userId;

  /* Bookkeeping: the person should not wait for it. */
  c.executionCtx.waitUntil(c.env.DB.prepare(`UPDATE users SET last_login_at = datetime('now') WHERE id = ?`).bind(userId).run().catch(() => undefined));
  /* Personal mailbox: Houzs gives one at invite / accept-invite; here staff arrive by this sign-on, so it is given
     at the first sign-on with Mail Center, and to anyone with Mail Center who still has none. Best effort, never
     blocks the sign-on. A new address waits on Team, Mailboxes until it is added in Cloudflare Email Routing. */
  if (mayUseMailCenter(access)) {
    c.executionCtx.waitUntil(
      provisionPersonalMailbox(c.env, userId).catch((e) => console.error("[conts-sso] mailbox provisioning failed:", e)),
    );
  }
  // About a day, not the 7 days of a password session: a person Property OS switched off loses it within a day even
  // if the end-of-access message below never arrived (DC-02).
  const token = await createSession(c.env, userId, undefined, once ? SSO_ONE_READ_TTL_SECONDS : SSO_SESSION_TTL_SECONDS);
  // Never a reason to refuse the sign-on: an unmarked session only outlives the sign-out by its own day.
  if (isSessionRef(a.session)) await markSession(c.env, token, a.session).catch((e) => console.error("[conts-sso] marking the session failed:", e));
  routeTimer.lap("session");
  const sessionPass = once ? null : await mintSessionPass(c.env, token, Date.now(), userId);
  routeTimer.lap("pass");
  for (const write of writesAfterSignIn) {
    c.executionCtx.waitUntil(write().catch((saveError) => console.error("[conts-sso] role access save failed:", saveError)));
  }
  c.header("Server-Timing", serverTimingHeader(routeTimer));
  return c.json({ token, ...(sessionPass ? { session_pass: sessionPass } : {}) });
});

/** POST /api/conts-sso/end { statement } -> { ok, found }. Server to server only. Property OS ended this person's
 *  access (switched off, signed out everywhere, password reset, removed): every engine session, signed pass and AI
 *  connector token ends now, and the account stays off until Property OS signs the person on again. The statement is
 *  the sign-on's shape, marked `aud: 'end-access'`, at most a minute old (functions/_lib/engineAccessEnd.ts). */
app.post("/end", async (c) => {
  const secret = c.env.CONTS_SSO_SECRET;
  if (!secret || secret.length < 32) return c.json({ error: "Single sign-on is not set up." }, 503);
  const body = await c.req.json<{ statement?: string }>().catch(() => null);
  const a = body?.statement ? await verifyAssertion(secret, body.statement) : null;
  if (!a || a.aud !== "end-access") return c.json({ error: "The request could not be verified." }, 401);
  if (!(await takeStatementOnce(c.env, a))) return c.json({ error: "The request could not be verified." }, 401);
  const found = await endContsAccess(c.env, a.email);
  return c.json({ ok: true, found });
});

/** POST /api/conts-sso/rights { statement } -> { ok, changed }. Server to server only. Property OS changed what some people
 *  may open (their job, or the Permissions chart): each moves to the role for their levels now, instead of at their next
 *  sign-on. Marked `aud: 'rights'`, with `people: [{ email, role, access }]`. */
app.post("/rights", async (c) => {
  const secret = c.env.CONTS_SSO_SECRET;
  if (!secret || secret.length < 32) return c.json({ error: "Single sign-on is not set up." }, 503);
  const body = await c.req.json<{ statement?: string }>().catch(() => null);
  const a = body?.statement ? await verifyAssertion(secret, body.statement) : null;
  if (!a || a.aud !== "rights" || !Array.isArray(a.people)) return c.json({ error: "The request could not be verified." }, 401);
  if (!(await takeStatementOnce(c.env, a))) return c.json({ error: "The request could not be verified." }, 401);
  return c.json({ ok: true, changed: await applyRights(c.env, a.people) });
});

/** POST /api/conts-sso/sign-out { statement } -> { ok, ended }. Server to server only. The person signed out of Property
 *  OS in one browser: the sessions that browser opened here end with it. Their other devices, AI connector and account
 *  stay. Marked `aud: 'sign-out'`, with the `session` the sign-on carried. */
app.post("/sign-out", async (c) => {
  const secret = c.env.CONTS_SSO_SECRET;
  if (!secret || secret.length < 32) return c.json({ error: "Single sign-on is not set up." }, 503);
  const body = await c.req.json<{ statement?: string }>().catch(() => null);
  const a = body?.statement ? await verifyAssertion(secret, body.statement) : null;
  if (!a || a.aud !== "sign-out" || !isSessionRef(a.session)) return c.json({ error: "The request could not be verified." }, 401);
  if (!(await takeStatementOnce(c.env, a))) return c.json({ error: "The request could not be verified." }, 401);
  return c.json({ ok: true, ended: await endContsSessions(c.env, a.email, a.session) });
});

/** POST /api/conts-sso/rename { statement } -> { ok, result }. Server to server only. Property OS changed this person's
 *  sign-in email: the account here takes the new one, so their records stay with them. Marked `aud: 'rename-account'`. */
app.post("/rename", async (c) => {
  const secret = c.env.CONTS_SSO_SECRET;
  if (!secret || secret.length < 32) return c.json({ error: "Single sign-on is not set up." }, 503);
  const body = await c.req.json<{ statement?: string }>().catch(() => null);
  const a = body?.statement ? await verifyAssertion(secret, body.statement) : null;
  if (!a || a.aud !== "rename-account" || typeof a.new_email !== "string" || !a.new_email.includes("@")) {
    return c.json({ error: "The request could not be verified." }, 401);
  }
  if (!(await takeStatementOnce(c.env, a))) return c.json({ error: "The request could not be verified." }, 401);
  const result = await renameContsAccount(c.env, a.email, a.new_email);
  if (result === "taken") return c.json({ error: "Another account here already uses the new email." }, 409);
  return c.json({ ok: true, result });
});

export default app;
