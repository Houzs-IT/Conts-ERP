import test from "node:test";
import assert from "node:assert/strict";
import { afterPaintOrWait, createPageSpeed, FRAME_WAIT_MS, requestPattern, startPageSpeed } from "../../engine/frontend/src/conts/page-speed.ts";

function rig() {
  let clock = 0, id = 0;
  const timers = new Map(), sent = [];
  let phone = false;
  const speed = createPageSpeed({
    send: (rows, leaving, requests) => sent.push({ rows, leaving, requests }),
    isPhone: () => phone,
    now: () => clock,
    afterPaint: (run) => { const at = clock + 20; timers.set(++id, { at, run }); },
    setTimer: (run, ms) => { timers.set(++id, { at: clock + ms, run }); return id; },
    clearTimer: (t) => timers.delete(t),
    ownOrigin: "https://erp.example",
  });
  const pass = (ms) => {
    const end = clock + ms;
    for (;;) {
      const next = [...timers].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at || a[0] - b[0])[0];
      if (!next) break;
      timers.delete(next[0]); clock = next[1].at; next[1].run();
    }
    clock = end;
  };
  const rows = () => { sent.length = 0; speed.flush(false); return sent[0]?.rows ?? []; };
  return { speed, pass, rows, sent, setPhone: (v) => { phone = v; } };
}

test("a page is timed until its last request is answered and drawn", () => {
  const r = rig();
  r.speed.openPage("/orders");
  const a = r.speed.requestStarted();
  r.pass(800); const b = r.speed.requestStarted(); a();
  r.pass(1200); b();
  r.pass(600);
  assert.deepEqual(r.rows(), [{ page: "/orders", device: "desktop", n: 1, total_ms: 2020, worst_ms: 2020, slow_n: 0, stuck_n: 0 }]);
});

test("requests that follow within half a second belong to the page, later polls do not", () => {
  const r = rig();
  r.speed.openPage("/a");
  const a = r.speed.requestStarted(); r.pass(100); a();
  r.pass(300); const b = r.speed.requestStarted(); r.pass(1000); b();
  r.pass(600);
  const poll = r.speed.requestStarted(); r.pass(9000); poll(); r.pass(1000);
  const [row] = r.rows();
  assert.equal(row.n, 1); assert.equal(row.total_ms, 1420);
});

test("a page with nothing to load is timed until it is drawn", () => {
  const r = rig();
  r.speed.openPage("/plain"); r.pass(600);
  assert.equal(r.rows()[0].total_ms, 20);
});

test("over 3 seconds is slow, 15 seconds is stuck, and it gives up after a minute", () => {
  const r = rig();
  r.speed.openPage("/a"); const a = r.speed.requestStarted(); r.pass(3500); a(); r.pass(600);
  r.speed.openPage("/a"); const b = r.speed.requestStarted(); r.pass(16_000); b(); r.pass(600);
  r.speed.openPage("/a"); r.speed.requestStarted(); r.pass(70_000);
  assert.deepEqual(r.rows(), [{ page: "/a", device: "desktop", n: 3, total_ms: 3520 + 16_020 + 60_000, worst_ms: 60_000, slow_n: 3, stuck_n: 2 }]);
});

test("leaving a page that is still loading counts only when the wait was real", () => {
  const r = rig();
  r.speed.openPage("/a"); const a = r.speed.requestStarted(); r.pass(1000);
  r.speed.openPage("/b"); r.speed.requestStarted(); r.pass(4000);
  r.speed.openPage("/c"); a(); r.pass(600);
  assert.deepEqual(r.rows().map((x) => [x.page, x.total_ms, x.slow_n]), [["/b", 4000, 1], ["/c", 20, 0]]);
});

test("a request of the page before does not hold up the next page", () => {
  const r = rig();
  r.speed.openPage("/a"); const old = r.speed.requestStarted(); r.pass(200);
  r.speed.openPage("/b"); r.pass(300); old(); old(); r.pass(600);
  assert.deepEqual(r.rows().map((x) => [x.page, x.total_ms]), [["/b", 20]]);
});

test("a hidden tab drops what it was timing and sends the rest", () => {
  const r = rig();
  r.speed.openPage("/a"); r.pass(600);
  r.speed.openPage("/b"); r.speed.requestStarted(); r.pass(100);
  r.speed.tabHidden();
  assert.equal(r.sent.length, 1); assert.equal(r.sent[0].leaving, true);
  assert.deepEqual(r.sent[0].rows.map((x) => x.page), ["/a"]);
  r.pass(90_000); assert.deepEqual(r.rows(), []);
});

