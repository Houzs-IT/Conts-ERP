import { act, cleanup, render } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { latestBuildIdFrom, useVersionCheck } from "./useVersionCheck";

// A new build is detected by the id each build writes to version.json, the same
// one it stamps into its page. Chunk names cannot tell: the first one keeps its
// hash across builds, so the prompt once went silently dead for everyone.
describe("useVersionCheck build-id parsing", () => {
  it("reads the build id", () => {
    expect(latestBuildIdFrom('{"version":"mucdr5ss"}')).toBe("mucdr5ss");
  });

  it("never reads anything else as a new build", () => {
    // A site without the file answers with the app's own page.
    expect(latestBuildIdFrom('<!doctype html><meta name="houzs-build-id" content="mucdr5ss">')).toBeNull();
    for (const body of ["", "null", "{}", '{"version":""}', '{"version":5}']) expect(latestBuildIdFrom(body)).toBeNull();
  });
});

// The banner only helps if it is up BEFORE the operator clicks into a module
// this tab has never opened — that click is what fetches a chunk the deploy may
// have taken away. At the old 5-minute cadence, against ~30-70 merges a day
// and 100+ code-split routes, it usually was not: a live audit caught five
// 404-then-reload flashes in one session. These pin the two things that shrank
// the window, because both are silent when they regress.
describe("useVersionCheck detection window", () => {
  const BOOT_ID = "boot0000";
  const versionFile = (version: string) => JSON.stringify({ version });
  const fetchMock = vi.fn();
  let bootMeta: HTMLMetaElement;
  let lastUpdateReady = false;

  function Harness({ routeKey }: { routeKey: string }) {
    lastUpdateReady = useVersionCheck({ routeKey }).updateReady;
    return null;
  }

  beforeEach(() => {
    vi.useFakeTimers();
    lastUpdateReady = false;
    // The build this tab BOOTED with — read at call time by bootBuildId().
    bootMeta = document.createElement("meta");
    bootMeta.name = "houzs-build-id";
    bootMeta.content = BOOT_ID;
    document.head.appendChild(bootMeta);
    fetchMock.mockReset().mockResolvedValue({
      ok: true,
      // Same build as boot, so updateReady stays false and the hook keeps
      // checking — this measures cadence, not detection.
      text: async () => versionFile(BOOT_ID),
    });
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    cleanup();
    bootMeta.remove();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  const flush = async () => {
    await act(async () => {
      for (let i = 0; i < 10; i += 1) await Promise.resolve();
    });
  };

  it("checks once on mount, not twice", async () => {
    // The polling effect already fires one check on mount; the navigation
    // effect must not fire a second identical request behind it.
    render(createElement(Harness, { routeKey: "/scm/sales-orders" }));
    await flush();

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("polls once a minute, not once every five", async () => {
    render(createElement(Harness, { routeKey: "/scm/sales-orders" }));
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    await act(async () => {
      vi.advanceTimersByTime(60_000);
      for (let i = 0; i < 10; i += 1) await Promise.resolve();
    });

    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("checks on navigation, without waiting for the next tick of the poll", async () => {
    const view = render(createElement(Harness, { routeKey: "/scm/sales-orders" }));
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // No timer advance: this is the click into a module the tab has not opened.
    view.rerender(createElement(Harness, { routeKey: "/scm/purchase-invoices" }));
    await flush();

    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("does not restart the poll clock on every navigation", async () => {
    // Taking routeKey as a dependency of the polling effect would rebuild the
    // interval on each click, so an operator who navigates every 59 seconds
    // would never reach a periodic check at all.
    const view = render(createElement(Harness, { routeKey: "/a" }));
    await flush();

    for (const path of ["/b", "/c", "/d"]) {
      await act(async () => {
        vi.advanceTimersByTime(20_000);
        for (let i = 0; i < 10; i += 1) await Promise.resolve();
      });
      view.rerender(createElement(Harness, { routeKey: path }));
      await flush();
    }

    // 1 mount + 3 navigations + the 60s interval tick that survived them.
    expect(fetchMock).toHaveBeenCalledTimes(5);
  });

  it("goes on checking after finding one, so a later build is learned too", async () => {
    let version: string | null = null;
    function Watching() {
      version = useVersionCheck({ routeKey: "/a" }).version;
      return null;
    }
    fetchMock.mockResolvedValue({ ok: true, text: async () => versionFile("newbuild2") });
    render(createElement(Watching));
    await flush();
    expect(version).toBe("newbuild2");

    fetchMock.mockResolvedValue({ ok: true, text: async () => versionFile("newbuild3") });
    await act(async () => { vi.advanceTimersByTime(60_000); });
    await flush();
    expect(version).toBe("newbuild3");
  });

  it("flags updateReady when a newer build is live, from the small file and not the page", async () => {
    fetchMock.mockResolvedValue({ ok: true, text: async () => versionFile("newbuild9") });
    render(createElement(Harness, { routeKey: "/scm/sales-orders" }));
    await flush();

    expect(lastUpdateReady).toBe(true);
    expect(String(fetchMock.mock.calls[0]?.[0])).toMatch(/^\/version\.json\?/);
  });
});
