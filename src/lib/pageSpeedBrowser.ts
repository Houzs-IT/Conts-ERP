// The page timing meter wired to this app. Loaded on its own, after the app is mounted (pageSpeedStart.ts).
import { startPageSpeed } from '../../engine/frontend/src/conts/page-speed';
import { pageOf } from './pageOf';
import { readDevice } from './deviceClass';

export const start = () => startPageSpeed({
  pageOf,
  isPhone: () => readDevice().cls === 'phone',
  // Not through api.ts: it must not count itself, sign anyone out, show an error or try again.
  send: (rows, _leaving, requests) => {
    void fetch('/api/page-speed', { method: 'POST', keepalive: true, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ rows, ...(requests && { requests }) }) })
      .catch(() => { /* lost timings are not worth a message */ });
  },
});
