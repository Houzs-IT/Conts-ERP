import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const HOUR = 60 * 60_000;
let loadedFor = 3 * HOUR;

function setHidden(hidden: boolean) {
  Object.defineProperty(document, "hidden", { configurable: true, get: () => hidden });
  document.dispatchEvent(new Event("visibilitychange"));
}

async function openTab() {
  vi.resetModules();
  const lib = await import("./newVersion");
  const { correlatedFetch, uploadSentOff } = await import("./requestCorrelation");
  const { holdUnsavedWork } = await import("./unsavedWork");
  const reload = vi.fn();
  let version: string | null = "v2";
  const watch = lib.watchQuietMoments({ newer: () => version, ageMs: () => loadedFor, reload });
  const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);
  const away = async (ms: number) => {
    setHidden(true);
    await pass(ms);
    setHidden(false);
  };
  return { lib, watch, reload, pass, away, correlatedFetch, uploadSentOff, holdUnsavedWork, setVersion: (v: string | null) => { version = v; } };
}

const add = <K extends keyof HTMLElementTagNameMap>(tag: K, type?: string): HTMLElementTagNameMap[K] => {
  const el = document.createElement(tag);
  if (type) el.setAttribute("type", type);
  document.body.appendChild(el);
  return el;
};

describe("a new version taken while the person stays on the page", () => {
  let open: { watch: { stop: () => void } } | null = null;
  const start = async () => {
    const tab = await openTab();
    open = tab;
    return tab;
  };

  beforeEach(() => {
    vi.useFakeTimers();
    loadedFor = 3 * HOUR;
    sessionStorage.clear();
    window.history.replaceState(null, "", "/scm/grns");
  });
  afterEach(() => {
    open?.watch.stop();
    open = null;
    vi.useRealTimers();
    vi.unstubAllGlobals();
    setHidden(false);
    document.body.innerHTML = "";
  });

  it("on coming back after two minutes away, not after less", async () => {
    const { away, reload, lib } = await start();
    await away(lib.BACK_AFTER_MS - 1_000);
    expect(reload).not.toHaveBeenCalled();
    await away(lib.BACK_AFTER_MS);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("when the newer version is only learned just after coming back, unless a touch came first", async () => {
    const { away, reload, watch, setVersion, lib } = await start();
    setVersion(null);
    await away(lib.BACK_AFTER_MS);
    setVersion("v2");
    document.dispatchEvent(new Event("pointerdown"));
    watch.arrived();
    expect(reload).not.toHaveBeenCalled();
    setVersion(null);
    await away(lib.BACK_AFTER_MS);
    setVersion("v2");
    watch.arrived();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("after ten minutes without a touch; a touch starts them again", async () => {
    const { pass, reload, lib } = await start();
    await pass(lib.IDLE_AFTER_MS - 60_000);
    document.dispatchEvent(new Event("keydown"));
    await pass(lib.IDLE_AFTER_MS - 30_000);
    expect(reload).not.toHaveBeenCalled();
    await pass(60_000);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("never over typed text", async () => {
    const { pass, away, reload, lib } = await start();
    const box = add("input", "text");
    box.value = "half typed";
    box.dispatchEvent(new Event("input", { bubbles: true }));
    await pass(lib.IDLE_AFTER_MS + 60_000);
    await away(lib.BACK_AFTER_MS);
    expect(reload).not.toHaveBeenCalled();
  });

  it("never over a picked file, even once its input has left the page", async () => {
    const { pass, away, reload, lib } = await start();
    const input = add("input", "file");
    input.dispatchEvent(new Event("change", { bubbles: true }));
    input.remove();
    await pass(lib.IDLE_AFTER_MS + 60_000);
    await away(lib.BACK_AFTER_MS);
    expect(reload).not.toHaveBeenCalled();
  });

  it("never over a save or an XHR upload on its way, nor just after", async () => {
    const { away, reload, lib, correlatedFetch, uploadSentOff } = await start();
    let answer: (r: Response) => void = () => {};
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>((done) => { answer = done; })));
    const save = correlatedFetch("/api/x", { method: "POST", body: "{}" });
    await away(lib.BACK_AFTER_MS);
    expect(reload).not.toHaveBeenCalled();
    answer(new Response("{}"));
    await save;
    const uploaded = uploadSentOff();
    await away(lib.BACK_AFTER_MS);
    expect(reload).not.toHaveBeenCalled();
    uploaded();
    await away(lib.BACK_AFTER_MS);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("not in a page loaded less than two hours ago", async () => {
    loadedFor = 2 * HOUR - 1;
    const { pass, away, reload, lib } = await start();
    await pass(lib.IDLE_AFTER_MS + 60_000);
    await away(lib.BACK_AFTER_MS);
    expect(reload).not.toHaveBeenCalled();
  });

  it("not a version this tab has already tried", async () => {
    sessionStorage.setItem("conts-engine-version-tried", "v2");
    const { away, reload, lib } = await start();
    await away(lib.BACK_AFTER_MS);
    expect(reload).not.toHaveBeenCalled();
  });

  it("not on a phone screen that cannot be brought back", async () => {
    const { away, reload, lib } = await start();
    const drop = lib.registerScreenKeeper(() => null);
    await away(lib.BACK_AFTER_MS);
    expect(reload).not.toHaveBeenCalled();
    drop();
    await away(lib.BACK_AFTER_MS);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("brings the phone back to the same screen afterwards, on the same address only", async () => {
    const before = (await start()).lib;
    before.registerScreenKeeper(() => ({ tab: "orders", screen: { t: "so-detail", docNo: "SO-1" } }));
    before.keepScreen();
    vi.resetModules();
    const after = await import("./newVersion");
    expect(after.keptScreen()).toEqual({ tab: "orders", screen: { t: "so-detail", docNo: "SO-1" } });
    after.forgetKeptScreen();
    expect(after.keptScreen()).toBeNull();

    before.keepScreen();
    window.history.replaceState(null, "", "/scm/suppliers");
    vi.resetModules();
    expect((await import("./newVersion")).keptScreen()).toBeNull();
  });
});
