// node --test src/lib/dashboardPaint.test.mjs. The Dashboard paints once, and never says "none" before it knows
// (walks W7-7, W7-8; src/lib/dashboardPaint.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { firstPaintReady, FIRST_PAINT_WAIT_MS, channelCard, failureBanner } = await import('./dashboardPaint.ts');

const waiting = { data: null, loading: true, error: null };
const answered = (data = {}) => ({ data, loading: false, error: null });
const failed = { data: null, loading: false, error: 'The server did not answer.' };

test('the page waits for every first read, then paints once', () => {
  assert.equal(firstPaintReady([answered(), waiting, answered()]), false);
  assert.equal(firstPaintReady([answered(), answered(), answered()]), true);
  // A failed read has answered too: the page paints and says what failed.
  assert.equal(firstPaintReady([answered(), failed]), true);
  // A read that already holds an answer (earlier this visit, or saved) does not hold the page back while it refreshes.
  assert.equal(firstPaintReady([{ data: {}, loading: true, error: null }]), true);
  // A read the person is not given (path null) is not loading.
  assert.equal(firstPaintReady([{ data: null, loading: false, error: null }]), true);
});

test('one slow read holds the page back only briefly', () => {
  // Past this wait the groups that answered paint; the read still out keeps its own skeleton (DashboardPage).
  assert.ok(FIRST_PAINT_WAIT_MS > 0 && FIRST_PAINT_WAIT_MS <= 2000);
});

test('the channel card says nothing before the first answer, and never "none" for a failed read', () => {
  assert.equal(channelCard({ ready: false, read: answered({ channels: [] }), restricted: false, rows: 0 }), 'waiting');
  assert.equal(channelCard({ ready: true, read: waiting, restricted: false, rows: 0 }), 'waiting');
  assert.equal(channelCard({ ready: true, read: failed, restricted: false, rows: 0 }), 'failed');
  assert.equal(channelCard({ ready: true, read: answered({ channels: [] }), restricted: true, rows: 0 }), 'restricted');
  assert.equal(channelCard({ ready: true, read: answered({ channels: [] }), restricted: false, rows: 0 }), 'empty');
  assert.equal(channelCard({ ready: true, read: answered({ channels: [{}] }), restricted: false, rows: 1 }), 'rows');
});

test('the failure banner claims earlier figures only when some are on screen', () => {
  assert.equal(failureBanner([answered(), answered()]), null);
  assert.equal(failureBanner([answered(), failed]), 'Some figures could not load. The server did not answer.');
  assert.equal(failureBanner([{ data: {}, loading: false, error: 'Offline.' }]), 'Showing the last figures we have. Offline.');
});
