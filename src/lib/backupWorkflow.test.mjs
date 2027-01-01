// The nightly backup and the monthly restore drill (.github/workflows/backup.yml, restore-drill.yml,
// scripts/backup-dump.sh, scripts/restore-backup.mjs). Three things must not quietly go away: the backup is
// encrypted before it leaves the job, it is read back from the storage and compared, and a run with a secret
// missing fails. The step scripts are run for real; a stand-in backup is built the way the dump script builds one.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createCipheriv, pbkdf2Sync, randomBytes } from 'node:crypto';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';

const read = (f) => readFileSync(new URL(`../../${f}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const backup = read('.github/workflows/backup.yml');
const drill = read('.github/workflows/restore-drill.yml');
const dump = read('scripts/backup-dump.sh');
const posix = { skip: process.platform === 'win32' ? 'needs bash' : false };

/** The `run: |` script of the step with this name. */
function stepScript(wf, name) {
  const lines = wf.split('\n');
  const at = lines.findIndex((l) => l.trim() === `- name: ${name}`);
  assert.ok(at >= 0, `no step "${name}"`);
  let r = lines.findIndex((l, i) => i > at && /^\s*run: \|\s*$/.test(l));
  const indent = lines[r].length - lines[r].trimStart().length;
  const body = [];
  for (r++; r < lines.length && (lines[r].trim() === '' || lines[r].length - lines[r].trimStart().length > indent); r++) body.push(lines[r].slice(indent + 2));
  return body.join('\n');
}
const runStep = (script, env, path = process.env.PATH) => {
  const r = spawnSync('bash', ['-e', '-c', script], { env: { PATH: path, ...env }, encoding: 'utf8' });
  return { status: r.status, out: r.stdout + r.stderr, errors: r.stdout.split('\n').filter((l) => l.startsWith('::error::')) };
};

test('a backup run with a secret missing fails and names it; so does the drill', posix, () => {
  const all = { PROD_DB_URL: 'x', BACKUP_PASSPHRASE: 'x', R2_UPLOAD_TOKEN: 'x' };
  const check = stepScript(backup, 'Check the secrets are there');
  assert.equal(runStep(check, all).status, 0);
  for (const name of Object.keys(all)) {
    const r = runStep(check, { ...all, [name]: '' });
    assert.equal(r.status, 1, name);
    assert.equal(r.errors.length, 1);
    assert.match(r.errors[0], new RegExp(`not set: ${name}\\.`));
  }
  assert.ok(backup.indexOf('- name: Check the secrets are there') < backup.indexOf('- name: Dump, compress and encrypt'));
  const drillCheck = stepScript(drill, 'Check the secrets are there');
  assert.equal(runStep(drillCheck, { BACKUP_PASSPHRASE: 'x', R2_UPLOAD_TOKEN: 'x' }).status, 0);
  const unset = runStep(drillCheck, { BACKUP_PASSPHRASE: '', R2_UPLOAD_TOKEN: 'x' });
  assert.equal(unset.status, 1);
  assert.match(unset.errors[0], /no backup was proven restorable.*BACKUP_PASSPHRASE/);
});

test('the dump is encrypted before it leaves, and refused without a real passphrase', posix, () => {
  assert.match(dump, /openssl enc -aes-256-cbc -salt -pbkdf2 -iter 200000 -md sha256 -pass env:BACKUP_PASSPHRASE -in "\$sql\.gz" -out "\$out\/conts-erp-\$stamp\.sql\.gz\.enc"/);
  assert.match(dump, /trap 'rm -rf "\$work"' EXIT/, 'nothing unencrypted is left behind');
  const run = (env) => spawnSync('bash', [new URL('../../scripts/backup-dump.sh', import.meta.url).pathname, mkdtempSync(join(tmpdir(), 'dump-'))], { env: { PATH: process.env.PATH, ...env }, encoding: 'utf8' });
  assert.notEqual(run({ DB_URL: 'postgres://nobody@127.0.0.1:1/none' }).status, 0, 'no passphrase');
  const short = run({ DB_URL: 'postgres://nobody@127.0.0.1:1/none', BACKUP_PASSPHRASE: 'short' });
  assert.equal(short.status, 1);
  assert.match(short.stderr, /at least 12 characters/);
  const keep = stepScript(backup, 'Keep it in the private storage');
  assert.match(keep, /file="\$\(ls backup-out\/\*\.sql\.gz\.enc\)"/, 'only the encrypted file is sent');
  for (const wf of [backup, drill]) assert.ok(!/uses:\s*actions\/upload-artifact/.test(wf), 'a backup is never a workflow artifact');
});

/** A stand-in for `npx wrangler r2 object put|get`: the bucket is a folder. With `corrupt`, what is kept differs from what was sent. */
function fakeStorage(corrupt) {
  const dir = mkdtempSync(join(tmpdir(), 'r2-'));
  mkdirSync(join(dir, 'bin'));
  writeFileSync(join(dir, 'bin', 'npx'), [
    '#!/usr/bin/env bash', 'set -euo pipefail',
    'while [ "$1" != "object" ]; do shift; done', 'verb="$2"; key="$3"; file="$5"',
    `store="${join(dir, 'store')}/$key"; mkdir -p "$(dirname "$store")"`,
    `if [ "$verb" = put ]; then cp "$file" "$store"; ${corrupt ? 'case "$key" in *.enc) printf x >> "$store";; esac;' : ''} else cp "$store" "$file"; fi`,
  ].join('\n'));
  chmodSync(join(dir, 'bin', 'npx'), 0o755);
  return dir;
}

test('the stored backup is read back and compared; only then is it named as the newest', posix, () => {
  const keep = stepScript(backup, 'Keep it in the private storage');
  const attempt = (corrupt) => {
    const storage = fakeStorage(corrupt);
    const work = mkdtempSync(join(tmpdir(), 'keep-'));
    mkdirSync(join(work, 'backup-out'));
    writeFileSync(join(work, 'backup-out', 'conts-erp-2027-01-01T1830Z.sql.gz.enc'), 'Salted__ciphertext');
    const r = spawnSync('bash', ['-e', '-c', keep], { cwd: work, env: { PATH: `${join(storage, 'bin')}:${process.env.PATH}`, RUNNER_TEMP: work }, encoding: 'utf8' });
    let latest = null;
    try { latest = readFileSync(join(storage, 'store', 'conts-db-backups', 'latest.txt'), 'utf8').trim(); } catch { /* not written */ }
    return { status: r.status, latest, out: r.stdout };
  };
  const good = attempt(false);
  assert.equal(good.status, 0, good.out);
  assert.equal(good.latest, 'conts-erp-2027-01-01T1830Z.sql.gz.enc');
  assert.match(good.out, /reads back the same/);
  const bad = attempt(true);
  assert.notEqual(bad.status, 0, 'a copy that reads back differently must fail the run');
  assert.equal(bad.latest, null, 'and must not become the backup the drill restores');
});

test('every schema the ERP owns is copied, in one snapshot with its row counts and access lines', () => {
  assert.match(dump, /^COPIED="pos public scm demo demo_pos backup"$/m);
  assert.match(dump, /^REQUIRED="pos public scm"$/m);
  assert.match(dump, /pg_export_snapshot\(\)[\s\S]*--snapshot="\$DUMP_SNAPSHOT" \$DUMP_FLAGS --no-owner --no-privileges --inserts/);
  for (const line of ['-- schemas ', '-- relations ', '-- extension ', '-- rowcount ', '-- access ']) assert.ok(dump.includes(line), line);
  const supabase = /^SUPABASE="([^"]+)"$/m.exec(dump)[1].split(' ');
  for (const s of ['auth', 'storage', 'realtime', 'vault', 'extensions']) assert.ok(supabase.includes(s), s);
  for (const s of ['pos', 'public', 'scm']) assert.ok(!supabase.includes(s), s);
});

/** A backup file as scripts/backup-dump.sh writes it: gzip, then openssl enc -aes-256-cbc -pbkdf2 -iter 200000 -md sha256. */
function standIn(passphrase, text) {
  const salt = randomBytes(8);
  const kiv = pbkdf2Sync(passphrase, salt, 200000, 48, 'sha256');
  const c = createCipheriv('aes-256-cbc', kiv.subarray(0, 32), kiv.subarray(32));
  const file = join(mkdtempSync(join(tmpdir(), 'backup-')), 'conts-erp-2027-01-01T1830Z.sql.gz.enc');
  writeFileSync(file, Buffer.concat([Buffer.from('Salted__'), salt, c.update(gzipSync(text)), c.final()]));
  return file;
}
const restore = (args, env = {}) => spawnSync(process.execPath, [new URL('../../scripts/restore-backup.mjs', import.meta.url).pathname, ...args], { env: { PATH: process.env.PATH, ...env }, encoding: 'utf8' });
const SQL = ['-- Conts ERP backup, 2027-01-01T1830Z. Restore with scripts/restore-backup.mjs (docs/DR-RUNBOOK.md).', '--', '-- PostgreSQL database dump', '--',
  '-- Dumped from database version 17.6', 'CREATE SCHEMA pos;', '--', '-- PostgreSQL database dump complete', '--',
  '-- schemas pos public scm', '-- relations 9', '-- extension pg_trgm extensions', '-- rowcount pos.units 139', '-- rowcount scm.so_items 4288',
  '-- access owner ALTER TABLE pos.units OWNER TO pos_app', '-- access grant GRANT SELECT ON TABLE scm.so_items TO service_role', ''].join('\n');

test('the restore script opens a backup only with its passphrase, and reads what the drill needs from it', () => {
  const file = standIn('a long passphrase of words', SQL);
  const ok = restore([`--file=${file}`, '--check-only', '--quiet'], { BACKUP_PASSPHRASE: 'a long passphrase of words' });
  assert.equal(ok.status, 0, ok.stderr);
  assert.match(ok.stdout, /2 tables in pos, public, scm\. postgres-major=17\n/);
  assert.ok(!/139|4288|4,427/.test(ok.stdout), 'the drill log is public: no counts in it');
  const loud = restore([`--file=${file}`, '--check-only'], { BACKUP_PASSPHRASE: 'a long passphrase of words' });
  assert.match(loud.stdout, /from PostgreSQL 17: 2 tables in pos, public, scm, 4,427 rows\./);
  const wrong = restore([`--file=${file}`, '--check-only'], { BACKUP_PASSPHRASE: 'not the passphrase at all' });
  assert.equal(wrong.status, 1);
  assert.match(wrong.stderr, /passphrase is wrong/);
  const uncounted = restore([`--file=${standIn('a long passphrase of words', SQL.replace(/^-- rowcount .*\n/gm, ''))}`, '--check-only'], { BACKUP_PASSPHRASE: 'a long passphrase of words' });
  assert.equal(uncounted.status, 1);
  assert.match(uncounted.stderr, /no row counts/);
});

test('the restore script refuses production and never takes its target from DATABASE_URL', () => {
  const file = standIn('a long passphrase of words', SQL);
  const env = { BACKUP_PASSPHRASE: 'a long passphrase of words' };
  const prod = restore([`--file=${file}`], { ...env, RESTORE_DATABASE_URL: 'postgresql://postgres.cweomoenhsjvsxfsmiiw:x@aws-0-x.pooler.supabase.com:5432/postgres' });
  assert.equal(prod.status, 1);
  assert.match(prod.stderr, /That is PRODUCTION/);
  const none = restore([`--file=${file}`], { ...env, DATABASE_URL: 'postgresql://postgres@127.0.0.1:1/x' });
  assert.equal(none.status, 1);
  assert.match(none.stderr, /No target given/);
});

test('the drill runs monthly against the newest backup, on the PostgreSQL version it came from, and fails on any difference', posix, () => {
  assert.match(drill, /\n  schedule:\n    - cron: '30 20 1 \* \*'/);
  assert.ok(!/secrets\.(PROD_DB_URL|STAGING_DB_URL)/.test(drill), 'the drill never connects to a real database');
  assert.match(drill, /docker run -d --name drill [^\n]*"postgres:\$MAJOR"/);
  assert.match(stepScript(drill, 'Restore and compare every table\'s row count'), /node scripts\/restore-backup\.mjs --file="\$RUNNER_TEMP\/newest\.sql\.gz\.enc" --quiet\n/);
  const script = read('scripts/restore-backup.mjs');
  assert.match(script, /if \(bad\) stop\(`\\n\$\{bad\} of \$\{expected\.size\} tables do not match/);
  // The fetch step: an old newest backup, or none, is a failed drill.
  const fetch = stepScript(drill, 'Fetch the newest backup');
  const attempt = (name) => {
    const storage = fakeStorage(false);
    const work = mkdtempSync(join(tmpdir(), 'fetch-'));
    if (name) {
      mkdirSync(join(storage, 'store', 'conts-db-backups'), { recursive: true });
      writeFileSync(join(storage, 'store', 'conts-db-backups', 'latest.txt'), `${name}\n`);
      if (!name.includes('/')) writeFileSync(join(storage, 'store', 'conts-db-backups', name), 'Salted__ciphertext');
    }
    return runStep(fetch, { RUNNER_TEMP: work }, `${join(storage, 'bin')}:${process.env.PATH}`);
  };
  const day = (ago) => new Date(Date.now() - ago * 86400000).toISOString().slice(0, 10);
  if (spawnSync('date', ['-u', '-d', '3 days ago', '+%Y-%m-%d']).status !== 0) return; // GNU date, as on the runner
  assert.equal(attempt(`conts-erp-${day(1)}T1830Z.sql.gz.enc`).status, 0);
  assert.match(attempt(`conts-erp-${day(9)}T1830Z.sql.gz.enc`).errors[0], /more than 3 days old/);
  assert.match(attempt(null).errors[0], /no latest\.txt/);
  assert.match(attempt('../../etc/passwd').errors[0], /does not name a backup/);
});
