// GET /health says only that the Worker is up and which commit it runs; what the database key is sits behind the admin
// permission. Through the real Worker app with no database bound.
import { describe, expect, it } from "vitest";
import { app } from "../src/index";

const FAKE_KEY_PAYLOAD = Buffer.from(JSON.stringify({ role: "service_role", ref: "zztestprojectref" })).toString("base64url");
const env = {
  SUPABASE_URL: "https://zztestprojectref.supabase.invalid",
  SUPABASE_SERVICE_ROLE_KEY: `zztest.${FAKE_KEY_PAYLOAD}.zztest`,
} as never;

describe("the public health check names nothing about the database", () => {
  it("answers ok and the commit only", async () => {
    const res = await app.request("/health", {}, env);
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.ok).toBe(true);
    expect(Object.keys(body).sort()).toEqual(["ok", "sha"]);
    expect(JSON.stringify(body)).not.toContain("zztestprojectref");
    expect(JSON.stringify(body)).not.toContain("service_role");
  });

  it("the key's role and project sit behind the wildcard permission", async () => {
    const res = await app.request("/api/admin/health/rest-key", {}, env);
    expect(res.status).toBe(401);
  });
});