test("phone and desktop are kept apart, a page that is not measured leaves nothing", () => {
  const r = rig();
  r.speed.openPage("/a"); r.pass(600); r.setPhone(true);
  r.speed.openPage("/a"); r.pass(600);
  r.speed.openPage(null); r.speed.requestStarted()(); r.pass(5000);
  assert.deepEqual(r.rows().map((x) => [x.device, x.n]), [["desktop", 1], ["phone", 1]]);
});

test("the first load counts from the start of the page load", () => {
  const r = rig();
  r.pass(1500); r.speed.openPage("/a", 0); r.pass(600);
  assert.equal(r.rows()[0].total_ms, 1520);
});

test("a redirect goes on under the new name and keeps the time already waited", () => {
  const r = rig();
  r.speed.openPage("/", 0); r.pass(400); r.speed.renamePage("/home"); r.pass(600);
  assert.deepEqual(r.rows().map((x) => [x.page, x.n]), [["/home", 1]]);
  r.speed.openPage("/a"); r.speed.renamePage(null); r.pass(5000);
  assert.deepEqual(r.rows(), []);
});

test("in the browser: a click to another page is timed, a filter in the address is not, and a fault never stops the click", () => {
  let clock = 0;
  const heard = {}, frames = [], timers = [];
  const listen = (on) => (name, run) => { (heard[on + name] ??= []).push(run); };
  const calls = [];
  const go = (...a) => { calls.push(a); globalThis.location.pathname = a[2].split("?")[0]; };
  Object.assign(globalThis, {
    location: { pathname: "/start" },
    history: { pushState: go, replaceState: go },
    requestAnimationFrame: (run) => frames.push(run),
    document: { hidden: false, addEventListener: listen("doc ") },
    window: { addEventListener: listen("win "), setInterval: () => 0, clearTimeout: (i) => { timers[i] = null; }, setTimeout: (run) => timers.push(run) - 1 },
  });
  const realNow = performance.now;
  performance.now = () => clock;
  const settle = () => { while (frames.length) frames.shift()(); timers.splice(0).forEach((run) => run?.()); };
  try {
    const sent = [];
    startPageSpeed({
      isPhone: () => false,
      pageOf: (p) => { if (p === "/broken") throw new Error("no"); return p.replace(/\/\d+/g, "/:id"); },
      send: (rows) => { sent.push(...rows); throw new Error("offline"); },
    });
    clock = 700; settle();
    clock = 1000; history.pushState(null, "", "/orders/12");
    clock = 1300; settle();
    history.pushState(null, "", "/orders/12?status=open"); settle();
    history.pushState(null, "", "/broken"); settle();
    globalThis.document.hidden = true;
    heard["doc visibilitychange"].forEach((run) => run());
    assert.deepEqual(sent.map((x) => [x.page, x.n, x.total_ms]), [["/start", 1, 700], ["/orders/:id", 1, 300]]);
    assert.equal(calls.length, 3, "every click went through");
  } finally { performance.now = realNow; }
});

test("a window that is not being drawn still finishes: the wait for a frame gives way to a short timer", () => {
  // No frame ever comes (a covered window, a pane that is not shown): the timer runs it, once.
  let ran = 0; const timers = [];
  afterPaintOrWait(() => {}, (run, ms) => timers.push({ run, ms }), () => { ran += 1; });
  assert.equal(ran, 0, "nothing before either comes");
  assert.equal(timers[0].ms, FRAME_WAIT_MS);
  timers[0].run();
  assert.equal(ran, 1);

  // The frame comes first (the ordinary case): it runs then, and the timer that fires later does nothing more.
  ran = 0; const frames = [], later = [];
  afterPaintOrWait((run) => frames.push(run), (run) => later.push(run), () => { ran += 1; });
  frames.shift()(); frames.shift()();
  assert.equal(ran, 1, "after the second frame, as before");
  later[0]();
  assert.equal(ran, 1, "never twice");
  assert.ok(FRAME_WAIT_MS <= 500, "short enough that it cannot hide a slow page");
});

