import { Hono } from "hono";
import { describe, expect, it } from "vitest";
import type { Env } from "../types";
import { gatePassed, requestLog, waitParts } from "./requestLog";

function app(signedIn: boolean) {
  const a = new Hono<{ Bindings: Env }>();
  a.use("*", requestLog);
  a.use("*", async (c, next) => {
    if (signedIn) c.set("user", { id: 7 } as never);
    await next();
  });
  a.use("/api/*", gatePassed);
  a.get("/api/orders", (c) => {
    c.header("Server-Timing", "route-page;dur=5");
    return c.json({ ok: true });
  });
  return a;
}

describe("the parts of a request's wait", () => {
  it("names the time in the app, before its own work, and the copy's age", () => {
    expect(waitParts({ startedAt: 1000, gateAt: 1040, endedAt: 1900, copyStartedAt: 400, copyRequest: 3 }))
      .toBe("app;dur=900, gate;dur=40, copy-age;dur=600, copy-request;dur=3");
    expect(waitParts({ startedAt: 1000, endedAt: 1900, copyStartedAt: 1000, copyRequest: 1 })).not.toContain("gate");
  });

  it("keeps a route's own parts and adds these for a signed-in person", async () => {
    const parts = (await app(true).request("/api/orders", {}, {})).headers.get("Server-Timing") ?? "";
    expect(parts).toContain("route-page;dur=5");
    expect(parts).toMatch(/app;dur=\d+, gate;dur=\d+, copy-age;dur=\d+, copy-request;dur=\d+/);
  });

  it("tells nobody else", async () => {
    expect((await app(false).request("/api/orders", {}, {})).headers.get("Server-Timing")).toBe("route-page;dur=5");
  });
});
