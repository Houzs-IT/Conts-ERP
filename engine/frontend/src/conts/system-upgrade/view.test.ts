// The maintenance notices on an open page, as somebody uses it. The server is stood in for; names and codes are invented.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { noticeSpan, backAround, NOTICE } from "./words";
import { plannedLine } from "./screen";
import { setUpgradeSeat, startSystemUpgrade, throughMaintenance } from "./start";

const START = Date.parse("2027-01-09T14:00:00Z");
const MIN = 60_000;
const iso = (at: number) => new Date(at).toISOString();

let status: Record<string, unknown>;
let refusing: boolean;
let apart = false;
let sent: { url: string; method: string; pass: string | null; aborted: boolean }[];
const told = vi.fn();

const server = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
  const url = input as string;
  const headers = new Headers(init?.headers);
  sent.push({ url, method: init?.method ?? "GET", pass: headers.get("x-tester-pass"), aborted: init?.signal?.aborted ?? false });
  if (url === "/api/system-upgrade") {
    const tester = headers.get("x-tester-pass") === "zz-code" && status.state === "closed";
    return Promise.resolve(Response.json({ ...status, tester, now: iso(Date.now()) }));
  }
  return Promise.resolve(refusing ? Response.json({ message: "no" }, { status: 503, headers: { "x-system-upgrade": "closed" } }) : Response.json({ rows: 1 }));
};
const request = (path: string, init?: RequestInit) => throughMaintenance(server, path, init);

const open = { state: "open", changedAt: 1, startsAt: null, serverClosesAt: null, expectedEndAt: null, note: null, planned: null, cancelled: null, tester: false };
const soon = { ...open, state: "soon", changedAt: 2, startsAt: iso(START), serverClosesAt: iso(START + 90_000), expectedEndAt: iso(START + 180 * MIN) };
const closed = { ...soon, state: "closed" };

const text = () => document.body.textContent;
const cover = () => document.querySelector<HTMLDialogElement>("[data-upgrade-cover]");
const bar = () => document.querySelector<HTMLElement>(".hzu-bar");
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);

beforeAll(async () => {
  vi.useFakeTimers();
  vi.setSystemTime(START - 3 * 24 * 60 * MIN);
  status = open;
  sent = [];
  startSystemUpgrade({ send: server, bars: true, apart: () => apart, onRefused: told });
  await vi.waitFor(() => expect(sent.length).toBeGreaterThan(0));
  await pass(100);
});
afterAll(() => vi.useRealTimers());
beforeEach(() => {
  refusing = false;
  sent = [];
});

describe("days ahead", () => {
  it("tells signed-in staff only, until OK, and again the next day", async () => {
    status = { ...open, planned: { startsAt: iso(START), expectedEndAt: iso(START + 180 * MIN) } };
    await pass(31_000);
    expect(bar()).toBeNull();
    setUpgradeSeat("owner");
    await pass(10);
    expect(bar()).toBeNull();
    setUpgradeSeat("staff");
    await pass(10);
    expect(bar()?.textContent).toContain("Maintenance on Sat 9 Jan, 10:00 pm to 1:00 am.");
    bar()!.querySelector("button")!.click();
    expect(bar()).toBeNull();
    await pass(24 * 60 * MIN);
    expect(bar()).not.toBeNull();
  });
});

