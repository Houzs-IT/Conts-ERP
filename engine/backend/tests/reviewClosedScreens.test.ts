// No address a signed-in screen reads may be on the review copy's closed list: a name that looks public is not proof
// (the service case Lead Time tab reads under "/api/assr/portal", behind the session check).
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { isClosed } from "../src/review/refusals";

const SCREENS = fileURLToPath(new URL("../../frontend/src", import.meta.url));

/** Pages opened with no sign-in. */
const NO_LOGIN = [
  /^portal\//,
  /^pages\/(PublicDoScan|PublicDoScanBasket|ShareCalendar|SurveyPublic|ResetPassword)\.tsx$/,
  /^pages\/renovation-beta\/(BetaClientLinkPage\.tsx|renovationBetaVoPo\.ts)$/,
];

/** What signed-in code may ask for and the copy refuses on purpose. */
const REFUSED_ON_PURPOSE = [
  /^\/api\/auth\/(login|bootstrap|accept-invite|forgot-password|reset|invite|totp)(\/|$)/, // the app's sign-on is the only way in
  /^\/api\/totp\//, // two-step sign-in
  /^\/api\/(ai-actions|settings\/ai-connector)(\/|$)/, // AI Connector
  /^\/api\/pos\//, // point of sale
  /^\/api\/mail-center\/test-inject$/, // developer tool
  /^\/api\/sync\//, // AutoCount, off (CONTS_AUTOCOUNT)
];

const ADDRESS = /["'`](?:\$\{[^}]*\})?(\/api\/[^"'`?$\s]*)|["'`](\/pos-(?:pools|cart))/g;

function addresses(): Array<{ file: string; path: string }> {
  const out: Array<{ file: string; path: string }> = [];
  for (const entry of readdirSync(SCREENS, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile() || !/\.tsx?$/.test(entry.name) || /\.test\./.test(entry.name)) continue;
    const full = join(entry.parentPath, entry.name);
    const file = relative(SCREENS, full).replace(/\\/g, "/");
    if (NO_LOGIN.some((p) => p.test(file))) continue;
    for (const line of readFileSync(full, "utf8").split("\n")) {
      if (/^\s*(\/\/|\*|\/\*)/.test(line)) continue;
      // A path without /api is the supply chain client's, which adds /api/scm.
      for (const m of line.matchAll(ADDRESS)) out.push({ file, path: (m[1] ?? `/api/scm${m[2]}`).replace(/\/$/, "") });
    }
  }
  return out;
}

describe("the closed list and the signed-in screens", () => {
  const found = addresses();

  it("closes nothing they read, apart from what is refused on purpose", () => {
    expect(found.map((a) => a.path)).toContain("/api/assr/portal/priority-targets");
    expect(isClosed("/api/assr/portal/priority-targets")).toBe(false);
    const closed = found.filter((a) => isClosed(a.path) && !REFUSED_ON_PURPOSE.some((p) => p.test(a.path)));
    expect(closed).toEqual([]);
  });
});
