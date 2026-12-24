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
import { installNumberWheelGuard } from './lib/numberWheel';
import { indexedDbBackend, setSnapshotBackend } from './lib/snapshots';
import { installActionGuard } from './lib/snapshotView';
import { signInToEngineAtLoad } from './lib/engineSignIn';

signInToEngineAtLoad(window.location.pathname);
initTheme();
installNumberWheelGuard();
setSnapshotBackend(indexedDbBackend());
installActionGuard();

const CHUNK_ERROR = /Failed to fetch dynamically imported module|error loading dynamically imported module|Importing a module script failed|ChunkLoadError|Loading (?:CSS )?chunk \S+ failed|Unable to preload CSS/i;
function healChunkError(reason: unknown): boolean {
  const msg = String((reason as { message?: string })?.message ?? reason ?? '');
  if (!CHUNK_ERROR.test(msg)) return false;
  if (hasUnsavedWork()) { window.dispatchEvent(new Event(NEW_VERSION_EVENT)); return false; }
  try {
    const last = Number(sessionStorage.getItem('chunk-reload-at') ?? 0);
    if (Date.now() - last < 10000) return false;
    sessionStorage.setItem('chunk-reload-at', String(Date.now()));
    window.location.reload();
    return true;
  } catch { return false; }
}
window.addEventListener('vite:preloadError', e => { if (healChunkError((e as unknown as { payload?: unknown }).payload)) e.preventDefault(); });
window.addEventListener('unhandledrejection', e => healChunkError(e.reason));

if (window.location.hash.startsWith('#/')) window.history.replaceState(null, '', window.location.hash.slice(1));

createRoot(document.getElementById('root')!).render(
  <React.StrictMode><CrashScreen><BrowserRouter><App /></BrowserRouter></CrashScreen></React.StrictMode>
);
