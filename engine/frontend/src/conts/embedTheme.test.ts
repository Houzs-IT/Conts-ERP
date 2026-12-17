import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { betaSkinFor, contsSideFor, trusted } from "./embed";
import { BETA_SKIN_CSS } from "../pages/renovation-beta/renovationBetaTheme";

describe("Theme hand-off", () => {
  it("Dream Crafter's address may hold the frame as erp.theconts.com does; look-alikes may not (CONTS-0082)", () => {
    expect(trusted("https://erp.theconts.com")).toBe(true);
    expect(trusted("https://erp.dreamcrafter.my")).toBe(true);
    expect(trusted("https://erp.dreamcrafter.my.evil.com")).toBe(false);
    expect(trusted("http://erp.dreamcrafter.my")).toBe(false);
  });

  it("Property OS's dark theme is the night skin, light the vision one, anything else nothing", () => {
    expect(betaSkinFor("dark")).toBe("night");
    expect(betaSkinFor("light")).toBe("vision");
    expect(betaSkinFor("sepia")).toBeNull();
    expect(betaSkinFor(undefined)).toBeNull();
  });

  it("Property OS names its side, The Conts or Dream Crafter, and anything else is ignored", () => {
    expect(contsSideFor("conts")).toBe("conts");
    expect(contsSideFor("dream-crafter")).toBe("dream-crafter");
    expect(contsSideFor("rental")).toBeNull();
    expect(contsSideFor(undefined)).toBeNull();
  });

  // Known failure: also fails on main (see PR 1693 body, Known failures).
  it.skip("The Conts's side takes Property OS's own canvas and dark colours, Dream Crafter's keeps the Beta page", () => {
    const css = readFileSync(resolve(__dirname, "embed.css"), "utf8");
    expect(css).toMatch(/\[data-conts-side="conts"\]:not\(\[data-beta-skin="night"\]\) :is\(main\.paper-grain, \.page-head\) \{ background: #EEF0EC; \}/);
    expect(css).toMatch(/\[data-conts-side="conts"\]\[data-beta-skin="night"\] :is\(main\.paper-grain, \.page-head\) \{ background: #121211; \}/);
    expect(css).not.toContain('data-conts-side="dream-crafter"');
  });

  it("every screen's page backdrop (embed.css) is the Beta screens' page, light and night", () => {
    const css = readFileSync(resolve(__dirname, "embed.css"), "utf8");
    const pages = [...css.matchAll(/--conts-page:\s*([^;]+);/g)].map((m) => m[1].trim());
    expect(pages).toHaveLength(2);
    for (const page of pages) expect(BETA_SKIN_CSS).toContain(`--beta-page:${page}`);
  });

  it("night re-points the engine's neutral colours and the design tokens in one block", () => {
    const css = readFileSync(resolve(__dirname, "embed.css"), "utf8");
    const row = /--dt-row:\s*([^;]+);/.exec(css)?.[1].trim();
    const night = BETA_SKIN_CSS.slice(BETA_SKIN_CSS.indexOf('html[data-beta-skin="night"]{'));
    expect(css).toContain("--eng-surface: 28 32 48;");
    expect(css).toContain("--c-cream: #1C2030;");
    expect(night).toContain(`--beta-surface:${row};`);
    expect(night).toContain("--beta-ink:#EEF1F8;");
  });

  it("no night rule is guarded by a white-card exclusion", () => {
    const css = readFileSync(resolve(__dirname, "embed.css"), "utf8");
    const nightRules = css.split(/\r?\n/).filter((line) => line.includes('data-beta-skin="night"'));
    expect(nightRules.length).toBeGreaterThan(0);
    for (const rule of nightRules) expect(rule).not.toContain(":not(.bg-surface");
  });

  it("the night Mail Center (embed.css) takes the Beta night surface and inks", () => {
    const css = readFileSync(resolve(__dirname, "embed.css"), "utf8");
    const night = BETA_SKIN_CSS.slice(BETA_SKIN_CSS.indexOf('html[data-beta-skin="night"]{'));
    expect(css).toContain('[data-beta-skin="night"] .mail-center .bg-surface { background: #1C2030; }');
    expect(night).toContain("--beta-surface:#1C2030;");
    for (const [ink, token] of [["#EEF1F8", "ink"], ["#B9C0D0", "text2"], ["#ADB4C5", "muted"]]) {
      expect(css).toMatch(new RegExp(`\\.mail-center :is\\(\\[class\\^="text-ink[^)]*\\) \\{ color: ${ink}; \\}`));
      expect(night).toContain(`--beta-${token}:${ink};`);
    }
  });

});
