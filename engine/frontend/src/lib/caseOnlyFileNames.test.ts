/* Two modules whose names differ only by capitals are one file on Windows and macOS: `import("./conts/ProfitAndLoss")`
   was served `conts/profitAndLoss.ts`, which has no ProfitAndLoss export, so every Profit and loss view crashed on the
   local test system (experience walk W6-12, 26 Dec 2026), and tsc there reported TS1149 for the pair. Linux builds
   kept them apart, which is how the pair reached main. */
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';

const MODULE = /\.(tsx?|jsx?|mts|mjs)$/;

function modulesUnder(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    if (e.isDirectory()) return modulesUnder(p);
    return MODULE.test(e.name) ? [p.replace(/\\/g, '/').replace(MODULE, '')] : [];
  });
}

/** Module paths (without extension) that another module path matches when capitals are ignored. */
function caseOnlyClashes(paths: readonly string[]): string[][] {
  const byFolded = new Map<string, Set<string>>();
  for (const p of paths) {
    const k = p.toLowerCase();
    byFolded.set(k, (byFolded.get(k) ?? new Set()).add(p));
  }
  return [...byFolded.values()].filter((s) => s.size > 1).map((s) => [...s].sort());
}

describe('no two modules in src differ only by capitals', () => {
  test('the check sees a clash when there is one', () => {
    expect(caseOnlyClashes(['src/conts/ProfitAndLoss', 'src/conts/profitAndLoss', 'src/conts/pnlRental'])).toEqual([
      ['src/conts/ProfitAndLoss', 'src/conts/profitAndLoss'],
    ]);
  });

  test('src has none', () => {
    const all = modulesUnder('src');
    expect(all.length).toBeGreaterThan(100);
    expect(caseOnlyClashes(all)).toEqual([]);
  });
});
