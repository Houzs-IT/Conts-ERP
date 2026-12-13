// The OAuth doors themselves (/register, /authorize) with the redirect allow-list: Claude's and ChatGPT's https hosts,
// and loopback per RFC 8252 (owner decision, 13 Dec 2026). A stand-in database (in-memory SQLite with 0474/0476's
// columns). Synthetic data only.
import Database from "better-sqlite3";
import { beforeEach, describe, expect, it } from "vitest";
import mcp from "../src/conts/mcp/routes";
import { issueTokens, tokenRedirect } from "../src/conts/mcp/store";

const DDL = `CREATE TABLE mcp_oauth_clients (client_id text primary key, client_name text, redirect_uris text not null, created_at text not null, registered_ip text);
CREATE TABLE mcp_auth_requests (id text primary key, client_id text not null, redirect_uri text not null, state text, code_challenge text not null, expires_at text not null);
CREATE TABLE mcp_tokens (id text primary key, user_id bigint not null, client_id text not null, access_hash text not null, access_expires_at text not null, refresh_hash text not null, refresh_expires_at text not null, created_at text not null, last_used_at text, revoked_at text, redirect_uri text);`;

let raw: Database.Database;
const DB = {
  prepare(sql: string) {
    const st = raw.prepare(sql);
    return {
      bind: (...v: unknown[]) => ({
        first: async () => (st.reader ? st.get(...(v as never[])) : (st.run(...(v as never[])), undefined)) ?? null,
        run: async () => st.run(...(v as never[])),
        all: async () => ({ results: st.all(...(v as never[])) }),
      }),
    };
  },
};
const env = { DB, PUBLIC_APP_URL: "https://portal.zztest.invalid" } as never;

const register = (uris: string[]) =>
  mcp.fetch(new Request("https://erp.zztest.invalid/oauth/register", { method: "POST", headers: { "content-type": "application/json", "cf-connecting-ip": "203.0.113.9" }, body: JSON.stringify({ client_name: "ZZTEST app", redirect_uris: uris }) }), env);
const authorize = (clientId: string, redirect: string) =>
  mcp.fetch(
    new Request(`https://erp.zztest.invalid/oauth/authorize?${new URLSearchParams({ client_id: clientId, redirect_uri: redirect, response_type: "code", code_challenge: "z".repeat(43), code_challenge_method: "S256", state: "s" })}`),
    env,
  );

beforeEach(() => {
  raw = new Database(":memory:");
  raw.exec(DDL);
});

describe("register and authorize: the redirect allow-list", () => {
  it("loopback on random ports is accepted at register and at authorize", async () => {
    for (const host of ["localhost", "127.0.0.1"]) {
      const uri = `http://${host}:${1024 + Math.floor(Math.random() * 60000)}/callback`;
      const r = await register([uri]);
      expect(r.status, uri).toBe(201);
      const { client_id } = (await r.json()) as { client_id: string };
      const a = await authorize(client_id, uri);
      expect(a.status, uri).toBe(302);
    }
  });
  it("Claude's callback is accepted", async () => {
    const r = await register(["https://claude.ai/api/mcp/auth_callback"]);
    expect(r.status).toBe(201);
  });
  it("other hosts and loopback look-alikes are refused at register", async () => {
    for (const u of ["http://example.com:3000/cb", "https://localhost.evil.com/cb", "http://127.0.0.2:4000/cb", "http://[::1]:4000/cb", "http://user@localhost:4000/cb", "http://localhost:4000/cb#x"]) {
      expect((await register([u])).status, u).toBe(400);
    }
  });
  it("a client stored with a redirect outside the list (registered before it) is refused at authorize", async () => {
    raw.prepare("INSERT INTO mcp_oauth_clients (client_id, client_name, redirect_uris, created_at) VALUES (?, ?, ?, ?)").run("mcpc_zztest_old", "ZZTEST", JSON.stringify(["https://evil.zztest.invalid/cb"]), new Date().toISOString());
    const a = await authorize("mcpc_zztest_old", "https://evil.zztest.invalid/cb");
    expect(a.status).toBe(400);
  });
  it("independent review item 6: exact hosts only, a subdomain of Claude's or ChatGPT's host is refused", async () => {
    for (const u of ["https://www.chatgpt.com/connector_platform_oauth_redirect", "https://api.claude.ai/api/mcp/auth_callback", "https://zztest.claude.com/cb"]) {
      expect((await register([u])).status, u).toBe(400);
    }
    expect((await register(["https://chatgpt.com/connector_platform_oauth_redirect"])).status).toBe(201);
  });
  it("a connection remembers the return address it was authorised through (the app is named by that one)", async () => {
    const t = await issueTokens(DB as never, 7, "mcpc_zztest", "http://localhost:4100/callback");
    expect(await tokenRedirect(DB as never, t.tokenId)).toBe("http://localhost:4100/callback");
    const old = await issueTokens(DB as never, 7, "mcpc_zztest");
    expect(await tokenRedirect(DB as never, old.tokenId)).toBeNull();
  });
});
