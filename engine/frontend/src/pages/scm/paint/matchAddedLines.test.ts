import { describe, expect, it } from 'vitest';
import { matchAddedLines } from './matchAddedLines';

const added = (key: string, room: string, itemCode = 'PAINT') => ({ key, itemCode, qty: 1, remark: '', room });
const saved = (id: string, room: string | null, itemCode = 'PAINT') => ({ id, item_code: itemCode, qty: 1, remark: null, room });

describe('matchAddedLines', () => {
  it('pairs two lines of the same product by their room, whatever order they come back in', () => {
    const matched = matchAddedLines([added('a', 'Kitchen'), added('b', 'Bedroom')], [saved('2', 'Bedroom'), saved('1', 'Kitchen')]);
    expect([...matched]).toEqual([['a', '1'], ['b', '2']]);
  });
  it('gives two identical lines one saved line each', () => {
    const matched = matchAddedLines([added('a', ''), added('b', '')], [saved('1', null), saved('2', null)]);
    expect(new Set(matched.values())).toEqual(new Set(['1', '2']));
  });
  it('leaves a line that is not on the order yet without an id', () => {
    expect(matchAddedLines([added('a', ''), added('b', '', 'OTHER')], [saved('1', null, 'OTHER')]).get('a')).toBeNull();
  });
});
