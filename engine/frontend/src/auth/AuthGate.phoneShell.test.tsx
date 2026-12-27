// @vitest-environment jsdom
// The gate tells the update banner whether the phone shell, with its tab bar, is what is on screen.
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, renderHook, render, screen } from "@testing-library/react";
import { usePhoneShellShown } from "../mobile/useIsMobile";
import { AuthGate } from "./AuthGate";

const auth = vi.hoisted(() => ({ user: null as null | { id: number } }));
vi.mock("./AuthContext", () => ({ useAuth: () => ({ user: auth.user, loading: false, hasUsers: true }) }));
vi.mock("../lib/branding", async (actual) => ({
  ...(await actual<typeof import("../lib/branding")>()),
  hostDefaultCompanyCode: () => "HOUZS",
}));
vi.mock("../mobile/MobileApp", () => ({ MobileApp: () => <p>phone shell</p> }));
vi.mock("../mobile/MobileLogin", () => ({ MobileLogin: () => <p>phone sign-in</p> }));

async function gate(user: { id: number } | null, width: number, text: string) {
  auth.user = user;
  vi.stubGlobal("innerWidth", width);
  vi.stubGlobal("matchMedia", (q: string) => ({ matches: q === "(pointer: coarse)", addEventListener() {}, removeEventListener() {} }));
  render(<AuthGate><p>desktop</p></AuthGate>);
  await screen.findByText(text);
  return renderHook(() => usePhoneShellShown()).result.current;
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("AuthGate and the phone shell", () => {
  it("says so while the phone shell is on screen", async () => {
    expect(await gate({ id: 1 }, 390, "phone shell")).toBe(true);
  });

  it("does not count the phone sign-in screen, which has no tab bar", async () => {
    expect(await gate(null, 390, "phone sign-in")).toBe(false);
  });

  it("does not count the desktop tree", async () => {
    expect(await gate({ id: 1 }, 1280, "desktop")).toBe(false);
  });
});
