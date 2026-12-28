export type ThemePref = 'light' | 'dark';
const KEY = 'theconts.theme';

function readPref(): string | null {
  try { return localStorage.getItem(KEY); } catch { return null; }
}
function writePref(v: ThemePref): void {
  try { localStorage.setItem(KEY, v); } catch { /* not saved; still applied for this tab */ }
}

export function getThemePref(): ThemePref {
  return readPref() === 'dark' ? 'dark' : 'light';
}

export function applyTheme(pref: ThemePref = getThemePref()): void {
  document.documentElement.dataset.theme = pref === 'dark' ? 'theconts-dark' : 'theconts';
}

export function setThemePref(pref: ThemePref): void {
  writePref(pref);
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (document.startViewTransition && !reduce) document.startViewTransition(() => applyTheme(pref));
  else applyTheme(pref);
}

export function initTheme(): void {
  applyTheme();
}

export const DARK_MODE_READY = false;
