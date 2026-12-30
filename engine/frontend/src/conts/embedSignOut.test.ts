// Property OS signing out empties this frame's own sign-in and kept copies, so the next person starts clean.
import { afterEach, describe, expect, it, vi } from "vitest";

const cleared = vi.hoisted(() => ({ token: vi.fn(), copies: vi.fn() }));
vi.mock("../api/client", () => ({ tokenStore: { clear: cleared.token, set: vi.fn() }, passStore: { set: vi.fn() } }));
vi.mock("../lib/query-persist", () => ({ clearQuerySnapshots: cleared.copies }));

afterEach(() => { vi.unstubAllGlobals(); vi.resetModules(); });

describe("conts:sign-out", () => {
  it("clears the sign-in for Property OS, and answers; another page is ignored", async () => {
    const listeners: Array<(e: unknown) => void> = [];
    const parent = { postMessage: vi.fn() };
    const win = {
      self: {}, top: {}, parent, location: { pathname: "/", search: "", origin: "https://engine.example" },
      history: { pushState: vi.fn(), replaceState: vi.fn() }, setInterval: vi.fn(), clearInterval: vi.fn(),
      addEventListener: (type: string, f: (e: unknown) => void) => { if (type === "message") listeners.push(f); },
      dispatchEvent: vi.fn(),
    };
    vi.stubGlobal("window", win);
    vi.stubGlobal("document", { referrer: "", documentElement: { classList: { add: vi.fn() }, dataset: {} }, addEventListener: vi.fn(), querySelector: () => null });
    const { listenForContsNavigation } = await import("./embed");
    listenForContsNavigation();
    const send = (origin: string) => listeners.forEach((f) => f({ origin, data: { type: "conts:sign-out" } }));
    send("https://elsewhere.example");
    expect(cleared.token).not.toHaveBeenCalled();
    send("https://erp.theconts.com");
    expect(cleared.token).toHaveBeenCalled();
    expect(cleared.copies).toHaveBeenCalled();
    expect(parent.postMessage).toHaveBeenCalledWith({ type: "conts:cleared" }, "https://erp.theconts.com");
  });
});
