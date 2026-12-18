// DC-05 (security audit, 15 Dec 2026): the app sent only a report-only policy, so any site could frame it. HTML
// responses now carry an enforced frame-ancestors / object-src / base-uri policy; these cases pin it, and pin the one
// inline script's hash (in the report-only script-src) to index.html.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

import { CSP_ENFORCED, INDEX_INLINE_SCRIPT_SHA256, onRequest } from "./_middleware";

const html = () => new Response("<!doctype html><html></html>", { status: 200, headers: { "content-type": "text/html; charset=utf-8" } });

describe("enforced Content-Security-Policy on HTML", () => {
  it("an HTML page may be framed only by Property OS and itself", async () => {
    const res = await onRequest({ request: new Request("https://app.zztest.invalid/"), next: async () => html() });
    const csp = res.headers.get("Content-Security-Policy") ?? "";
    expect(csp).toBe(CSP_ENFORCED);
    expect(csp).toContain("frame-ancestors 'self' https://erp.theconts.com");
    expect(csp).not.toMatch(/frame-ancestors[^;]*\*(?!\.theconts-os\.pages\.dev)/);
    expect(csp).toContain("object-src 'none'");
    expect(res.headers.get("Content-Security-Policy-Report-Only")).toBeTruthy();
  });

  it("assets are left alone", async () => {
    const res = await onRequest({
      request: new Request("https://app.zztest.invalid/assets/a.js"),
      next: async () => new Response("1", { headers: { "content-type": "application/javascript" } }),
    });
    expect(res.headers.get("Content-Security-Policy")).toBeNull();
  });

  it("every inline script in index.html is the hashed one", () => {
    const page = readFileSync(resolve(__dirname, "../index.html"), "utf8");
    const inline = [...page.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
    expect(inline.length).toBeGreaterThan(0);
    for (const body of inline) {
      const hash = `sha256-${createHash("sha256").update(body, "utf8").digest("base64")}`;
      expect(hash).toBe(INDEX_INLINE_SCRIPT_SHA256);
    }
  });
});
