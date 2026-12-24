import { describe, expect, test } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { stripComments } from "../../../auth/sourceScan.testutil";

const HERE = dirname(fileURLToPath(import.meta.url));
const src = (rel: string) =>
  stripComments(readFileSync(resolve(HERE, "..", "..", "..", rel), "utf8"));

const hit = (rel: string, re: RegExp): string | null => src(rel).match(re)?.[0] ?? null;

const CASCADING_PAGES = [
  "pages/scm-v2/SalesOrderNew.tsx",
  "pages/scm-v2/ConsignmentOrderNew.tsx",
  "mobile/MobileNewSO.tsx",
] as const;

const SEEDING_PAGES = [
  ...CASCADING_PAGES,
  "pages/scm-v2/DeliveryOrderNewV2.tsx",
] as const;

describe("the cascade rule has exactly one home", () => {
  test.each(CASCADING_PAGES)("%s imports the shared module", (rel) => {
    expect(src(rel)).toContain("so-variant-cascade");
  });

  test.each(CASCADING_PAGES)("%s calls cascadeMasterVariants", (rel) => {
    expect(src(rel)).toContain("cascadeMasterVariants(");
  });

  test.each(CASCADING_PAGES)("%s carries no hand-written master map", (rel) => {
    expect(hit(rel, /masterByCategory/)).toBeNull();
    expect(hit(rel, /masterIdx/)).toBeNull();
  });

  test.each(CASCADING_PAGES)("%s has no overriddenKeys veto on the cascade", (rel) => {
    expect(hit(rel, /overridden\.has\(\s*k\s*\)/)).toBeNull();
    expect(hit(rel, /new Set\(\s*l\.overriddenKeys/)).toBeNull();
  });
});

describe("a new line's seed comes from the shared module", () => {
  test.each(SEEDING_PAGES)("%s uses seedableMasterVariants", (rel) => {
    expect(src(rel)).toContain("seedableMasterVariants(");
  });

  test.each(SEEDING_PAGES)("%s carries no hand-written seed memo", (rel) => {
    expect(hit(rel, /if\s*\(\s*!cat\s*\|\|\s*out\[cat\]\s*\)\s*continue/)).toBeNull();
  });
});
