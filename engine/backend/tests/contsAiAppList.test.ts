// A person sees their own connected AI apps and can disconnect one; never somebody else's. Synthetic data only.
import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import { revokeConnection, userConnections } from "../src/conts/mcp/store";

const raw = new Database(":memory:");
raw.exec(`
CREATE TABLE mcp_oauth_clients (client_id text primary key, client_name text, redirect_uris text);
CREATE TABLE mcp_tokens (id text primary key, user_id integer, client_id text, redirect_uri text, created_at text, refresh_expires_at text, revoked_at text);
INSERT INTO mcp_oauth_clients VALUES ('c1', 'ZZTEST app', '[]');
INSERT INTO mcp_tokens VALUES ('mine', 1, 'c1', NULL, '2026-01-02', '2999-01-01', NULL);
INSERT INTO mcp_tokens VALUES ('expired', 1, 'c1', NULL, '2026-01-01', '2000-01-01', NULL);
INSERT INTO mcp_tokens VALUES ('theirs', 2, 'c1', NULL, '2026-01-02', '2999-01-01', NULL);
`);
const db = {
  prepare(sql: string) {
    const st = raw.prepare(sql);
    return {
      bind: (...v: unknown[]) => ({
        first: async () => st.get(...(v as never[])) ?? null,
        run: async () => st.run(...(v as never[])),
        all: async () => ({ results: st.all(...(v as never[])) }),
      }),
    };
  },
} as never;

describe("a person's connected AI apps", () => {
  it("lists only their own live connections and disconnects only their own", async () => {
    expect((await userConnections(db, 1)).map((x) => x.id)).toEqual(["mine"]);
    expect(await revokeConnection(db, 1, "theirs")).toBe(false);
    expect((await userConnections(db, 2)).map((x) => x.id)).toEqual(["theirs"]);
    expect(await revokeConnection(db, 1, "mine")).toBe(true);
    expect(await userConnections(db, 1)).toEqual([]);
  });
});
