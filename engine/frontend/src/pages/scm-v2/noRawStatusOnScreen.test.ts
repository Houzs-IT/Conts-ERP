/* NO RAW STATUS CODE REACHES A SCREEN (experience walk, 26 Dec 2026, card W-A).
 *
 * The walkers read "DRAFT", "SUBMITTED", "RENO_CONFIRMED", "LEGACY" and "(HTTP 500)" on screen. Three shapes in
 * the code put a code there, and this scan looks for each in every production source of the engine:
 *   1. a status word written in capitals as screen text: `>PENDING<` or `label: "COMPLETED"`;
 *   2. a status lookup that falls back to the key itself, `STATUS_LABEL[s] ?? s` or `?? s.replace(/_/g, " ")`:
 *      a status the map was never taught then shows as its stored value. Fall back through humaniseStatusKey
 *      (status-pill.ts), which always returns words;
 *   3. an HTTP status number inside a sentence, "(HTTP ${status})";
 *   4. a stored status or stage printed straight into JSX, `<td>{row.status}</td>`.
 * It sits beside localStatusMapsAgree.test.ts, which checks that a page spelling a status spells it as
 * status-pill.ts does. The allowlist here is per file, each entry says why it was left, and an entry whose file
 * no longer matches fails, so the list cannot rot. */
import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { statusVocabulary, type StatusDocType } from '../../vendor/scm/lib/status-pill';

const findSrc = (): string => {
  let dir = process.cwd();
  for (let i = 0; i < 8; i += 1) {
    const candidate = resolve(dir, 'frontend/src');
    if (existsSync(candidate)) return candidate;
    const up = dirname(dir);
    if (up === dir) break;
    dir = up;
  }
  throw new Error(`frontend/src not found above ${process.cwd()} — this test must never pass on an empty read`);
};
const SRC = findSrc();

const STATUS_DOC_TYPES: readonly StatusDocType[] = [
  'po', 'production', 'grn', 'pi', 'pr', 'so', 'do', 'si', 'dr', 'stockTransfer', 'stockTake',
  'soAmendment', 'soAmendmentLane', 'poAmendment', 'pv', 'dpOrder', 'sku',
];
/* Every stored status the dictionary knows, plus the step, source and quotation words the walkers found. */
const STATUS_WORDS = new Set<string>([
  ...STATUS_DOC_TYPES.flatMap((d) => statusVocabulary(d)),
  'OPEN', 'PENDING', 'COMPLETED', 'DONE', 'CURRENT', 'SYSTEM', 'LEGACY', 'PURCHASER', 'MANUAL', 'PREPARED',
  'CHECKED', 'ADVANCE', 'FORMAL', 'ARCHIVED', 'IN_PROGRESS', 'PENDING_APPROVAL', 'HANDED_IN', 'ACCEPTED', 'EXPIRED',
]);

const RAW_ON_SCREEN_ALLOWED = new Map<string, string>([
  ['pages/scm-v2/ConsignmentNotes.tsx', 'Consignment is switched off for Conts (navigation SWITCHED_OFF_AREAS); Houzs-only path kept as it is.'],
  ['pages/scm-v2/ConsignmentOrders.tsx', 'Consignment is switched off for Conts; Houzs-only path kept as it is.'],
  ['pages/scm-v2/ConsignmentReturns.tsx', 'Consignment is switched off for Conts; Houzs-only path kept as it is.'],
  ['pages/scm-v2/PurchaseConsignmentReturns.tsx', 'Consignment is switched off for Conts; Houzs-only path kept as it is.'],
  ['pages/FleetHealth.tsx', 'Fleet health is not in the Conts menu (lorry fleet); Houzs-only path kept as it is.'],
  ['pages/Team.tsx', '/team is not in the Conts menu (Conts uses Users and roles); Houzs-only path kept as it is.'],
  ['lib/venturePortalFeed.ts', 'The Venture Portal feed is not in the Conts menu; its HTTP probe note is Houzs-only.'],
  ['lib/autocountOutbox.ts', 'AutoCount outbox states: Conts has no AutoCount (root CLAUDE.md), so this screen is Houzs-only.'],
  ['vendor/scm/lib/order-address.ts', 'Not a status: STATE_ALIAS maps a Malaysian address state (Selangor). City and state stay as they are (owner, 26 Dec 2026).'],
]);

type RawHit = { rel: string; line: number; shape: string; text: string };

