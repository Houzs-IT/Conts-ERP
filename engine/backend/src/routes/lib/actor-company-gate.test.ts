import { describe, expect, it } from "vitest";
import type { Context } from "hono";
import type { Env } from "../../types";
import { targetWithinActorCompanies } from "./actor-company-gate";

/** What companyContext leaves on the request, and the target's own company rows. */
const ctx = (allowed: number[] | undefined, companies: number[] | undefined, targetRows: number[]) => {
  const vars: Record<string, unknown> = { allowedCompanyIds: allowed, companies: companies?.map((id) => ({ id })) };
  const DB = { prepare: () => ({ bind: () => ({ all: async () => ({ results: targetRows.map((company_id) => ({ company_id })) }) }) }) };
  return { get: (k: string) => vars[k], env: { DB } } as unknown as Context<{ Bindings: Env }>;
};
const ok = async (...a: Parameters<typeof ctx>) => (await targetWithinActorCompanies(ctx(...a), 7)).ok;

describe("who may act on another person's account", () => {
  it("with one company on file, a person with no company row belongs to it", async () => {
    expect(await ok([1], [1], [])).toBe(true);
  });
  it("with several companies, a person with no company row needs somebody who holds them all", async () => {
    expect(await ok([1], [1, 2], [])).toBe(false);
    expect(await ok([1, 2], [1, 2], [])).toBe(true);
  });
  it("a person's own companies must all be the actor's", async () => {
    expect(await ok([1], [1, 2], [1])).toBe(true);
    expect(await ok([1], [1, 2], [1, 2])).toBe(false);
  });
  it("an actor with no company, or an unreadable company list, cannot take over a person with no company row", async () => {
    expect(await ok([], [1], [])).toBe(false);
    expect(await ok([1], undefined, [])).toBe(false);
  });
});
