import { describe, expect, test } from "vitest";
import { withoutLinkKeys } from "../src/lib/link-tokens";
import { linkFingerprint } from "../src/services/shareCalendar";

const KEY = "Example-key_0123456789abcdefABCDEF";

describe("an address that carries its key is kept without the key", () => {
  test.each([
    [`/invite/${KEY}`, "/invite/[hidden]"],
    [`/api/auth/reset/${KEY}`, "/api/auth/reset/[hidden]"],
    [`/api/survey/${KEY}`, "/api/survey/[hidden]"],
    [`/portal/case/${KEY}`, "/portal/case/[hidden]"],
    [`/portal/case/ASSR-2612-001/${KEY}`, "/portal/case/ASSR-2612-001/[hidden]"],
    [`/portal/supplier/${KEY}`, "/portal/supplier/[hidden]"],
    [`/c/${KEY}`, "/c/[hidden]"],
    [`/b/${KEY}`, "/b/[hidden]"],
    [`/cpo/${KEY}`, "/cpo/[hidden]"],
    [`/api/public/brand-calendar/${KEY}/events/12/floorplan`, "/api/public/brand-calendar/[hidden]/events/12/floorplan"],
    [`/api/public/contractor-calendar/${KEY}/export`, "/api/public/contractor-calendar/[hidden]/export"],
    [`/api/public/beta-client/${KEY}/photos/3`, "/api/public/beta-client/[hidden]/photos/3"],
    [`/api/push/devices/${KEY}`, "/api/push/devices/[hidden]"],
  ])("%s", (path, kept) => {
    expect(withoutLinkKeys(path)).toBe(kept);
  });

  test("inside a longer text, and in a query string", () => {
    expect(withoutLinkKeys(`failed: https://erp.example/invite/${KEY} (at x?token=${KEY}&page=2)`)).toBe(
      "failed: https://erp.example/invite/[hidden] (at x?token=[hidden]&page=2)",
    );
  });

  test("ordinary addresses stay readable", () => {
    for (const p of [
      "/api/portal/case/comments/12/archive",
      "/api/portal/case/attachments/12",
      "/scm/sales-orders/3f1c2a52-6d3b-4a53-9d6b-1f0f6a0c1a11",
      "/api/users/12/reset-password",
      "/system-health",
    ]) expect(withoutLinkKeys(p)).toBe(p);
  });
});

test("an export is logged with the link's fingerprint, not the link", async () => {
  const mark = await linkFingerprint(KEY);
  expect(mark).toMatch(/^sha256:[0-9a-f]{32}$/);
  expect(mark).not.toContain(KEY);
  expect(await linkFingerprint(KEY)).toBe(mark);
});
