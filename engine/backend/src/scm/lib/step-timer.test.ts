import { describe, expect, test } from 'vitest';

import { createStepTimer } from './step-timer';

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
});