const stripCommentsKeepLines = (source: string): string => source
  .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
  .replace(/(^|[^:"'`\\])\/\/.*$/gm, '$1');

/* Only a STATUS lookup counts: the map or the key names a status, stage or state. `SORT_COL_MAP[k] ?? k` and
   `FIELD_LABEL[f] ?? f` have the same shape and are not statuses. */
const FALLBACK_TO_KEY = /\[\s*([\w$.?]+)\s*\]\s*(?:\?\?|\|\|)\s*\1(?:\.replace\(\/_\/g,\s*["'] ["']\))?(?![\w$.(\[])/g;
const isStatusLookup = (text: string, at: number, length: number): boolean =>
  /status|stage|state|chip/i.test(text.slice(Math.max(0, at - 48), at + length));
const CAPS_TEXT = />\s*([A-Z][A-Z_]{2,})\s*</g;
const CAPS_PROP = /\b(?:label|title|subtitle|text|word|chip|caption)\s*:\s*["'`]([A-Z][A-Z_]{2,})["'`]/g;
const HTTP_IN_SENTENCE = /\(HTTP \$\{|\(HTTP \d/;
/* `.state` is left out on purpose: in this tree it is as often an address state (Selangor) as a status. */
const BARE_STATUS_IN_JSX = />\s*\{\s*[\w$.?]+\.(?:status|stage)\s*\}\s*</;

const rawStatusHits = (rel: string, source: string): RawHit[] => {
  const hits: RawHit[] = [];
  stripCommentsKeepLines(source).split('\n').forEach((text, i) => {
    const at = (shape: string) => hits.push({ rel, line: i + 1, shape, text: text.trim().slice(0, 140) });
    for (const re of [CAPS_TEXT, CAPS_PROP]) {
      re.lastIndex = 0;
      for (let m = re.exec(text); m !== null; m = re.exec(text)) if (STATUS_WORDS.has(m[1])) at(`status in capitals "${m[1]}"`);
    }
    FALLBACK_TO_KEY.lastIndex = 0;
    for (let m = FALLBACK_TO_KEY.exec(text); m !== null; m = FALLBACK_TO_KEY.exec(text)) {
      if (isStatusLookup(text, m.index, m[0].length)) { at('status lookup falls back to the raw key'); break; }
    }
    if (HTTP_IN_SENTENCE.test(text)) at('HTTP status number in a sentence');
    if (BARE_STATUS_IN_JSX.test(text)) at('stored status printed straight into JSX');
  });
  return hits;
};

const allProductionSources = (dir = SRC): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
  const p = resolve(dir, e.name);
  if (e.isDirectory()) return e.name === 'node_modules' ? [] : allProductionSources(p);
  return /\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name) ? [p] : [];
});

describe('no raw status code reaches a screen', () => {
  it('the scan fires on each shape and stays quiet on the right ones', () => {
    /* A scan that matches nothing reports a clean tree; prove it can see each shape first. */
    expect(rawStatusHits('x.tsx', '<span>PENDING</span>').length).toBe(1);
    expect(rawStatusHits('x.tsx', 'const c = { label: "COMPLETED" };').length).toBe(1);
    expect(rawStatusHits('x.tsx', 'const w = STATUS_LABELS[s] ?? s;').length).toBe(1);
    expect(rawStatusHits('x.tsx', 'const w = LABELS[r.status] ?? r.status.replace(/_/g, " ");').length).toBe(1);
    expect(rawStatusHits('x.tsx', 'const t = `Could not reach it (HTTP ${res.status})`;').length).toBe(1);
    expect(rawStatusHits('x.tsx', '<td>{b.status}</td>').length).toBe(1);
    expect(rawStatusHits('x.tsx', '<option>{v.state}</option>').length).toBe(0);
    expect(rawStatusHits('x.tsx', 'const w = LABELS[s] ?? humaniseStatusKey(s);').length).toBe(0);
    expect(rawStatusHits('x.tsx', 'setSort(`${SORT_COL_MAP[s.key] ?? s.key}`);').length).toBe(0);
    expect(rawStatusHits('x.tsx', 'if (s === "PENDING") go(); // shows PENDING').length).toBe(0);
    expect(rawStatusHits('x.tsx', '<b>SKU</b> <i>UOM</i>').length).toBe(0);
  });

  const files = allProductionSources();
  const found = files.flatMap((abs) => rawStatusHits(relative(SRC, abs).replace(/\\/g, '/'), readFileSync(abs, 'utf8')));

  it('walked the real tree', () => {
    expect(files.length).toBeGreaterThan(500);
  });

  it('no production source shows a raw status code, outside the reasoned allowlist', () => {
    const wrong = found.filter((h) => !RAW_ON_SCREEN_ALLOWED.has(h.rel)).map((h) => `${h.rel}:${h.line} ${h.shape}: ${h.text}`);
    expect(wrong).toEqual([]);
  });

  it('every allowlisted file still matches, so the list cannot rot', () => {
    const stale = [...RAW_ON_SCREEN_ALLOWED.keys()].filter((rel) => !found.some((h) => h.rel === rel));
    expect(stale, 'these no longer show a raw code: delete them from RAW_ON_SCREEN_ALLOWED').toEqual([]);
  });
});
