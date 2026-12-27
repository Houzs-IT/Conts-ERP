// Builds the store review copy: schema `review` (the structure of `pos`, no real rows), invented data, and the login
// `pos_review` that can reach nothing else. The app uses it only for the reserved reviewer sign-ins, through the secret
// REVIEW_DATABASE_URL (functions/_lib/review.ts). Turning it on: docs/STORE-REVIEW.md.
//
//   node scripts/review-setup.mjs --prompt                                     show the target and what would happen
//   node scripts/review-setup.mjs --prompt --apply --confirm=BUILD-REVIEW-COPY build it (asks for the passwords)
//   DATABASE_URL=... node scripts/review-setup.mjs --check                     is the copy behind the real tables?
//
// DATABASE_URL: the admin connection (the `postgres` user), from the environment or asked for with --prompt.
// Passwords are never written down or printed. From the environment, or asked for with --prompt (nothing shows):
//   REVIEW_DB_PASSWORD  the password of the login pos_review (at least 16 letters and digits)
//   REVIEW_PASSWORD     the reviewer's office password (at least 12 characters, one uppercase letter, one digit)
//   REVIEW_PIN          the reviewer's field PIN, 6 digits (both field sign-ins use it)
// Left out on a later run, each stays as it was.
// RE-RUN: safe, and needed after a migration. It drops and rebuilds schema `review` only (whatever the reviewer changed
// there is gone, the sign-in passwords are kept) and touches nothing outside it except the role pos_review.
import postgres from 'postgres';
import { SCHEMA, ROLE, buildCopy, grantCopy, audit, drift } from './lib/review-clone.mjs';
import { seed, hashSecret, OFFICE, CLEANER, TECHNICIAN, NOT_SET } from './lib/review-seed.mjs';
import { askHidden } from './lib/ask-hidden.mjs';
import { describeTarget } from './lib/describe-target.mjs';

const APPLY = process.argv.includes('--apply');
const CHECK = process.argv.includes('--check');
const PROMPT = process.argv.includes('--prompt');
const CONFIRM = process.argv.find((a) => a.startsWith('--confirm='))?.slice('--confirm='.length) ?? '';
const stop = (message) => { console.error(message); process.exit(1); };

const url = PROMPT ? (await askHidden('Paste the admin database connection string (nothing will show), then press Enter: ')).trim() : process.env.DATABASE_URL;
if (!url) stop('DATABASE_URL not set. Nothing was changed.');
const target = describeTarget(url);
if (!target) stop('DATABASE_URL is not a valid connection string. Nothing was changed.');
console.log(`Target database: ${target}`);
let sql;
try { sql = postgres(url, { max: 1, prepare: false, ssl: /localhost|127\.0\.0\.1/.test(url) ? false : 'require', onnotice: () => {} }); }
catch { stop('DATABASE_URL is not a valid connection string. Nothing was changed.'); }
const done = async (code) => { await sql.end(); process.exit(code); };

const [state] = await sql`select to_regnamespace('pos') is not null as pos, to_regnamespace(${SCHEMA}) is not null as copy`;
if (!state.pos) stop('This database has no schema "pos". Nothing was changed.');

if (CHECK) {
  if (!state.copy) { console.log('There is no review copy.'); await done(0); }
  const behind = await drift(sql);
  for (const d of behind) console.log(`behind: ${d.table}.${d.column} (${d.what})`);
  console.log(behind.length ? 'The copy is behind the real tables: build it again.' : 'The copy has the same columns as the real tables.');
  await done(behind.length ? 1 : 0);
}

// A real account may not use a reserved sign-in: the reviewer's routing would take it over.
const taken = await sql`select 1 from pos.users where lower(email) = ${OFFICE.email} or employee_id in (${CLEANER.employeeId}, ${TECHNICIAN.employeeId})`;
if (taken.length) stop(`A real account already uses ${OFFICE.email}, ${CLEANER.employeeId} or ${TECHNICIAN.employeeId}. Change that account first. Nothing was changed.`);

