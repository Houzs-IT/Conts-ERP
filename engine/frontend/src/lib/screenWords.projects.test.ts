/* ONE NAME PER THING ON THE PROJECT AND SERVICE SCREENS (experience lift, card W-B, 26 Dec 2026).
 *
 * The walkers found a page titled "Project maintenance" under the menu "Project settings" (and "Service
 * maintenance" under "Case settings"), a project column "ID condition", "ASSR No" on the case list, a to-do button
 * "PO done" on a list the client is sent, and help text pointing at "Project Maintenance > Design work".
 * docs/vocabulary/rename-map.csv records each pair; this test keeps the retired form off the engine's screens. */
import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const SRC = join(dirname(fileURLToPath(import.meta.url)), '..');

const RETIRED: ReadonlyArray<readonly [pattern: RegExp, use: string]> = [
  [/["'`]ID condition["'`]/i, 'Design status'],
  [/["'`]Project maintenance["'`]/i, 'Project settings'],
  [/["'`]Service maintenance["'`]/i, 'Case settings'],
  [/["'`]ASSR No\.?["'`]/, 'Case no.'],
  [/["'`]PO done["'`]/, 'Mark sent'],
  [/Project Maintenance > Design work/, 'Project settings > Design work'],
  [/matched on "\$\{/, 'Cases for your customers'],
  [/["'`]No SLA(?: deadline)?["'`]|SLA for this project|SLA deadline|of SLA["'`]|d over SLA/, 'time allowed / deadline'],
];

const sources = (dir = SRC): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
  const p = join(dir, e.name);
  if (e.isDirectory()) return e.name === 'node_modules' ? [] : sources(p);
  return /\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name) ? [p] : [];
});
const stripComments = (s: string): string => s
  .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
  .replace(/(^|[^:"'`\\])\/\/.*$/gm, '$1');

describe('one name per thing on the project and service screens', () => {
  const files = sources().map((abs) => [relative(SRC, abs).replace(/\\/g, '/'), stripComments(readFileSync(abs, 'utf8'))] as const);

  it('read the real tree, and the patterns fire on what they retire', () => {
    expect(files.length).toBeGreaterThan(500);
    expect(RETIRED[0][0].test('label: "ID condition"')).toBe(true);
    expect(RETIRED[1][0].test('title="Project maintenance"')).toBe(true);
    expect(RETIRED[3][0].test('label: "ASSR No",')).toBe(true);
  });

  it('no engine screen uses a retired form', () => {
    const wrong = files.flatMap(([rel, text]) => RETIRED.filter(([re]) => re.test(text)).map(([, use]) => `${rel}: say "${use}"`));
    expect(wrong).toEqual([]);
  });
});
