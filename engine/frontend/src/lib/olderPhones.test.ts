import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { plainText } from "../pages/renovation-beta/renovationBetaModel";

const LOOKS_BACKWARDS = /\(\?<[=!]/;
const root = resolve(process.cwd(), "src");
const sources = readdirSync(root, { recursive: true, encoding: "utf8" })
  .filter((name) => /\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name))
  .map((name) => join(root, name));

describe("an iPhone before iOS 16.4 can open every page", () => {
  it("no screen looks backwards in a pattern, which such a phone cannot read", () => {
    expect(sources.length).toBeGreaterThan(1000);
    expect(sources.filter((file) => LOOKS_BACKWARDS.test(readFileSync(file, "utf8")))).toEqual([]);
  });

  it("a stored code in a timeline text reads as words, an address or a link stays whole", () => {
    expect(plainText("Done: INTERNAL:pre_reno_delivery, then site_visit")).toBe("Done: Pre-reno works & item delivery, then site visit");
    expect(plainText("see a_b@example.test or files/plan_one.pdf")).toBe("see a_b@example.test or files/plan_one.pdf");
  });
});
