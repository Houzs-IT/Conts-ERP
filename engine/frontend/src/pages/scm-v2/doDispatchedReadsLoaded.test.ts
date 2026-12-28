import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { statusLabel } from "../../vendor/scm/lib/status-pill";
import { DO_STATUSES } from "../../vendor/shared/do-shipped-states";
import { statusFor } from "./do-list-status";

describe("the stored value is untouched", () => {
  it("scm.do_status still has DISPATCHED, and no member called LOADED-the-label", () => {
    expect(DO_STATUSES as readonly string[]).toContain("DISPATCHED");
    /* eslint-disable no-restricted-syntax -- the literal eight, on purpose: deriving them from DO_STATUSES would assert it against itself */
    expect([...DO_STATUSES].sort()).toEqual([
      "CANCELLED", "DELIVERED", "DISPATCHED", "DRAFT",
      "INVOICED", "IN_TRANSIT", "LOADED", "SIGNED",
    ]);
    /* eslint-enable no-restricted-syntax */
  });
});

describe("the word on screen", () => {
  it("the canonical map reads Loaded", () => {
    expect(statusLabel("do", "DISPATCHED")).toBe("Loaded");
  });

  it("the delivery-order list reads Loaded, and keeps its own bucket", () => {
    expect(statusFor("dispatched").label).toBe("Loaded");
    expect(statusFor("dispatched").bucket).toBe("dispatched");
  });

  it("LOADED still reads Confirmed, so the two words do not collide", () => {
    expect(statusLabel("do", "LOADED")).toBe("Confirmed");
    expect(statusFor("loaded").label).toBe("Confirmed");
  });
});

const SRC = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

function productionSources(dir = SRC): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) return productionSources(path);
    if (!/\.tsx?$/.test(entry) || /\.test\.tsx?$/.test(entry)) return [];
    return [path];
  });
}

describe("no surface still calls the delivery order's DISPATCHED 'Shipped'", () => {
  it("no line names DISPATCHED beside a Shipped / Dispatch-shaped label", () => {
    const offenders = productionSources().flatMap((path) => {
      const source = readFileSync(path, "utf8")
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .replace(/\/\/.*$/gm, "");
      return source
        .split("\n")
        .map((line, i) => [line, i + 1] as const)
        .filter(([line]) => /DISPATCHED/i.test(line) && /['"`](Shipped|Dispatch)/.test(line))
        .map(([line, n]) => `${relative(SRC, path).replaceAll("\\", "/")}:${n}: ${line.trim()}`);
    });

    expect(offenders).toEqual([]);
  });
});
