import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fillRoom } from './useFillHeight.ts';

const VIEW = 1100;
const page = (firstHeight, secondHeight) => {
  const first = { top: 200, bottom: 200 + firstHeight, left: 0, right: 900 };
  const second = { top: first.bottom + 130, bottom: first.bottom + 130 + secondHeight, left: 0, right: 900 };
  return { first, second, contentBottom: second.bottom + 90 };
};
const roomFor = (box, others, contentBottom) => fillRoom({ view: VIEW, min: 240, box, originTop: 0, contentBottom, otherBoxes: others });

test('stacked boxes: the upper height does not depend on the lower one, so two passes settle', () => {
  let heights = [400, 400];
  const passes = [];
  for (let pass = 0; pass < 3; pass++) {
    const before = page(...heights);
    const firstHeight = roomFor(before.first, [before.second], before.contentBottom);
    const after = page(firstHeight, heights[1]);
    heights = [firstHeight, roomFor(after.second, [after.first], after.contentBottom)];
    passes.push(heights);
  }
  assert.deepEqual(passes, [[770, 1010], [770, 1010], [770, 1010]]);
});

test('one box, or a box beside it, keeps everything under it in view', () => {
  const box = { top: 200, bottom: 600, left: 0, right: 440 };
  const beside = { top: 200, bottom: 900, left: 460, right: 900 };
  assert.equal(roomFor(box, [], 690), 810);
  assert.equal(roomFor(box, [beside], 940), 560);
});
