import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { POSTURE_SQL, open, seal } from '../../scripts/check-rls-posture.mjs';

const pair = () => {
  const k = generateKeyPairSync('x25519');
  return { pub: k.publicKey.export({ type: 'spki', format: 'der' }).toString('base64'), priv: k.privateKey.export({ type: 'pkcs8', format: 'pem' }) };
};

test('the report opens with its own key, out of a whole log, and with no other key', () => {
  const mine = pair(), other = pair();
  const sealed = seal('{"tables":1}', mine.pub);
  assert.ok(!sealed.includes('tables'));
  assert.equal(open(`check\tCheck\t2026-12-25T00:00:00Z ${sealed}\nnext line`, mine.priv), '{"tables":1}');
  assert.throws(() => open(sealed, other.priv));
  assert.throws(() => seal('x', 'not a key'));
});

test('the check is one read-only statement', () => {
  assert.ok(!POSTURE_SQL.includes(';'));
  assert.match(POSTURE_SQL.trim(), /^with /);
  const code = POSTURE_SQL.replace(/--.*$/gm, '').replace(/'[^']*'/g, "''");
  assert.doesNotMatch(code, /\b(insert|update|delete|alter|create|drop|grant|revoke|truncate|set|call|do)\b/i);
});
