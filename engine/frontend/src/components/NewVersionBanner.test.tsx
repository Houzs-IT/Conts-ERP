import { readFileSync } from "node:fs";
import { join } from "node:path";
import { MemoryRouter } from "react-router-dom";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const { useVersionCheck } = vi.hoisted(() => ({
  useVersionCheck: vi.fn(() => ({ updateReady: false })),
}));
vi.mock("../hooks/useVersionCheck", () => ({ useVersionCheck }));
vi.mock("../lib/errorReporter", () => ({ reportClientError: vi.fn() }));

const src = (p: string) => readFileSync(join(process.cwd(), "src", p), "utf8");

/** Fresh module graph per test: lib/staleBuild's failure flag is a module-level
 *  latch, so one test tripping it would decide every later one. */
async function mount({ updateReady }: { updateReady: boolean }) {
  vi.resetModules();
  useVersionCheck.mockReturnValue({ updateReady });
  const stale = await import("../lib/staleBuild");
  const { NewVersionBanner } = await import("./NewVersionBanner");
  const dispose = stale.installChunkFailureWatch();
  render(
    <MemoryRouter>
      <NewVersionBanner />
    </MemoryRouter>,
  );
  return { dispose };
}

function dispatchPreloadError(message: string) {
  const event = new Event("vite:preloadError", { cancelable: true });
  (event as Event & { payload?: unknown }).payload = new Error(message);
  // act(): the store notifies from outside React (Vite's helper is not a React
  // event), which is exactly why the banner reads it through useSyncExternalStore.
  act(() => {
    window.dispatchEvent(event);
  });
}

const CHUNK_GONE =
  "Failed to fetch dynamically imported module: https://erp.houzscentury.com/assets3/purchase-order-pdf-AbC123.js";

describe("NewVersionBanner", () => {
  const disposers: Array<() => void> = [];
  afterEach(() => {
    while (disposers.length) disposers.pop()!();
    cleanup();
  });

  it("shows nothing when the build is current and nothing has failed", async () => {
    disposers.push((await mount({ updateReady: false })).dispose);
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("offers the upgrade when a poll finds a newer build", async () => {
    disposers.push((await mount({ updateReady: true })).dispose);
    expect(screen.getByText(/A newer version is ready/)).toBeTruthy();
    expect(screen.getByRole("button", { name: /Refresh now/ })).toBeTruthy();
  });

  it("appears on a FAILED dynamic import even when no poll has noticed yet", async () => {
    // The 55-site hole. An `await import()` inside an async click handler is
    // caught by that handler's own try/catch, so it reaches no error boundary
    // and no unhandledrejection listener: before this, an operator clicking
    // Print after a deploy got a raw "Failed to fetch dynamically imported
    // module: …/assets3/purchase-order-pdf-AbC123.js" toast, and clicking again
    // failed identically forever with nothing on screen offering a way out.
    disposers.push((await mount({ updateReady: false })).dispose);
    expect(screen.queryByRole("status")).toBeNull();

    dispatchPreloadError(CHUNK_GONE);

    expect(screen.getByText(/This tab is on an older version/)).toBeTruthy();
    expect(screen.getByText(/refresh to finish that action/)).toBeTruthy();
  });

  it("stays hidden when the failing module merely threw while evaluating", async () => {
    disposers.push((await mount({ updateReady: false })).dispose);
    dispatchPreloadError("Cannot read properties of undefined (reading 'jsPDF')");
    expect(screen.queryByRole("status")).toBeNull();
  });
});

describe("NewVersionBanner's Later", () => {
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it("hides the bar for half an hour, not for good", async () => {
    vi.useFakeTimers();
    const { dispose } = await mount({ updateReady: true });
    fireEvent.click(screen.getByRole("button", { name: "Later" }));
    expect(screen.queryByRole("status")).toBeNull();
    act(() => { vi.advanceTimersByTime(30 * 60_000); });
    expect(screen.getByRole("status")).toBeTruthy();
    dispose();
  });
});

describe("NewVersionBanner's Later and a failed action", () => {
  afterEach(cleanup);

  it("does not hide the message that comes afterwards", async () => {
    const { dispose } = await mount({ updateReady: true });
    fireEvent.click(screen.getByRole("button", { name: "Later" }));
    dispatchPreloadError(CHUNK_GONE);
    expect(screen.getByText(/refresh to finish that action/)).toBeTruthy();
    dispose();
  });
});

describe("NewVersionBanner and the phone shell", () => {
  afterEach(cleanup);

  async function classWith(shellShown: boolean): Promise<string> {
    vi.resetModules();
    useVersionCheck.mockReturnValue({ updateReady: true });
    const { useShowsPhoneShell } = await import("../mobile/useIsMobile");
    const { NewVersionBanner } = await import("./NewVersionBanner");
    function Gate() {
      useShowsPhoneShell(shellShown);
      return <NewVersionBanner />;
    }
    render(
      <MemoryRouter>
        <Gate />
      </MemoryRouter>,
    );
    return screen.getByRole("status").className;
  }

  it("stays above the tab bar at any width while the phone shell is on screen", async () => {
    expect(await classWith(true)).not.toContain("lg:bottom-6");
  });

  it("drops to the corner on a wide window with no phone shell, even on a touch device that opened narrow", async () => {
    vi.stubGlobal("innerWidth", 390);
    vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener() {}, removeEventListener() {} }));
    expect(await classWith(false)).toContain("lg:bottom-6");
    vi.unstubAllGlobals();
  });
});

describe("NewVersionBanner is mounted where BOTH surfaces see it", () => {
  it("is mounted from main.tsx and not from the desktop-only App", () => {
    // AuthGate renders MobileApp INSTEAD of App, so a mount inside App() reached
    // the desktop shell only and all 28 lazy mobile screens got no warning at
    // all — half the product, and the half used in the field.
    expect(src("main.tsx")).toContain("<NewVersionBanner />");
    expect(src("App.tsx")).not.toContain("<NewVersionBanner");
    expect(src("auth/AuthGate.tsx")).toContain("<MobileApp />");
  });
});

describe("NewVersionBanner on a phone covers no button", () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("is part of the page, at the top, and floats only on a wide window", async () => {
    disposers(await mount({ updateReady: true }));
    const classes = screen.getByRole("status").className.split(" ");
    expect(classes).not.toContain("fixed");
    expect(classes).toContain("lg:fixed");
    expect(classes).toContain("pt-[calc(env(safe-area-inset-top)+10px)]");
    const css = src("index.css");
    expect(css).toMatch(/#root > \[data-new-version\] \{[^}]*order: -1;/);
    expect(css).toMatch(/\.hz-m:not\(\[role="dialog"\]\)[^{]*\{[^}]*top: var\(--update-bar-h/);
  });

  it("is written in light text on its dark ground", async () => {
    disposers(await mount({ updateReady: true }));
    expect(screen.getByRole("status").innerHTML).not.toContain("text-ink-muted");
  });

  it("tells Property OS around it that a bar is showing, so only one is drawn", async () => {
    const postMessage = vi.fn();
    vi.stubGlobal("parent", { postMessage });
    disposers(await mount({ updateReady: true }));
    expect(postMessage).toHaveBeenCalledWith({ type: "conts:update-bar", shown: true }, "*");
    fireEvent.click(screen.getByRole("button", { name: "Later" }));
    expect(postMessage).toHaveBeenLastCalledWith({ type: "conts:update-bar", shown: false }, "*");
  });

  function disposers({ dispose }: { dispose: () => void }) {
    dispose();
  }
});
