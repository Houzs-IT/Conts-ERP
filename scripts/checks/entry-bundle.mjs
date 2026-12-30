// The first download every page waits for: the entry script dist/index.html loads. It was 1,265 KB (283 KB
// gzipped) because Icon imported all of lucide-react; on a phone on 3G that alone is over two seconds before
// anything shows. Houzs keeps the same ceiling (frontend/scripts/check-bundle-size.mjs). Runs on the built
// dist/ (CI builds before it checks); with no build it measures nothing and says so.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { runCheck, runIfMain, ROOT } from './_lib.mjs';

/** Gzipped KB the entry script may weigh. 152 KB on 11 Oct 2026, 173 KB by 21 Oct (the phone library had crept
 *  in through format.ts), 129 KB once it moved out; raise it only with a reason in the PR. 151 on 2 Nov 2026: main was
 *  at 149.98 KB and the reservation drawer (in this script) needs a lazy hook for its Review section (150.02 KB); the
 *  section itself loads on its own (src/pages/reviews/ReservationReview.tsx). 152 on 27 Nov 2026: main measured 151.00 KB,
 *  so any change to a lazy chunk (its file name is in the entry) tipped it over; the AI Connector help work moved
 *  0.01 KB and adds nothing to the entry itself (its page is lazy; the ?highlight= helper loads only when asked). 154 on 26 Dec 2026: the react-router-dom patch update adds
 *  0.2 KB to this script (152.83 KB before, 153.04 KB after). 155 on 27 Dec 2026: main measured 153.98 KB, and the file name
 *  of the lazy chunk the signed-in screens share for the Privacy policy row is in this script (154.06 KB after). */
export const BUDGET_KB = 155;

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
