// Makes the store reviewer's sign-ins on this Mac and stores them as the repository secrets the workflow
// "Build the store review copy" reads, so nobody has to think one up or type it. Only for a secret whose name a plan
// run printed after "Not set yet": a stored secret replaces the sign-in the copy holds (docs/STORE-REVIEW.md).
//
//   node scripts/review-signin-secrets.mjs REVIEW_PASSWORD REVIEW_PIN            says what it would do
//   node scripts/review-signin-secrets.mjs REVIEW_PASSWORD REVIEW_PIN --apply    does it (gh must be signed in)
//
// The values go into ~/.conts-review/store-sign-in.txt, readable by this user only, for the store forms. They reach
// gh on standard input and are never printed.
// RE-RUN: safe. It stores the same values again; delete ~/.conts-review to make new ones.
import { spawnSync } from 'node:child_process';
import { randomInt } from 'node:crypto';
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { OFFICE, CLEANER, TECHNICIAN } from './lib/review-seed.mjs';
import { passwordRule, pinRule } from './lib/review-rules.mjs';

const REPO = 'Houzs-IT/Conts-ERP';
const RULES = { REVIEW_PASSWORD: passwordRule, REVIEW_PIN: pinRule };
const APPLY = process.argv.includes('--apply');
const names = process.argv.slice(2).filter((a) => a !== '--apply');
const stop = (message) => { console.error(message); process.exit(1); };
if (!names.length || names.some((n) => !RULES[n])) stop('Name what the plan run said is not set: REVIEW_PASSWORD, REVIEW_PIN or both. Nothing was changed.');
if (!APPLY) {
  console.log(`Plan: make ${names.join(' and ')} on this Mac and store ${names.length > 1 ? 'them' : 'it'} in ${REPO}. Nothing was changed; add --apply.`);
  process.exit(0);
}

const pick = (set, n) => Array.from({ length: n }, () => set[randomInt(set.length)]).join('');
// No look-alike letters: it may be typed on a phone.
const word = () => pick('ABCDEFGHJKLMNPQRSTUVWXYZ', 1) + pick('abcdefghijkmnpqrstuvwxyz', 4);
const MAKE = { REVIEW_PASSWORD: () => `${word()}-${word()}-${pick('23456789', 4)}`, REVIEW_PIN: () => pick('0123456789', 6) };

const dir = join(homedir(), '.conts-review');
mkdirSync(dir, { recursive: true, mode: 0o700 });
chmodSync(dir, 0o700);
const keep = (name, text) => { writeFileSync(join(dir, name), text, { mode: 0o600 }); chmodSync(join(dir, name), 0o600); };

let values = {};
try { values = JSON.parse(readFileSync(join(dir, 'store-sign-in.json'), 'utf8')); } catch (e) { if (e.code !== 'ENOENT') stop(`Cannot read the kept sign-ins: ${e.code ?? e.name}. Nothing was changed.`); }
for (const name of names) while (!values[name] || RULES[name](values[name])) values[name] = MAKE[name]();
keep('store-sign-in.json', `${JSON.stringify(values)}\n`);
keep('store-sign-in.txt', [
  'Store review: the sign-ins for App Store Connect and Play Console. Keep this to yourself.',
  '',
  ...(values.REVIEW_PASSWORD ? [`Office: ${OFFICE.email}`, `  Password: ${values.REVIEW_PASSWORD}`] : []),
  ...(values.REVIEW_PIN ? [`Cleaner ${CLEANER.employeeId} and technician ${TECHNICIAN.employeeId}`, `  PIN: ${values.REVIEW_PIN}`] : []),
  '',
].join('\n'));

// REVIEW_GH_JS: scripts/api-checks/store-review.mjs answers in place of GitHub.
const [bin, args] = process.env.REVIEW_GH_JS ? [process.execPath, [process.env.REVIEW_GH_JS]] : ['gh', []];
for (const name of names) {
  const r = spawnSync(bin, [...args, 'secret', 'set', name, '--repo', REPO], { input: values[name], encoding: 'utf8' });
  if (r.status !== 0) stop(`gh could not store ${name}: ${(r.stderr || r.error?.message || '').split(values[name]).join('***').trim()}`);
  console.log(`secret ${name}: stored.`);
}
console.log(`The sign-ins are in ${join(dir, 'store-sign-in.txt')}, which only you can read.`);
