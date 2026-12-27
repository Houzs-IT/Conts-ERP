// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, renderHook } from "@testing-library/react";
import { holdUnsavedWork } from "../lib/unsavedWork";
import { useIsMobile } from "./useIsMobile";

const pointer = (coarse: boolean) =>
  vi.stubGlobal("matchMedia", (q: string) => ({ matches: coarse && q === "(pointer: coarse)", addEventListener() {}, removeEventListener() {} }));
const width = (w: number) => vi.stubGlobal("innerWidth", w);
const resize = (w: number) =>
  act(() => {
    width(w);
    window.dispatchEvent(new Event("resize"));
  });
const navigate = (event: string) =>
  act(async () => {
    window.dispatchEvent(new Event(event));
    await new Promise((done) => setTimeout(done, 5));
  });

/** A field the person types into, then leaves (the keyboard goes down). */
function type(value: string): HTMLInputElement {
  const input = document.body.appendChild(document.createElement("input"));
  input.value = value;
  input.dispatchEvent(new Event("input", { bubbles: true }));
  return input;
}

function open(width0: number) {
  pointer(true);
  width(width0);
  return renderHook(() => useIsMobile()).result;
}

beforeEach(() => {
  document.body.innerHTML = "";
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  sessionStorage.clear();
  document.body.innerHTML = "";
});

describe("useIsMobile and a frame that is not on screen", () => {
  it("decides nothing at width 0 and takes the tree from the first real width", () => {
    const result = open(0);
    resize(1280);
    expect(result.current).toBe(false);
    cleanup();

    const phone = open(0);
    resize(390);
    expect(phone.current).toBe(true);
  });

  it("does not fall back to the phone tree when the frame is hidden", () => {
    const result = open(1280);
    resize(0);
    expect(result.current).toBe(false);
  });

  it("follows the width the frame is shown with after it was hidden", () => {
    const result = open(800);
    resize(0);
    expect(result.current).toBe(true);
    resize(1280);
    expect(result.current).toBe(false);
  });
});

describe("useIsMobile and a fold", () => {
  it("follows a rotation when nothing is being edited", () => {
    const result = open(820);
    resize(1180);
    expect(result.current).toBe(false);
    resize(820);
    expect(result.current).toBe(true);
  });

  it("keeps the tree while something typed is on screen, and lets go once it is gone", async () => {
    const result = open(344);
    const input = type("Unit 12");
    resize(1100);
    expect(result.current).toBe(true);
    input.remove();
    await navigate("popstate");
    expect(result.current).toBe(false);
  });

  it("does not count a field that was cleared again", () => {
    const result = open(344);
    const input = type("abc");
    input.value = "";
    resize(1100);
    expect(result.current).toBe(false);
  });

  it("keeps the tree while the keyboard is up", () => {
    const result = open(1280);
    document.body.appendChild(document.createElement("textarea")).focus();
    resize(800);
    expect(result.current).toBe(false);
  });

  it.each([
    ['<div role="dialog">Assign</div>'],
    ['<div class="sheet-bd">Filters</div>'],
  ])("keeps the tree while a sheet is open: %s", async (html) => {
    const result = open(344);
    document.body.innerHTML = html;
    resize(1100);
    expect(result.current).toBe(true);
    document.body.innerHTML = "";
    await navigate("conts:moved");
    expect(result.current).toBe(false);
  });

  it("is not held by a drawer that is closed but still in the page", () => {
    const result = open(344);
    document.body.innerHTML = '<div role="dialog" style="pointer-events: none">closed</div><div role="dialog" aria-hidden="true">closed</div>';
    resize(1100);
    expect(result.current).toBe(false);
  });

  it("keeps the tree while a screen says it holds unsaved work, such as photos taken", () => {
    const result = open(344);
    const release = holdUnsavedWork();
    resize(1100);
    expect(result.current).toBe(true);
    release();
  });

  it("gives every caller the same tree, however late it mounts", () => {
    const gate = open(344);
    type("half done");
    resize(1100);
    const page = renderHook(() => useIsMobile()).result;
    expect(page.current).toBe(gate.current);
    expect(page.current).toBe(true);
  });

  it("keeps a mouse on the desktop tree at any width", () => {
    pointer(false);
    width(500);
    const { result } = renderHook(() => useIsMobile());
    expect(result.current).toBe(false);
    resize(300);
    expect(result.current).toBe(false);
  });
});
