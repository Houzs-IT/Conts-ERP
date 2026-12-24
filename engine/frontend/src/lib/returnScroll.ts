import { useEffect } from "react";

export const RETURN_SCROLL_KEY = "houzs.returnScroll.v1";
const FRESH_MS = 30 * 60 * 1000;
const MAX_ENTRIES = 20;

type Entry = { main: number; window: number; at: number };

function readAll(): Record<string, Entry | undefined> {
  try {
    const raw = sessionStorage.getItem(RETURN_SCROLL_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, Entry | undefined>) : {};
  } catch {
    return {};
  }
}

const here = (): string => `${window.location.pathname}${window.location.search}`;
const scroller = (): HTMLElement | null => document.querySelector("main");

export function rememberReturnScroll(href: string = here()): void {
  try {
    const all = readAll();
    all[href] = { main: scroller()?.scrollTop ?? 0, window: window.scrollY, at: Date.now() };
    const kept = Object.entries(all)
      .filter((e): e is [string, Entry] => e[1] != null)
      .sort((a, b) => b[1].at - a[1].at)
      .slice(0, MAX_ENTRIES);
    sessionStorage.setItem(RETURN_SCROLL_KEY, JSON.stringify(Object.fromEntries(kept)));
  } catch {
    // storage disabled — the page simply opens at the top
  }
}

export function takeReturnScroll(href: string = here()): { main: number; window: number } | null {
  try {
    const all = readAll();
    const hit = all[href];
    if (!hit) return null;
    delete all[href];
    sessionStorage.setItem(RETURN_SCROLL_KEY, JSON.stringify(all));
    return Date.now() - Number(hit.at) <= FRESH_MS ? { main: Number(hit.main) || 0, window: Number(hit.window) || 0 } : null;
  } catch {
    return null;
  }
}

export const RETURN_PICKS_KEY = "houzs.returnPicks.v1";

export type ReturnPicks = { lines: number[]; entries: string[] };
type PicksEntry = ReturnPicks & { at: number };

function readPicks(): Record<string, PicksEntry | undefined> {
  try {
    const raw = sessionStorage.getItem(RETURN_PICKS_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, PicksEntry | undefined>) : {};
  } catch {
    return {};
  }
}

export function rememberReturnPicks(picks: ReturnPicks, href: string = here()): void {
  try {
    const all = readPicks();
    all[href] = { lines: [...picks.lines], entries: [...picks.entries], at: Date.now() };
    const kept = Object.entries(all)
      .filter((e): e is [string, PicksEntry] => e[1] != null)
      .sort((a, b) => b[1].at - a[1].at)
      .slice(0, MAX_ENTRIES);
    sessionStorage.setItem(RETURN_PICKS_KEY, JSON.stringify(Object.fromEntries(kept)));
  } catch {
    // storage disabled — the page simply comes back unticked
  }
}

export function peekReturnPicks(href: string = here()): ReturnPicks | null {
  const hit = readPicks()[href];
  if (!hit || !(Date.now() - Number(hit.at) <= FRESH_MS)) return null;
  const lines = Array.isArray(hit.lines) ? hit.lines.filter((n): n is number => Number.isInteger(n)) : [];
  const entries = Array.isArray(hit.entries) ? hit.entries.filter((s): s is string => typeof s === "string") : [];
  return { lines, entries };
}

export function dropReturnPicks(href: string = here()): void {
  try {
    const all = readPicks();
    if (!(href in all)) return;
    delete all[href];
    sessionStorage.setItem(RETURN_PICKS_KEY, JSON.stringify(all));
  } catch {
    // storage disabled — nothing was kept
  }
}

export function useReturnScroll(ready: boolean): void {
  useEffect(() => {
    if (!ready) return;
    const spot = takeReturnScroll();
    if (!spot) return;
    let tries = 0;
    const apply = () => {
      const main = scroller();
      if (main) main.scrollTop = spot.main;
      if (spot.window) window.scrollTo(0, spot.window);
      tries += 1;
      const held = !main || Math.abs(main.scrollTop - spot.main) < 2;
      if (!held && tries < 20) requestAnimationFrame(apply);
    };
    requestAnimationFrame(apply);
  }, [ready]);
}