if (!APPLY) {
  console.log(`Plan: ${state.copy ? 'rebuild' : 'create'} schema "${SCHEMA}" from the structure of "pos" (no rows copied), fill it with invented data,`);
  console.log(`and give the login "${ROLE}" rights on that schema only. Reserved sign-ins: ${OFFICE.email}, ${CLEANER.employeeId}, ${TECHNICIAN.employeeId}.`);
  console.log('Nothing was changed. To do it: add --apply --confirm=BUILD-REVIEW-COPY');
  await done(0);
}
if (CONFIRM !== 'BUILD-REVIEW-COPY') stop('To apply, add --confirm=BUILD-REVIEW-COPY. Nothing was changed.');

const secret = async (name, question) => process.env[name] || (PROMPT ? (await askHidden(question)).trim() : '');
const dbPassword = await secret('REVIEW_DB_PASSWORD', `Password for the login ${ROLE} (Enter: leave as it is): `);
const password = await secret('REVIEW_PASSWORD', `Reviewer office password for ${OFFICE.email} (Enter: leave as it is): `);
const pin = await secret('REVIEW_PIN', `Reviewer 6-digit PIN for ${CLEANER.employeeId} and ${TECHNICIAN.employeeId} (Enter: leave as it is): `);
if (dbPassword && !/^[A-Za-z0-9]{16,}$/.test(dbPassword)) stop('REVIEW_DB_PASSWORD needs at least 16 characters, letters and digits only (it goes in a connection string). Nothing was changed.');
if (password && !(password.length >= 12 && /[A-Z]/.test(password) && /[0-9]/.test(password))) stop('REVIEW_PASSWORD needs at least 12 characters with an uppercase letter and a digit. Nothing was changed.');
if (pin && (!/^\d{6}$/.test(pin) || /^(\d)\1{5}$/.test(pin) || '0123456789'.includes(pin) || '9876543210'.includes(pin))) stop('REVIEW_PIN needs 6 digits that are not all the same or a simple run. Nothing was changed.');

try {
  await sql.begin(async (tx) => {
    const kept = state.copy ? new Map((await tx.unsafe(`select id, password_hash from ${SCHEMA}.users where id like 'review-login-%'`)).map((r) => [r.id, r.password_hash])) : new Map();
    const hashes = {
      office: password ? await hashSecret(password) : kept.get(OFFICE.id) ?? NOT_SET,
      cleaner: pin ? await hashSecret(pin) : kept.get(CLEANER.id) ?? NOT_SET,
      technician: pin ? await hashSecret(pin) : kept.get(TECHNICIAN.id) ?? NOT_SET,
    };
    const [{ today }] = await tx`select to_char(now() at time zone 'Asia/Kuala_Lumpur', 'YYYY-MM-DD') as today`;
    const report = await buildCopy(tx);
    const made = await seed(tx, hashes, today);
    await grantCopy(tx, dbPassword || null);
    const { problems, notes } = await audit(tx);
    for (const s of report.stubs) console.log(`empty in the copy: ${s}`);
    for (const s of report.skipped) console.log(`left out: ${s}`);
    for (const n of notes) console.log(`note: ${n}`);
    if (problems.length) {
      for (const p of problems) console.error(`UNSAFE: ${p}`);
      throw new Error('The review login is not confined to the copy.');
    }
    console.log(`Built: ${made.units} units, ${made.reservations} reservations, ${made.tasks} cleans, all invented.`);
    for (const [who, h] of [['office password', hashes.office], ['cleaner PIN', hashes.cleaner], ['technician PIN', hashes.technician]]) {
      console.log(`${who}: ${h === NOT_SET ? 'NOT SET, that sign-in refuses' : 'set'}`);
    }
  });
} catch (e) {
  stop(`${e.message}\nNothing was changed.`);
}
console.log('Done. Every database right was checked: the review login reaches the copy only.');
await done(0);
