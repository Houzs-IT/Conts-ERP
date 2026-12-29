import { describe, expect, it, vi } from "vitest";
import { reportChatMessage } from "../src/conts/content-report";

const NOTE = { note: "rude words", user_id: 8, user_name: "Teammate", user_email: "t@x.test", company_id: 1 };

function ctx(row: unknown, input: unknown, vars: Record<string, unknown> = {}, seen: string[] = []) {
  return {
    req: { param: (k: string) => (k === "id" ? "3" : "9"), json: async () => input },
    get: (k: string) => (k === "user" ? { id: 7, email: "Me@x.test" } : vars[k]),
    env: {
      CONTS_SSO_SECRET: "s".repeat(40),
      PUBLIC_APP_URL: "https://erp.example.test",
      DB: { prepare: (sql: string) => (seen.push(sql), { bind: () => ({ first: async () => row }) }) },
    },
    json: (body: unknown, status = 200) => new Response(JSON.stringify(body), { status }),
  };
}

describe("reporting a project chat message", () => {
  it("passes the message and its author on to Property OS", async () => {
    const fetcher = vi.fn(async (_url: string, _init: RequestInit) => new Response("{}"));
    const res = await reportChatMessage(ctx(NOTE, { reason: "rude", about: "person", note: "see" }), fetcher as unknown as typeof fetch);
    expect(res.status).toBe(200);
    const [url, init] = fetcher.mock.calls[0]!;
    expect(url).toBe("https://erp.example.test/api/supply-chain/content-report");
    expect(JSON.parse(String(init.body))).toMatchObject({ ref: "9", about: "person", reason: "rude", note: "see", excerpt: "rude words", authorEmail: "t@x.test" });
  });

  it("refuses a message the reporter cannot see, their own message and an unknown reason", async () => {
    const fetcher = vi.fn() as unknown as typeof fetch;
    expect((await reportChatMessage(ctx(null, { reason: "rude" }), fetcher)).status).toBe(404);
    expect((await reportChatMessage(ctx({ ...NOTE, user_id: 7 }, { reason: "rude" }), fetcher)).status).toBe(400);
    expect((await reportChatMessage(ctx(NOTE, { reason: "nope" }), fetcher)).status).toBe(400);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("looks in every company the reporter is allowed in, as the Inbox does, and in no other", async () => {
    const fetcher = vi.fn(async () => new Response("{}")) as unknown as typeof fetch;
    const seen: string[] = [];
    await reportChatMessage(ctx(NOTE, { reason: "rude" }, { companyId: 1, allowedCompanyIds: [1, 2] }, seen), fetcher);
    await reportChatMessage(ctx(NOTE, { reason: "rude" }, { allowedCompanyIds: [] }, seen), fetcher);
    expect(seen[0]).toContain("AND p.company_id IN (1,2)");
    expect(seen[1]).toContain("AND 1=0");
  });
});
