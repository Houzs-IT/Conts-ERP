import { env } from "cloudflare:test";
import { describe, expect, test } from "vitest";
import { createSession, mintSessionPass } from "../src/services/auth";
import { verifySessionToken } from "../src/services/session-token";

const SIGNING_ENV = { ...env, SESSION_SIGNING_KEY: "test-signing-secret-of-32-chars!!" };
const MINTED_AT_MS = Date.now();

async function seedSignedOnUser(): Promise<number> {
  const role = await env.DB.prepare(
    `INSERT INTO roles (name, description, permissions, scope_to_pic)
     VALUES (?, 'sso pass test', ?, 0)`,
  )
    .bind(`sso-pass-role-${crypto.randomUUID()}`, JSON.stringify(["scm.view", "scm.so.edit"]))
    .run();
  const user = await env.DB.prepare(
    `INSERT INTO users (email, name, role_id, status) VALUES (?, 'SSO Pass Test', ?, 'active')`,
  )
    .bind(`sso-pass-${crypto.randomUUID()}@test.local`, Number(role.meta.last_row_id))
    .run();
  return Number(user.meta.last_row_id);
}

async function claimsOf(pass: string | null): Promise<Record<string, unknown>> {
  if (!pass) throw new Error("no pass minted");
  const verified = await verifySessionToken(pass, SIGNING_ENV.SESSION_SIGNING_KEY, MINTED_AT_MS);
  if (!verified.ok) throw new Error("pass did not verify");
  return { ...verified.claims };
}

describe("a sign-on pass minted from the session owner's id", () => {
  test("carries the same claims as one read through the session, minus the fingerprint", async () => {
    const userId = await seedSignedOnUser();
    const token = await createSession(env, userId);

    const bySession = await claimsOf(await mintSessionPass(SIGNING_ENV, token, MINTED_AT_MS));
    const byOwner = await claimsOf(await mintSessionPass(SIGNING_ENV, token, MINTED_AT_MS, userId));

    expect(byOwner.fp).toBeNull();
    expect(bySession.fp).toEqual(expect.any(String));
    expect({ ...byOwner, fp: null }).toEqual({ ...bySession, fp: null });
  });

  test("mints nothing for an id with no user", async () => {
    const userId = await seedSignedOnUser();
    const token = await createSession(env, userId);
    expect(await mintSessionPass(SIGNING_ENV, token, MINTED_AT_MS, userId + 1_000_000)).toBeNull();
  });
});
