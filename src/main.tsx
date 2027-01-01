import React from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import App from './App';
import { CrashScreen } from './components/CrashScreen';
import './styles/tokens.css';
import './styles/devices.css';
import './styles/theme-dark.css';
import './styles/hover.css';
import { initTheme } from './lib/theme';
import { hasUnsavedWork, NEW_VERSION_EVENT } from './lib/unsavedWork';
import { savingNow } from './lib/onTheWay';
import { fetchingQuietly } from './lib/quietImport';
import { reloadStarted } from './lib/lazyPage';
import { installNumberWheelGuard } from './lib/numberWheel';
import { indexedDbBackend, setSnapshotBackend } from './lib/snapshots';
import { installActionGuard } from './lib/snapshotView';
import { columnWidths } from './lib/columnWidths';
import { installColumnResize } from '../engine/frontend/src/lib/columnResize';
import { signInToEngineAtLoad } from './lib/engineSignIn';
import { isMeterFailure, loadPageSpeed } from './lib/pageSpeedStart';
import { startSystemUpgrade, throughMaintenance } from '../engine/frontend/src/conts/system-upgrade/start';

// Before any request of the app: docs/MAINTENANCE-SWITCH.md.
const ownFetch = window.fetch.bind(window);
window.fetch = (input, init) => throughMaintenance(ownFetch, input, init);
startSystemUpgrade({ send: ownFetch, bars: true, apart: () => window.location.pathname.startsWith('/book/'), onChange: () => window.dispatchEvent(new Event('conts:maintenance')) });

// Faults on this screen reach IT (lib/errorReporter.ts), loaded beside the app to keep the first download small.
import('./lib/errorReporter').then(m => m.installErrorReporting()).catch(() => {});
signInToEngineAtLoad(window.location.pathname);
initTheme();
installNumberWheelGuard();
installColumnResize(columnWidths);
// The main screens' saved answers (lib/snapshots.ts), read now so they are ready when the session arrives; and the
// guard that keeps actions disabled while one is on screen (lib/snapshotView.ts).
setSnapshotBackend(indexedDbBackend());
installActionGuard();

// Self-heal after a deploy. Pages are lazy-loaded, so a browser holding a stale
// index.html asks for an old chunk hash that no longer exists; Cloudflare Pages
// serves index.html for it and the import fails with a MIME/"failed to fetch
// dynamically imported module" error. Reload once to pick up the fresh
// index.html + chunk names. The sessionStorage guard prevents a reload loop if
// the failure is real (e.g. truly offline). Covers both Vite's preloadError and
// the raw rejected dynamic import.
// Only a failed chunk load counts: a plain "Failed to fetch" is any request that did not reach the server (an API call
// on a weak connection), and reloading for it threw typed work away (Houzs c9ad7527a, Hookka 44b86b3c4).
const CHUNK_ERROR = /Failed to fetch dynamically imported module|error loading dynamically imported module|Importing a module script failed|ChunkLoadError|Loading (?:CSS )?chunk \S+ failed|Unable to preload CSS/i;
function healChunkError(reason: unknown): boolean {
  const msg = String((reason as { message?: string })?.message ?? reason ?? '');
  if (!CHUNK_ERROR.test(msg) || isMeterFailure(msg)) return false;
  // A file nobody asked for (menu hover): leave the page alone; the screen's own download tries again when opened.
  if (fetchingQuietly(window.location.pathname)) return false;
  // A form holds unsaved typing, or a save is on its way: reloading would lose it. Say so instead (UpdateNotice).
  if (hasUnsavedWork() || savingNow(performance.now())) { window.dispatchEvent(new Event(NEW_VERSION_EVENT)); return false; }
  try {
    // Loop-safe: reload at most once per 10s. A genuine offline failure then
    // stops reloading; a stale-chunk failure heals on the first reload.
    const last = Number(sessionStorage.getItem('chunk-reload-at') ?? 0);
    if (Date.now() - last < 10000) return false;
    sessionStorage.setItem('chunk-reload-at', String(Date.now()));
    reloadStarted();
    window.location.reload();
    return true;
  } catch { return false; /* storage blocked: skip the reload rather than risk a loop */ }
}
// Swallow the error only when a reload is on its way: the screen then stays loading until it happens (lib/lazyPage.ts).
// Left alone it reaches CrashScreen, which offers Reload.
window.addEventListener('vite:preloadError', e => { if (healChunkError((e as unknown as { payload?: unknown }).payload)) e.preventDefault(); });
window.addEventListener('unhandledrejection', e => healChunkError(e.reason));

// Addresses used to carry the screen after a '#' (/#/owners/5). Links already sent by email, WhatsApp or saved as
// bookmarks still do, so they are moved to the plain address before the app reads it.
if (window.location.hash.startsWith('#/')) window.history.replaceState(null, '', window.location.hash.slice(1));

createRoot(document.getElementById('root')!).render(
  <React.StrictMode><CrashScreen><BrowserRouter><App /></BrowserRouter></CrashScreen></React.StrictMode>
);

// Page timings (lib/pageSpeedStart.ts), on the live addresses only: not from local development, staging or a preview.
if (import.meta.env.PROD && /(^|\.)(theconts\.com|dreamcrafter\.my)$/i.test(window.location.hostname)) void loadPageSpeed();
