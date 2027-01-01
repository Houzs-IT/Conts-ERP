// Gives an engine Worker the key it keeps messages with during maintenance (SYSTEM_UPGRADE_HOLD_KEYS).
//   node scripts/maintenance-key.mjs wrangler.toml   (or wrangler.production.toml)
// Run by the deploy workflows after the server is published. It makes a key only when the Worker has none:
// a changed key would make messages that are still waiting unreadable. The key is never printed.
import crypto from 'node:crypto';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const NAME = 'SYSTEM_UPGRADE_HOLD_KEYS';
const CONFIGS = ['wrangler.toml', 'wrangler.production.toml'];

/** What `wrangler secret list` answered: true, false, or null when that cannot be told. */
export function hasKey(listed) {
  try {
    const rows = JSON.parse(listed.slice(listed.indexOf('['), listed.lastIndexOf(']') + 1));
    if (!Array.isArray(rows) || rows.some((r) => typeof r?.name !== 'string')) return null;
    return rows.some((r) => r.name === NAME);
  } catch { return null; }
}

export function ensureKey(config, run) {
  if (!CONFIGS.includes(config)) throw new Error(`Unknown settings file. Use one of: ${CONFIGS.join(', ')}`);
  const list = run(['secret', 'list', '--config', config]);
  const has = list.status === 0 ? hasKey(list.stdout ?? '') : null;
  if (has === null) throw new Error('Could not read which settings the Worker has. No key was made.');
  if (has) return 'The maintenance key is already there. Left as it is.';
  const made = run(['secret', 'put', NAME, '--config', config], `1:${crypto.randomBytes(32).toString('base64')}`);
  if (made.status !== 0) throw new Error('The maintenance key could not be saved.');
  return 'Made the maintenance key.';
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const cwd = path.join(path.dirname(fileURLToPath(import.meta.url)), '../engine/backend');
  const bin = path.join(cwd, 'node_modules/wrangler/bin/wrangler.js');
  try {
    console.log(ensureKey(process.argv[2], (args, input) => spawnSync(process.execPath, [bin, ...args], { cwd, input, encoding: 'utf8' })));
  } catch (e) { console.error(`::error::${e.message}`); process.exit(1); }
}
