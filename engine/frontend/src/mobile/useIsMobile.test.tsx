// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, renderHook } from "@testing-library/react";
import { useIsMobile } from "./useIsMobile";

const pointer = (coarse: boolean) =>
  vi.stubGlobal("matchMedia", (q: string) => ({ matches: coarse && q === "(pointer: coarse)", addEventListener() {}, removeEventListener() {} }));
const resize = (width: number) =>
  act(() => {
    vi.stubGlobal("innerWidth", width);
    window.dispatchEvent(new Event("resize"));
  });

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  sessionStorage.clear();
});

describe("useIsMobile and a fold", () => {
  it("keeps the phone tree when a folding phone is opened and shut", () => {
    pointer(true);
    vi.stubGlobal("innerWidth", 344);
    const { result } = renderHook(() => useIsMobile());
    expect(result.current).toBe(true);
    resize(1100);
    expect(result.current).toBe(true);
    resize(344);
    expect(result.current).toBe(true);
  });

  it("keeps the desktop tree when a tablet is turned upright", () => {
    pointer(true);
    vi.stubGlobal("innerWidth", 1280);
    const { result } = renderHook(() => useIsMobile());
    resize(800);
    expect(result.current).toBe(false);
  });

  it("keeps a mouse on the desktop tree at any width", () => {
    pointer(false);
    vi.stubGlobal("innerWidth", 500);
    const { result } = renderHook(() => useIsMobile());
    expect(result.current).toBe(false);
    resize(300);
    expect(result.current).toBe(false);
  });
});
