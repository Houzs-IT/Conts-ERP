import { describe, expect, it, vi } from "vitest";
import * as W from "./wrong-answer";
import { MCP_INSTRUCTIONS, MCP_TOOLS } from "./routes";

/* report_wrong_answer and the call log's phase 2 fields (owner, 16 Dec 2026; ./wrong-answer.ts, store.ts, migration
   0537): the hub call against a FAKE hub (fields, headers, idempotency key), 20 a person a day, "IT must set the hub
   key", hub failures, redaction of the logged question, and that no key, email or reported number reaches the call
   log. No network. Synthetic data only. */

const HUB_KEY = "hub_CONTS_" + "zzTESTkeyzzTESTkeyzzTESTkey";
const NOW = new Date("2026-12-16T03:00:00Z");
const reporter: W.Reporter = { id: "42", reporterId: "42", name: "ZZTEST Buyer", email: "zztest.buyer@example.test", company: "Dream Crafter", department: "Purchasing" };
const ARGS = { question: "Open PO total this month? mail boss@example.test", mcp_value: "RM 12,000", staff_value: "RM 9,500", metric_id: "po_open_total" };
/** sha256 hex, worked out here with WebCrypto, independent of ./wrong-answer.ts. */
const sha = async (s: string) => Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s))), (b) => b.toString(16).padStart(2, "0")).join("");

type Answer = { status: number; body: unknown } | Error;
function fakeHub(answer: (n: number) => Answer = () => ({ status: 201, body: { code: "CONTS-0042", status: "open" } })) {
  const calls: { url: string; init: RequestInit & { headers: Record<string, string> }; body: { idempotency_key: string; meta: Record<string, unknown> } & Record<string, unknown> }[] = [];
  const fetch = (async (url: string, init: RequestInit & { headers: Record<string, string> }) => {
    calls.push({ url: String(url), init, body: JSON.parse(String(init.body)) });
    const a = answer(calls.length);
    if (a instanceof Error) throw a;
    return new Response(JSON.stringify(a.body), { status: a.status, headers: { "content-type": "application/json" } });
  }) as unknown as typeof globalThis.fetch;
  return { calls, fetch };
}
function fakeStore(recent = 0) {
  const rows: W.FeedbackRow[] = [];
  const store: W.FeedbackStore & { rows: W.FeedbackRow[] } = {
    rows,
    countRecent: async (id) => recent + rows.filter((r) => r.staffId === id).length,
    findFiled: async (key) => {
      const r = rows.find((x) => x.idempotencyKey === key && x.hubTicketCode);
      return r ? { hubTicketCode: r.hubTicketCode as string } : null;
    },
    insert: async (row) => {
      rows.push(row);
    },
  };
  return store;
}
let ids = 0;
const deps = (over: Partial<W.WrongAnswerDeps> = {}): W.WrongAnswerDeps => ({
  reporter, hub: { base: "https://hub.example.test/", key: HUB_KEY }, store: fakeStore(), fetch: fakeHub().fetch, now: NOW, mcpVersion: "1.0.0",
  newId: () => `mcpf_test_${++ids}`, ...over,
});

