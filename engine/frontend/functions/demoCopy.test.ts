// The store review copy's screens site: no-login links say it is a demo, its pages are marked, and without the setting
// nothing changes.
import { describe, expect, it, vi } from "vitest";

import { appSurfaceForPath } from "../src/routing/appSurface";
import { DEMO_MARK, DEMO_NOTICE, onRequest } from "./_middleware";

const SHELL = "<!doctype html><html><head><title>x</title></head></html>";
const next = vi.fn(async () => new Response(SHELL, { headers: { "content-type": "text/html; charset=utf-8" } }));
const open = (path: string, env: { DEMO_COPY?: string }) =>
  onRequest({ request: new Request(`https://copy-screens.example${path}`), next, env });

const NO_LOGIN = ["/d/abc123", "/d/scan", "/c/tok", "/b/tok", "/cpo/tok", "/portal/case/x/tok", "/portal/supplier/tok",
  "/track", "/survey/tok", "/reset/tok", "/invite/tok"];

describe("the review copy's screens site", () => {
  it("answers every no-login link with the demo notice", async () => {
    for (const path of NO_LOGIN) {
      expect(appSurfaceForPath(path), path).not.toBe("staff");
      next.mockClear();
      const body = await (await open(path, { DEMO_COPY: "1" })).text();
      expect(body, path).toContain(DEMO_NOTICE);
      expect(next, path).not.toHaveBeenCalled();
    }
  });

  it("marks the signed-in screens and the privacy page", async () => {
    for (const path of ["/", "/scm/delivery-orders", "/privacy"]) {
      expect(await (await open(path, { DEMO_COPY: "1" })).text(), path).toContain(`<head>${DEMO_MARK}`);
    }
  });

  it("changes nothing without the setting", async () => {
    for (const path of ["/", ...NO_LOGIN]) expect(await (await open(path, {})).text(), path).toBe(SHELL);
  });
});