describe("the closing", () => {
  it("counts down in the last minutes, then covers the page without touching what was typed", async () => {
    vi.setSystemTime(START - 10 * MIN);
    status = soon;
    const box = document.createElement("input");
    document.body.appendChild(box);
    box.value = "typed";
    box.focus();
    await pass(31_000);
    expect(bar()?.textContent).toContain("Maintenance starts at 10:00 pm.");
    expect(bar()?.textContent).toContain("10 min");
    await pass(10 * MIN);
    expect(cover()).not.toBeNull();
    expect(text()).toContain("Under maintenance");
    expect(text()).toContain("1:00 am");
    expect(box.isConnected && box.value).toBe("typed");
    status = closed;
  });

  it("keeps a refused read waiting, and gives a refused save its refusal without sending it again", async () => {
    refusing = true;
    await pass(31_000);
    sent = [];
    const read = request("/api/scm/things", { signal: AbortSignal.abort() });
    const save = await request("/api/scm/things", { method: "POST", body: "{}" });
    expect(save.status).toBe(503);
    await pass(60_000);
    expect(sent.filter((s) => s.url === "/api/scm/things")).toHaveLength(2);

    refusing = false;
    status = { ...open, changedAt: 3 };
    await pass(31_000);
    const answer = await read;
    expect(answer.status).toBe(200);
    expect(answer.headers.get("x-system-upgrade")).toBe("reopened");
    expect(sent.filter((s) => s.method === "POST")).toHaveLength(1);
    expect(sent.filter((s) => s.url === "/api/scm/things").at(-1)?.aborted).toBe(false);
    expect(cover()).toBeNull();
    expect(bar()?.textContent).toBe(NOTICE.reopened);
    await pass(31_000);
    expect(bar()).toBeNull();
  });

  it("keeps one request waiting for what a page asks on a clock, and answers all of them", async () => {
    refusing = true;
    status = { ...closed, changedAt: 4 };
    const first = request("/api/scm/count");
    await pass(100);
    sent = [];
    const more = [request("/api/scm/count"), request("/api/scm/count"), request("/api/scm/count", { headers: { "x-company-id": "2" } })];
    await pass(5_000);
    expect(sent.filter((s) => s.url === "/api/scm/count")).toHaveLength(1);
    refusing = false;
    status = { ...open, changedAt: 5 };
    sent = [];
    await pass(61_000);
    for (const answer of await Promise.all([first, ...more])) expect(await answer.json()).toEqual({ rows: 1 });
    expect(sent.filter((s) => s.url === "/api/scm/count")).toHaveLength(2);
  });

  it("leaves a page alone that keeps working while closed", async () => {
    refusing = true;
    status = { ...closed, changedAt: 6 };
    apart = true;
    expect((await request("/api/auth/session")).status).toBe(503);
    await pass(31_000);
    expect(cover()).toBeNull();
    expect(bar()).toBeNull();
    apart = false;
    refusing = false;
    status = { ...open, changedAt: 7 };
    await pass(61_000);
  });

  it("says that a press was refused, tells the page around it, and comes even before the status is known", async () => {
    refusing = true;
    told.mockClear();
    window.dispatchEvent(new Event("pointerdown"));
    await request("/api/scm/things", { method: "POST", body: "{}" });
    expect(cover()).not.toBeNull();
    expect(text()).toContain(NOTICE.refused);
    expect(told).toHaveBeenCalledWith(true);
  });

  it("lets a tester in with the code, sends it along, and lets them leave", async () => {
    status = { ...closed, changedAt: 8 };
    refusing = false;
    await pass(31_000);
    const form = cover()!.querySelector("form")!;
    const input = form.querySelector("input")!;
    input.value = "zz-wrong";
    form.requestSubmit();
    await pass(10);
    expect(text()).toContain(NOTICE.testerWrong);
    input.value = "zz-code";
    form.requestSubmit();
    await pass(10);
    expect(cover()).toBeNull();
    expect(bar()?.textContent).toContain(NOTICE.testing);
    sent = [];
    await request("/api/scm/things");
    expect(sent[0].pass).toBe("zz-code");
    bar()!.querySelector("button")!.click();
    await pass(10);
    expect(cover()).not.toBeNull();
  });
});

describe("the words", () => {
  it("names the end day when it is another night, and says when it takes longer", () => {
    expect(noticeSpan({ startsAt: iso(START), expectedEndAt: null })).toBe("Sat 9 Jan, from 10:00 pm");
    expect(noticeSpan({ startsAt: iso(START), expectedEndAt: iso(START + 30 * 60 * MIN) })).toBe("Sat 9 Jan, 10:00 pm to Mon 11 Jan, 4:00 am");
    expect(backAround(iso(START), START + 1)).toBe("late");
  });
  it("does not bring back a cancelled line that was closed with OK", () => {
    const view = { ...open, state: "open" as const, cancelled: { startsAt: iso(START), expectedEndAt: null } };
    const line = plannedLine(view, null, START - MIN * 600);
    expect(line?.kind).toBe("cancelled");
    expect(plannedLine(view, line!.key, START - MIN * 30)).toBeNull();
  });
});
