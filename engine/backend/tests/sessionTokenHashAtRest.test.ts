// A session row holds the token's fingerprint only. A row written before that still signs in and is rewritten on that
// use, so nobody is signed out. Synthetic data on the test D1.
import { env } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { createSession, deleteSession, getUserBySession } from "../src/services/auth";
import { storedTokenKey } from "../src/services/token-hash";
import type { Env } from "../src/types";

let roleId = 0;
let userId = 0;
const testEnv = env as unknown as Env;

beforeEach(async () => {
  const role = await env.DB.prepare(`INSERT INTO roles (name, description, permissions, scope_to_pic) VALUES (?, 'zztest', '["*"]', 0)`)
    .bind(`zztest-hash-${crypto.randomUUID()}`).run();
  roleId = Number(role.meta.last_row_id);
  const user = await env.DB.prepare(`INSERT INTO users (email, name, password_hash, role_id, status, joined_at) VALUES (?, 'ZZTEST', 'unused', ?, 'active', datetime('now'))`)
    .bind(`zztest-${crypto.randomUUID()}@zztest.invalid`, roleId).run();
  userId = Number(user.meta.last_row_id);
});

afterEach(async () => {
  await env.DB.prepare(`DELETE FROM sessions WHERE user_id = ?`).bind(userId).run();
  await env.DB.prepare(`DELETE FROM users WHERE id = ?`).bind(userId).run();
  await env.DB.prepare(`DELETE FROM roles WHERE id = ?`).bind(roleId).run();
});

const rows = async () => (await env.DB.prepare(`SELECT token FROM sessions WHERE user_id = ?`).bind(userId).all<{ token: string }>()).results ?? [];

describe("session tokens are kept as a fingerprint", () => {
  test("a new session's row holds the hash, never the token, and the token signs in", async () => {
    const token = await createSession(testEnv, userId);
    expect((await rows()).map((r) => r.token)).toEqual([await storedTokenKey(token)]);
    expect((await getUserBySession(testEnv, token))?.id).toBe(userId);
  });

  test("only the token itself signs in", async () => {
    const token = await createSession(testEnv, userId);
    expect(await getUserBySession(testEnv, await storedTokenKey(token))).toBeNull();
    expect((await rows()).length).toBe(1);
  });

  test("a row written before the change signs in once and is rewritten to the hash", async () => {
    const legacy = `zztestLegacySession${crypto.randomUUID().replace(/-/g, "")}`;
    await env.DB.prepare(`INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)`)
      .bind(legacy, userId, new Date(Date.now() + 3_600_000).toISOString()).run();
    expect((await getUserBySession(testEnv, legacy))?.id).toBe(userId);
    expect((await rows()).map((r) => r.token)).toEqual([await storedTokenKey(legacy)]);
    expect((await getUserBySession(testEnv, legacy))?.id).toBe(userId);
  });

  test("logout removes the hashed row", async () => {
    const token = await createSession(testEnv, userId);
    await deleteSession(testEnv, token);
    expect(await rows()).toEqual([]);
  });
});
