import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { runCheck, runIfMain, ROOT } from './_lib.mjs';

export const BUDGET_KB = 153;

const SAMPLE = { 'assets/index-fat.js': 283 * 1024, 'assets/index-slim.js': 150 * 1024 };
const gzipKB = (src, rel) => {
  if (rel.startsWith('selftest/')) return SAMPLE[src] / 1024;
  const file = path.join(ROOT, 'dist', src);
  return fs.existsSync(file) ? zlib.gzipSync(fs.readFileSync(file)).length / 1024 : 0;
};

export const def = {
  name: 'entry-bundle',
  rule: `the entry script is at most ${BUDGET_KB} KB gzipped: import heavy libraries lazily, and icons by name`,
  files: () => (fs.existsSync(path.join(ROOT, 'dist', 'index.html')) ? ['dist/index.html'] : ['index.html']),
  scan(text, rel) {
    const hits = [];
    for (const m of text.matchAll(/<script[^>]*type="module"[^>]*src="\/?(assets\/[^"]+\.js)"/g)) {
      const kb = gzipKB(m[1], rel);
      if (kb > BUDGET_KB) hits.push({ line: 0, msg: `${m[1]} is ${kb.toFixed(0)} KB gzipped, over the ${BUDGET_KB} KB budget` });
    }
    return hits;
  },
  selfTest: {
    bad: [{ path: 'selftest/index.html', text: '<script type="module" crossorigin src="/assets/index-fat.js"></script>' }],
    good: [{ path: 'selftest/index.html', text: '<script type="module" crossorigin src="/assets/index-slim.js"></script>' }],
  },
};

runIfMain(import.meta.url, def);
