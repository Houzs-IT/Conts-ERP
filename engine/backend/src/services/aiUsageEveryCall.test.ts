// Every Anthropic call this engine makes is recorded (aiUsage.ts), so each company can be billed for its own. This
// reads the source: a new call that is not recorded fails here. Then the callers outside a plain route are run once.
import { afterEach, describe, expect, it, vi } from "vitest";
import { askAgentBrain, askAgentBrainWithTools } from "./agent-brain";
import { AI_FEATURE_LABELS, jobAiTag, recordAi } from "./aiUsage";
import { translateAnnouncement } from "../lib/translate-announcement";
import { callClaudePiExtract } from "../scm/lib/pi-scan-extract";
import type { Env } from "../types";

const sources = Object.entries(import.meta.glob("../**/*.ts", { query: "?raw", import: "default", eager: true }) as Record<string, string>)
  // review/ holds the store review copy: pretend answers, never Anthropic.
  .filter(([file]) => !file.includes(".test.") && !file.startsWith("../review/"))
  .map(([file, text]) => [file, text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/.*$/gm, "$1")] as const);

const ADDRESS = /(?<q>["'`])https:\/\/api\.anthropic\.com[^"'`]*\k<q>/;
/** What is wrong with one file's Anthropic calls; empty when each is `recordAi(<who>, fetch(<address>, ...))`. */
function unrecorded(file: string, text: string): string[] {
  const wrong: string[] = [];
  const names = new Set(["ANTHROPIC_URL", ...[...text.matchAll(new RegExp(`const (\\w+) = ${ADDRESS.source}`, "g"))].map((m) => m[1])]);
  const use = new RegExp(`${ADDRESS.source}|\\b(?:${[...names].join("|")})\\b`, "g");
  for (const m of text.matchAll(use)) {
    const before = text.slice(Math.max(0, m.index - 200), m.index);
    if (/const \w+ = $/.test(before) || /const $/.test(before)) continue;
    if (!/recordAi\((?:[^;]*), fetch(?:Impl)?\($/.test(before)) wrong.push(`${file}: the call to ${m[0]} is not inside recordAi(...)`);
  }
  if (/anthropic\.com/i.test(text.replace(new RegExp(ADDRESS.source, "g"), ""))) wrong.push(`${file}: an Anthropic address not written as one plain string`);
  if (/["'](?:@anthropic-ai\/|@ai-sdk\/anthropic)/.test(text)) wrong.push(`${file}: uses an Anthropic library, which nothing records`);
  if (/["']anthropic-version["']/.test(text) && !use.test(text) && !/anthropicFetchWithRetry\(/.test(text)) wrong.push(`${file}: calls Anthropic by another way`);
  return wrong;
}

describe("every Anthropic call is recorded", () => {
  it("no call in the engine's source skips the recorder", () => {
    expect(sources.filter(([, t]) => ADDRESS.test(t)).length).toBeGreaterThan(5);
    expect(sources.flatMap(([f, t]) => unrecorded(f, t))).toEqual([]);
  });

  it("the check itself catches a call that is not recorded", () => {
    const body = `{ headers: { "anthropic-version": "2023-06-01" } }`;
    expect(unrecorded("a", `await fetch("https://api.anthropic.com/v1/messages", ${body})`)).toHaveLength(1);
    expect(unrecorded("b", `const U = "https://api.anthropic.com/v1/messages"; await fetch(U, ${body})`)).toHaveLength(1);
    expect(unrecorded("c", `await send(ANTHROPIC_URL, ${body})`)).toHaveLength(1);
    expect(unrecorded("d", `await send(other, ${body})`)).toHaveLength(1);
    expect(unrecorded("e", `import A from "@anthropic-ai/sdk";`)).toHaveLength(1);
    expect(unrecorded("f", `await recordAi(tag, fetch(ANTHROPIC_URL, ${body}))`)).toEqual([]);
  });

  it("no caller passes null in place of who the call is for", () => {
    const nulls = sources.filter(([, t]) => /askAgentBrain|translateAnnouncement|detectFloorplanSize/.test(t) && /\busage: null\b/.test(t) || /anthropicFetchWithRetry\([^;]*?\}, null\b|recordAi\(null/.test(t)).map(([f]) => f);
    expect(nulls).toEqual([]);
  });

  it("every recorded feature has a name on the AI usage screen", () => {
    const used = new Set(sources.flatMap(([, t]) => [...t.matchAll(/(?:requestAiTag|jobAiTag)\(\w+(?:\.env)?,\s*(?:forRequest \? ["'](\w+)["'] : )?["'](\w+)["']/g)].flatMap((m) => [m[1], m[2]]).filter(Boolean)));
    expect(used.size).toBeGreaterThan(14);
    expect([...used].filter((f) => !AI_FEATURE_LABELS[f])).toEqual([]);
  });
});

function stubEnv(run: () => Promise<unknown> = async () => ({})) {
  const bind = vi.fn((..._args: unknown[]) => ({ run }));
  const prepare = vi.fn((_sql: string) => ({ bind }));
  return { env: { DATABASE_URL: "postgres://stub", DB: { prepare } } as unknown as Env, bind, prepare };
}
const answer = (text: string, more: object = {}) => new Response(JSON.stringify({
  model: "claude-sonnet-5-5", stop_reason: "end_turn", content: [{ type: "text", text }], ...more,
  usage: { input_tokens: 100, output_tokens: 20, cache_read_input_tokens: 3000, cache_creation_input_tokens: 400 },
}), { status: 200 });

describe("the shared callers record each call", () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

  it("a scan that is retried: one row an attempt, the failed one with no tokens, for the job's company", async () => {
    const { env, bind } = stubEnv();
    vi.stubGlobal("fetch", vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ type: "error", error: { type: "overloaded_error", message: "Overloaded" } }), { status: 529 }))
      .mockResolvedValueOnce(answer('{"supplierName":"ZZTEST","lines":[]}')));
    const r = await callClaudePiExtract("k", "", [], jobAiTag(env, "supplier_invoice_read", "claude-sonnet-5-5", 4, 9));
    expect(r.parsed?.supplierName).toBe("ZZTEST");
    expect(bind.mock.calls).toEqual([
      ["supplier_invoice_read", 4, 9, "claude-sonnet-5-5", 0, 0, 0, 0, false, "overloaded_error: Overloaded", 529],
      ["supplier_invoice_read", 4, 9, "claude-sonnet-5-5", 100, 20, 3000, 400, true, null, 200],
    ]);
  });

  it("the assistant's tool loop: one row a turn; a daily brief: one row, its company left to the insert", async () => {
    const { env, bind, prepare } = stubEnv();
    vi.stubGlobal("fetch", vi.fn()
      .mockResolvedValueOnce(answer("", { stop_reason: "tool_use", content: [{ type: "tool_use", id: "t", name: "x", input: {} }] }))
      .mockImplementation(async () => answer("Done.")));
    const tool = { name: "x", description: "", input_schema: {} };
    expect(await askAgentBrainWithTools("k", { system: "s", payload: {}, tools: [tool], dispatch: async () => 1, usage: jobAiTag(env, "assistant", "m", 1, 2) })).toBe("Done.");
    expect(bind).toHaveBeenCalledTimes(2);
    expect(await askAgentBrain("k", { system: "s", payload: {}, usage: jobAiTag(env, "agent_brief", "m") })).toBe("Done.");
    expect(bind.mock.calls[2].slice(0, 3)).toEqual(["agent_brief", null, null]);
    expect(prepare.mock.calls[0][0]).toContain("(SELECT min(id) FROM public.companies HAVING count(*) = 1)");
  });

  it("a translation that times out is recorded and still answers null", async () => {
    const { env, bind } = stubEnv();
    vi.stubGlobal("fetch", vi.fn(async () => { throw new DOMException("too slow", "TimeoutError"); }));
    expect(await translateAnnouncement({ title: "T", body: "B", apiKey: "k", usage: jobAiTag(env, "announcement_translate", "m", 1) })).toBeNull();
    expect(bind.mock.calls[0].slice(8)).toEqual([false, "TimeoutError: too slow", null]);
  });

  it("a database that never answers holds the caller up for 3 seconds at most", async () => {
    vi.useFakeTimers();
    const { env } = stubEnv(() => new Promise(() => {}));
    const resp = answer("x");
    const got = recordAi(jobAiTag(env, "agent_brief", "m"), Promise.resolve(resp));
    await vi.advanceTimersByTimeAsync(3_000);
    await expect(got).resolves.toBe(resp);
  });
});
