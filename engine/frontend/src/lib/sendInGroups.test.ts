import { describe, expect, it } from 'vitest';
import { sendInGroups } from './sendInGroups';

const ids = Array.from({ length: 60 }, (_, i) => `o${i + 1}`);

describe('sendInGroups', () => {
  it('sends every id once, in groups of the size asked, in order, and counts progress', async () => {
    const seen: string[][] = [];
    const progress: number[] = [];
    const run = await sendInGroups(ids, 25, async (g) => { seen.push(g); return g.length; }, (n) => progress.push(n));
    expect(seen.map((g) => g.length)).toEqual([25, 25, 10]);
    expect(seen.flat()).toEqual(ids);
    expect(progress).toEqual([25, 50, 60]);
    expect(run).toEqual({ results: [25, 25, 10], sent: 60, error: null });
  });

  it('stops at the first group that fails and says how far it got', async () => {
    const boom = new Error('That took too long');
    const run = await sendInGroups(ids, 25, async (g) => { if (g[0] === 'o26') throw boom; return g.length; });
    expect(run.results).toEqual([25]);
    expect(run.sent).toBe(25);
    expect(run.error).toBe(boom);
    expect(ids.slice(run.sent)[0]).toBe('o26');
  });

  it('an empty pick sends nothing', async () => {
    let calls = 0;
    expect(await sendInGroups([], 25, async () => { calls += 1; })).toEqual({ results: [], sent: 0, error: null });
    expect(calls).toBe(0);
  });
});
