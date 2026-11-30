import { describe, expect, it } from 'vitest';
import { deleteBindingsInBatches } from './suppliers-queries';

describe('deleteBindingsInBatches', () => {
  it('deletes every id and reports the ones the server refused', async () => {
    const attemptedIds: string[] = [];
    const bindingIds = ['b1', 'b2', 'b3', 'b4', 'b5', 'b6', 'b7'];
    const result = await deleteBindingsInBatches(bindingIds, async (bindingId) => {
      attemptedIds.push(bindingId);
      if (bindingId === 'b2' || bindingId === 'b6') throw new Error('used on a purchase order');
    });
    expect(attemptedIds.sort()).toEqual(bindingIds);
    expect(result.deletedIds).toEqual(['b1', 'b3', 'b4', 'b5', 'b7']);
    expect(result.failures).toEqual([
      { id: 'b2', message: 'used on a purchase order' },
      { id: 'b6', message: 'used on a purchase order' },
    ]);
  });
});