test("rows from the supply chain frame join this page's own, under this page's device", () => {
  const r = rig();
  r.setPhone(true);
  const row = { page: "/scm/sales-orders/:id", device: "desktop", n: 1, total_ms: 4000, worst_ms: 4000, slow_n: 1, stuck_n: 0 };
  r.speed.takeRows([row]);
  r.speed.takeRows([{ ...row, total_ms: 1000, worst_ms: 1000, slow_n: 0, extra: "no" }]);
  assert.deepEqual(r.rows(), [{ page: "/scm/sales-orders/:id", device: "phone", n: 2, total_ms: 5000, worst_ms: 4000, slow_n: 1, stuck_n: 0 }]);
});

test("a row from the frame that is not one, or names a record, is left out", () => {
  const r = rig();
  const row = { page: "/scm/grns", n: 1, total_ms: 1, worst_ms: 1, slow_n: 0, stuck_n: 0 };
  for (const bad of [null, "x", [null], [{ ...row, page: "/scm/sales-orders/TC-SO-2611-913" }], [{ ...row, n: -1 }], [{ ...row, total_ms: 1.5 }], [{ ...row, page: 5 }]]) r.speed.takeRows(bad);
  assert.deepEqual(r.rows(), []);
});

const entry = (path, duration, changes = {}) => ({ name: `https://engine.example${path}`, initiatorType: "fetch", startTime: 100, duration, responseStatus: 200, ...changes });

test("only an address pattern leaves the browser, and only for our own servers", () => {
  const pattern = (address) => requestPattern(address, "https://erp.example");
  assert.equal(pattern("https://engine.example/api/scm/mfg-sales-orders/TC-SO-2611-913?search=Tan"), "/api/scm/mfg-sales-orders/:id");
  assert.equal(pattern("/api/units/ZZ-1/photos"), "/api/units/:id/photos");
  assert.equal(pattern("/api/suppliers/CUS%20WARDROBE"), "/api/suppliers/:id");
  for (const address of ["https://maps.example/tiles/1", "/assets/index-abc.js", "/api/page-speed"]) assert.equal(pattern(address), null, address);
});

test("every request counts, and a slow or failed one is named by the page it was asked from", () => {
  const r = rig();
  r.speed.openPage("/first"); r.pass(1000); r.speed.openPage("/second"); r.pass(600); r.rows();
  r.speed.noteRequest(entry("/api/a/1", 3000, { startTime: 900 }));
  r.speed.noteRequest(entry("/api/b", 1600, { startTime: 1200 }));
  r.speed.noteRequest(entry("/api/c", 40, { startTime: 1200, responseStatus: 503 }));
  r.speed.noteRequest(entry("/api/d", 40, { startTime: 1200, responseStatus: 403 }));
  r.speed.noteRequest(entry("/api/e", 3_600_000, { startTime: 1200 }));
  r.speed.flush(false);
  assert.deepEqual(r.sent[1], { rows: [], leaving: false, requests: { n: 4, over_1500: 2, over_2000: 1, failed_n: 1, slow: [
    { page: "/first", device: "desktop", path: "/api/a/:id", slow_n: 1, failed_n: 0, worst_ms: 3000 },
    { page: "/second", device: "desktop", path: "/api/c", slow_n: 0, failed_n: 1, worst_ms: 40 },
  ] } });
  r.speed.flush(false);
  assert.equal(r.sent.length, 2);
});

test("the requests of a frame are added to this page's own, and nonsense from it is left out", () => {
  const r = rig();
  const slow = { page: "/scm/sales-orders/:id", device: "desktop", path: "/api/scm/mfg-sales-orders/:id", slow_n: 1, failed_n: 0, worst_ms: 4000 };
  const asked = { n: 10, over_1500: 2, over_2000: 1, failed_n: 0, slow: [slow] };
  r.setPhone(true);
  r.speed.takeRows([], asked);
  r.speed.takeRows([], { ...asked, slow: [{ ...slow, worst_ms: 9000 }, { ...slow, path: "/api/x?token=abc" }, { ...slow, slow_n: "1" }, null] });
  for (const bad of [undefined, null, "x", { ...asked, n: -1 }, { ...asked, slow: "x" }]) r.speed.takeRows([], bad);
  r.speed.flush(false);
  assert.deepEqual(r.sent[0].requests, { n: 20, over_1500: 4, over_2000: 2, failed_n: 0, slow: [{ ...slow, device: "phone", slow_n: 2, worst_ms: 9000 }] });
});
