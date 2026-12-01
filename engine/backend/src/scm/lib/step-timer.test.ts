import { describe, expect, test } from 'vitest';

import { createStepTimer, measureStep, serverTimingHeader } from './step-timer';

describe('createStepTimer', () => {
  test('each lap is the time since the previous lap, prefixed, in first-seen order', () => {
    const clockReadings = [1000, 1120, 1150, 1400];
    const timer = createStepTimer('mrp', () => clockReadings.shift() ?? 0);
    timer.lap('demand');
    timer.lap('plans');
    timer.lap('demand');
    expect(timer.serverTimingEntries()).toEqual(['mrp-demand;dur=370', 'mrp-plans;dur=30']);
  });

  test('a timer with no laps adds nothing to the header', () => {
    expect(createStepTimer('route', () => 0).serverTimingEntries()).toEqual([]);
  });

  test('a measured read reports its longest run and how many times it ran', async () => {
    const clockReadings = [0, 10, 70, 100, 130];
    const timer = createStepTimer('deliverable', () => clockReadings.shift() ?? 0);
    await timer.measure('so-lines', Promise.resolve(1));
    await timer.measure('so-lines', Promise.resolve(2));
    expect(timer.serverTimingEntries()).toEqual(['deliverable-so-lines;dur=60;desc="x2"']);
  });

  test('without a timer a measured read passes straight through', async () => {
    expect(await measureStep(undefined, 'so-lines', Promise.resolve('rows'))).toBe('rows');
  });

  test('the header joins the entries of every timer in order and skips timers with none', () => {
    const routeClock = [0, 40];
    const mrpClock = [0, 25];
    const routeTimer = createStepTimer('route', () => routeClock.shift() ?? 0);
    const idleTimer = createStepTimer('idle', () => 0);
    const mrpTimer = createStepTimer('mrp', () => mrpClock.shift() ?? 0);
    routeTimer.lap('read');
    mrpTimer.lap('demand');
    expect(serverTimingHeader(routeTimer, idleTimer, mrpTimer)).toBe('route-read;dur=40, mrp-demand;dur=25');
  });
});