describe("report_wrong_answer", () => {
  it("calls the hub with the key, the person and the fields", async () => {
    const hub = fakeHub();
    const store = fakeStore();
    const o = await W.reportWrongAnswer(deps({ fetch: hub.fetch, store }), ARGS);
    expect(o.ok).toBe(true);
    expect(o.text).toContain("CONTS-0042");
    expect(hub.calls).toHaveLength(1);
    const c = hub.calls[0];
    expect(c.url).toBe("https://hub.example.test/api/v1/sys/tickets");
    expect(c.init.method).toBe("POST");
    expect(c.init.headers).toMatchObject({ Authorization: `Bearer ${HUB_KEY}`, "X-Reporter-Id": "42", "X-Person-Name": "ZZTEST Buyer", "X-Person-Email": reporter.email, "X-Person-Company": "Dream Crafter" });
    expect(c.body).toMatchObject({ type: "bug", priority: "medium", source_kind: "mcp_error" });
    expect(c.body.idempotency_key).toBe(await sha("open po total this month? mail [email]|42|2026-12-16"));
    expect(c.body.meta).toMatchObject({ system: "dream-crafter", mcp_version: "1.0.0", metric_id: "po_open_total", mcp_value: "RM 12,000", staff_value: "RM 9,500" });
    for (const k of ["call_id", "metric_definition"]) expect(c.body.meta).toHaveProperty(k);
    expect(JSON.stringify(c.body)).not.toContain("boss@example.test");
    expect(store.rows[0]).toMatchObject({ status: "filed", hubTicketCode: "CONTS-0042", staffId: "42", kind: "wrong_number" });
  });

  it("ignores a reporter in the arguments", async () => {
    const hub = fakeHub();
    await W.reportWrongAnswer(deps({ fetch: hub.fetch }), { ...ARGS, reporter_id: "7" });
    expect(hub.calls[0].init.headers["X-Reporter-Id"]).toBe("42");
  });

  it("files the same report once a day (call id or question, person, Malaysia day)", async () => {
    expect(await W.idempotencyKey("Q", "p", new Date("2026-12-16T17:00:00Z"))).toBe(await sha("q|p|2026-12-17"));
    const hub = fakeHub();
    const d = deps({ fetch: hub.fetch, store: fakeStore() });
    await W.reportWrongAnswer(d, { ...ARGS, call_id: "mcpl_abc123" });
    expect(hub.calls[0].body.idempotency_key).toBe(await sha("mcpl_abc123|42|2026-12-16"));
    const again = await W.reportWrongAnswer(d, { ...ARGS, call_id: "mcpl_abc123", question: "asked differently" });
    expect(again.structured).toMatchObject({ duplicate: true });
    expect(hub.calls).toHaveLength(1);
  });

  it("allows 20 a person a day", async () => {
    const hub = fakeHub();
    const o = await W.reportWrongAnswer(deps({ fetch: hub.fetch, store: fakeStore(20) }), ARGS);
    expect(o.status).toBe(429);
    expect(hub.calls).toHaveLength(0);
    expect((await W.reportWrongAnswer(deps({ store: fakeStore(19) }), ARGS)).ok).toBe(true);
  });

  it("without the hub key says IT must set it and logs the attempt", async () => {
    const hub = fakeHub();
    const store = fakeStore();
    const o = await W.reportWrongAnswer(deps({ hub: null, fetch: hub.fetch, store }), ARGS);
    expect(o.status).toBe(501);
    expect(o.text).toContain("IT must set the hub key");
    expect(store.rows[0].status).toBe("hub_not_configured");
    expect(hub.calls).toHaveLength(0);
    expect(W.errorClassOf(o.status, o.ok, o.note)).toBe("not_configured");
  });

  it("on a hub failure files nothing, logs it, and never shows or logs the key or the numbers", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    for (const a of [() => new Error(`refused ${HUB_KEY}`), () => ({ status: 500, body: {} }), () => ({ status: 401, body: { error: "Invalid API key" } })]) {
      const store = fakeStore();
      const o = await W.reportWrongAnswer(deps({ fetch: fakeHub(a).fetch, store }), { ...ARGS, mcp_value: "77123", staff_value: "88456" });
      expect(o.status).toBe(502);
      expect(store.rows[0].status).toBe("hub_failed");
      const logged = JSON.stringify({ note: o.note, target: o.target, q: o.questionRedacted, m: o.metricIds, text: o.text });
      for (const leak of [HUB_KEY, "77123", "88456", "boss@example.test"]) expect(logged).not.toContain(leak);
    }
    expect(JSON.stringify(warn.mock.calls)).not.toContain(HUB_KEY);
    warn.mockRestore();
  });

  it("redacts the logged question: secrets and values out, the question and the year stay", () => {
    const r = W.redactQuestion("PO for ali@example.test 0123456789 IC 900101-14-5678 card 4111 1111 1111 1111 sk-live_abcdefghijklmnop RM 12,345.60 total 98765 in 2026");
    for (const leak of ["ali@example.test", "0123456789", "900101", "4111", "sk-live", "12,345", "98765"]) expect(r).not.toContain(leak);
    expect(r.startsWith("PO for")).toBe(true);
    expect(r).toContain("2026");
    expect(W.questionOf({ query: "Tan 0129998888" })).toBe("Tan [number]");
    expect(W.QUESTION_RETENTION_DAYS).toBe(180);
    expect(W.clientVersionOf("Claude-User/1.0\r\n")).toBe("Claude-User/1.0");
  });

  it("keeps why a call was refused, without what somebody typed", () => {
    const why = (text: string, note = "", ok = false) => W.noteOrRefusal(note, ok, { type: "text", text });
    expect(why('"start_date" is required.')).toBe('"start_date" is required.');
    expect(why(JSON.stringify({ refused: "This switch is off." }))).toBe("This switch is off.");
    const kept = why('No customer "ZZTEST Ali" with 0123456789, ali@example.test, RM 12,345.60.');
    for (const leak of ["Ali", "0123456789", "ali@", "12,345"]) expect(kept).not.toContain(leak);
    expect(why("Wait.", "rate limited")).toBe("rate limited");
    expect(why("Fine.", "", true)).toBe("");
  });

  it("is listed, read tier, and the instructions say when to use it", () => {
    const t = MCP_TOOLS.find((x) => x.name === "report_wrong_answer");
    expect(t?.description).toMatch(/disagrees with the number the AI gave/);
    expect((t?.annotations as Record<string, unknown>).destructiveHint).toBe(false);
    expect(MCP_INSTRUCTIONS).toContain("report_wrong_answer");
  });
});
