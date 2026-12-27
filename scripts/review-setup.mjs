// Builds the store review copy: schema `review` (the structure of `pos`, no real rows), invented data, and the login
// `pos_review` that can reach nothing else. The app uses it only for the reserved reviewer sign-ins, through the secret
// REVIEW_DATABASE_URL (functions/_lib/review.ts). Turning it on: docs/STORE-REVIEW.md.
//
//   node scripts/review-setup.mjs --prompt                                     guided: shows the plan, asks before
//     building, asks for the reviewer's passwords and can give the app its login (scripts/review-setup.command runs this)
//   node scripts/review-setup.mjs --prompt --apply --confirm=BUILD-REVIEW-COPY build it (asks for the passwords)
//   DATABASE_URL=... node scripts/review-setup.mjs --check                     is the copy behind the real tables?
//   node scripts/review-setup.mjs --public-log --app-login=auto [--apply --confirm=...]
//     how .github/workflows/review-copy.yml runs it, the normal way: its logs are public, so no connection string,
//     address or generated password is printed, and the copy is read back on a new connection. --app-login=auto gives
//     the app a login only when it has none; --app-login=new replaces the one it has.
//
// DATABASE_URL: the admin connection (the `postgres` user), from the environment or asked for with --prompt.
// Passwords are never written down or printed. From the environment, or asked for with --prompt (nothing shows):
//   REVIEW_DB_PASSWORD  the password of the login pos_review (at least 16 letters and digits)
//   REVIEW_PASSWORD     the reviewer's office password (at least 12 characters, one uppercase letter, one digit)
//   REVIEW_PIN          the reviewer's field PIN, 6 digits (both field sign-ins use it)
// Left out on a later run, each stays as it was.
// RE-RUN: safe, and needed after a migration. It drops and rebuilds schema `review` only (whatever the reviewer changed
// there is gone, the sign-in passwords are kept) and touches nothing outside it except the role pos_review.
import { randomBytes } from 'node:crypto';
import postgres from 'postgres';
import { SCHEMA, ROLE, buildCopy, grantCopy, audit, drift } from './lib/review-clone.mjs';
import { seed, hashSecret, OFFICE, CLEANER, TECHNICIAN, NOT_SET } from './lib/review-seed.mjs';
import { askHidden, askShown } from './lib/ask-hidden.mjs';
import { appLoginState, appLoginUrl, cloudflareReady, putAppLogin } from './lib/app-login.mjs';
import { describeTarget } from './lib/describe-target.mjs';

const APPLY = process.argv.includes('--apply');
const CHECK = process.argv.includes('--check');
const PROMPT = process.argv.includes('--prompt');
const CONFIRM = process.argv.find((a) => a.startsWith('--confirm='))?.slice('--confirm='.length) ?? '';
// Anyone can read a GitHub Actions log of a public repository.
const PUBLIC = process.argv.includes('--public-log');
const APP_LOGIN = process.argv.find((a) => a.startsWith('--app-login='))?.slice('--app-login='.length) ?? '';
/** Taken out of every message of a public run: the connection string and each part of it. */
let hidden = [];
const scrub = (message) => hidden.reduce((text, value) => text.split(value).join('***'), String(message));
const stop = (message) => { console.error(scrub(message)); process.exit(1); };

// Guided: --prompt on its own, for someone who answers questions and types no commands.
const GUIDED = PROMPT && !APPLY && !CHECK;
// No stack traces: they read as a crash, and the driver's carry nothing the message does not.
for (const event of ['uncaughtException', 'unhandledRejection']) process.on(event, (e) => stop(`Stopped: ${e?.message ?? e}`));
if (APP_LOGIN && !(PUBLIC && ['auto', 'new'].includes(APP_LOGIN))) stop('--app-login is auto or new, and goes with --public-log. Nothing was changed.');

/** The connection string and what it is made of, as written and as decoded. */
function partsOf(url) {
  let u;
  try { u = new URL(url); } catch { return [url]; }
  const ref = u.username.match(/^postgres\.([a-z0-9]{20})$/)?.[1] ?? u.hostname.match(/^db\.([a-z0-9]{20})\./)?.[1];
  const raw = [url, u.password, u.host, u.hostname, u.username, ref ?? ''];
  return [...new Set(raw.flatMap((v) => { try { return [v, decodeURIComponent(v)]; } catch { return [v]; } }))]
    .filter((v) => v.length >= 4).sort((a, b) => b.length - a.length);
}

const why = (e) => {
  if (e.code === '28P01' || /password authentication failed|Tenant or user not found/i.test(e.message)) return 'The database refused that user or password.';
  if (/ENOTFOUND|ECONNREFUSED|ETIMEDOUT|ENETUNREACH|EHOSTUNREACH|CONNECT_TIMEOUT/.test(`${e.code} ${e.message}`)) return 'No database answered at that address.';
  return e.message;
};

/** One try at a connection string: { sql, state, url, target }, or { error } in plain words. */
async function connect(pasted) {
  // As copied from a .env file or a command: quotes or the variable name around it.
  const url = pasted.trim().replace(/^DATABASE_URL=/, '').replace(/^(["'])(.*)\1$/, '$2');
  if (!url) return { error: 'DATABASE_URL not set.' };
  if (/\[YOUR[-_ ]PASSWORD\]/i.test(url)) return { error: 'The text [YOUR-PASSWORD] is still in it: put the database password there.' };
  const target = describeTarget(url);
  if (!target) return { error: 'DATABASE_URL is not a valid connection string.' };
  if (PUBLIC) hidden = partsOf(url);
  console.log(`Target database: ${PUBLIC ? 'the one in the stored connection string' : target}`);
  let sql;
  try {
    sql = postgres(url, { max: 1, prepare: false, ssl: /localhost|127\.0\.0\.1/.test(url) ? false : 'require', onnotice: () => {} });
    const [state] = await sql`select to_regnamespace('pos') is not null as pos, to_regnamespace(${SCHEMA}) is not null as copy`;
    return { sql, state, url, target };
  } catch (e) {
    await sql?.end({ timeout: 1 });
    return { error: sql ? why(e) : 'DATABASE_URL is not a valid connection string.' };
  }
}

if (GUIDED) console.log('Needed: the admin database connection string. In Supabase: Connect, then "Session pooler",\nwith the database password in place of [YOUR-PASSWORD].\n');
let found;
for (let tries = 1; ; tries++) {
  found = await connect(PROMPT ? await askHidden('Paste the admin database connection string (nothing will show), then press Enter: ') : process.env.DATABASE_URL ?? '');
  if (!found.error) break;
  if (!GUIDED || tries === 3) stop(`${found.error} Nothing was changed.`);
  console.log(`${found.error} Try again.`);
}
const { sql, state, url } = found;
const done = async (code) => { await sql.end(); process.exit(code); };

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
const officeName = PUBLIC ? 'the reserved office address' : OFFICE.email;
if (taken.length) stop(`A real account already uses ${officeName}, ${CLEANER.employeeId} or ${TECHNICIAN.employeeId}. Change that account first. Nothing was changed.`);

const passwordRule = (v) => (v.length >= 12 && /[A-Z]/.test(v) && /[0-9]/.test(v) ? '' : 'at least 12 characters with an uppercase letter and a digit');
const pinRule = (v) => (/^\d{6}$/.test(v) && !/^(\d)\1{5}$/.test(v) && !'0123456789'.includes(v) && !'9876543210'.includes(v)
  ? '' : '6 digits that are not all the same or a simple run');
/** The reviewer sign-ins the copy already holds, which a rebuild keeps. */
const storedSignIns = async () => (state.copy ? sql.unsafe(`select id, password_hash from ${SCHEMA}.users where id like 'review-login-%'`) : []);

// A public run asks everything that can refuse before it answers the plan, and so before anything is written.
let giveApp = false;
if (PUBLIC) {
  const rows = await storedSignIns();
  const has = (id) => rows.some((r) => r.id === id && r.password_hash !== NOT_SET);
  const missing = [];
  for (const [name, rule, kept] of [['REVIEW_PASSWORD', passwordRule, has(OFFICE.id)], ['REVIEW_PIN', pinRule, has(CLEANER.id) && has(TECHNICIAN.id)]]) {
    const value = (process.env[name] ?? '').trim();
    if (value && rule(value)) stop(`The secret ${name} needs ${rule(value)}. Nothing was changed.`);
    if (value) console.log(`${name}: taken from the stored secret.`);
    else if (kept) console.log(`${name}: not stored, the present one is kept.`);
    else missing.push(name);
  }
  if (APP_LOGIN) {
    if (!appLoginUrl(url, 'x')) stop('The stored connection string is not a Session pooler one, so the app cannot be given a login. Nothing was changed.');
    const app = appLoginState();
    if (!app.ok) stop('Cloudflare did not show the theconts-os project and its secrets: check the secret CLOUDFLARE_API_TOKEN. Nothing was changed.');
    const [login] = await sql`select 1 as ok from pg_roles where rolname = ${ROLE}`;
    giveApp = APP_LOGIN === 'new' || !app.has || !login;
    console.log(giveApp ? 'App login: a new one will be made and handed to the app.' : 'App login: the app has one, it is left as it is.');
  }
  if (missing.length) {
    const wanted = `Not set yet: the repository secret ${missing.join(' and ')} (GitHub: Settings > Secrets and variables > Actions > New repository secret).`;
    if (APPLY) stop(`${wanted} Nothing was changed.`);
    console.log(wanted);
  }
}

if (!APPLY) {
  console.log(`Plan: ${state.copy ? 'rebuild' : 'create'} schema "${SCHEMA}" from the structure of "pos" (no rows copied), fill it with invented data,`);
  console.log(`and give the login "${ROLE}" rights on that schema only. Reserved sign-ins: ${officeName}, ${CLEANER.employeeId}, ${TECHNICIAN.employeeId}.`);
  const yes = GUIDED && (await askShown('\nType BUILD and press Enter to do it (anything else changes nothing): ')).trim().toUpperCase() === 'BUILD';
  if (!yes) {
    console.log(GUIDED ? 'Nothing was changed.'
      : PUBLIC ? 'Nothing was changed. To do it: run the workflow with mode = apply and confirm = BUILD-REVIEW-COPY.'
        : 'Nothing was changed. To do it: add --apply --confirm=BUILD-REVIEW-COPY');
    await done(0);
  }
} else if (CONFIRM !== 'BUILD-REVIEW-COPY') stop('To apply, add --confirm=BUILD-REVIEW-COPY. Nothing was changed.');

/** Guided: asked twice and asked again until it passes; Enter only where there is one to keep. */
async function choose(question, rule, kept) {
  for (;;) {
    const first = (await askHidden(`${question}${kept ? ' (Enter: keep the present one)' : ''}: `)).trim();
    if (!first && kept) return '';
    const problem = rule(first);
    if (problem) { console.log(`It needs ${problem}. Try again.`); if (!process.stdin.isTTY && !first) stop('No answer. Nothing was changed.'); continue; }
    if ((await askHidden('The same again: ')).trim() === first) return first;
    console.log('The two did not match. Try again.');
  }
}

let dbPassword = '', password = '', pin = '', appUrl = null;
if (GUIDED) {
  const rows = await storedSignIns();
  const has = (id) => rows.some((r) => r.id === id && r.password_hash !== NOT_SET);
  console.log('\nChoose the two the reviewer signs in with, and keep them: they go into App Store Connect and Play Console.');
  password = await choose(`Reviewer password for ${OFFICE.email}`, passwordRule, has(OFFICE.id));
  pin = await choose(`Reviewer 6-digit PIN for ${CLEANER.employeeId} and ${TECHNICIAN.employeeId}`, pinRule, has(CLEANER.id) && has(TECHNICIAN.id));
  const connectApp = (await askShown('\nType CONNECT and press Enter to give the app its review login (needed the first time).\nJust press Enter to leave the app as it is: ')).trim().toUpperCase() === 'CONNECT';
  if (connectApp) {
    const made = randomBytes(24).toString('hex');
    if (!appLoginUrl(url, made)) console.log('The app is left as it is: that needs the "Session pooler" connection string. Run this again with it.');
    else if (!cloudflareReady(console.log)) console.log('The app is left as it is: Cloudflare did not show the theconts-os project. Tell Claude.');
    else { dbPassword = made; appUrl = appLoginUrl(url, made); }
  }
} else {
  // A value pasted into a GitHub secret may end in a line break.
  const secret = async (name, question) => (PUBLIC ? (process.env[name] ?? '').trim() : process.env[name]) || (PROMPT ? (await askHidden(question)).trim() : '');
  dbPassword = await secret('REVIEW_DB_PASSWORD', `Password for the login ${ROLE} (Enter: leave as it is): `);
  password = await secret('REVIEW_PASSWORD', `Reviewer office password for ${OFFICE.email} (Enter: leave as it is): `);
  pin = await secret('REVIEW_PIN', `Reviewer 6-digit PIN for ${CLEANER.employeeId} and ${TECHNICIAN.employeeId} (Enter: leave as it is): `);
  if (dbPassword && !/^[A-Za-z0-9]{16,}$/.test(dbPassword)) stop('REVIEW_DB_PASSWORD needs at least 16 characters, letters and digits only (it goes in a connection string). Nothing was changed.');
  if (password && passwordRule(password)) stop(`REVIEW_PASSWORD needs ${passwordRule(password)}. Nothing was changed.`);
  if (pin && pinRule(pin)) stop(`REVIEW_PIN needs ${pinRule(pin)}. Nothing was changed.`);
  if (giveApp) {
    // Made here, masked before anything else can use it, and never shown to a person.
    dbPassword = randomBytes(24).toString('hex');
    appUrl = appLoginUrl(url, dbPassword);
    if (process.env.GITHUB_ACTIONS === 'true') for (const value of [dbPassword, appUrl]) console.log(`::add-mask::${value}`);
    hidden = [appUrl, dbPassword, ...hidden];
  }
}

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
    // What a login can reach is for the person who runs this, not for a public log.
    if (PUBLIC) { if (notes.length) console.log(`notes about the login's rights: ${notes.length}`); }
    else for (const n of notes) console.log(`note: ${n}`);
    if (problems.length) {
      if (PUBLIC) console.error(`UNSAFE: ${problems.length} problem(s). Run scripts/review-setup.mjs on a Mac to see them.`);
      else for (const p of problems) console.error(`UNSAFE: ${p}`);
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

if (PUBLIC) {
  // What was committed, asked again on a connection that had no part in writing it.
  const fresh = postgres(url, { max: 1, prepare: false, ssl: /localhost|127\.0\.0\.1/.test(url) ? false : 'require', onnotice: () => {} });
  const back = await fresh.begin(async (tx) => ({
    behind: (await drift(tx)).length,
    set: (await tx.unsafe(`select count(*)::int as n from ${SCHEMA}.users where id like 'review-login-%' and password_hash <> '${NOT_SET}'`))[0].n,
    problems: (await audit(tx)).problems.length,
  }));
  await fresh.end();
  console.log(`Read back on a new connection: ${back.set} of 3 sign-ins set, ${back.behind} column(s) behind, ${back.problems} unsafe right(s).`);
  if (back.set !== 3 || back.behind || back.problems) stop('The copy is not as it should be, and the app was not given anything. Run it again, or tell Claude.');
}

if (appUrl) {
  // The login is proved before the app is given it. A pooler can take a moment to learn a new password.
  let works = false;
  for (let i = 0; i < 5 && !works; i++) {
    if (i) await new Promise((r) => setTimeout(r, 3000));
    const login = postgres(appUrl, { max: 1, prepare: false, ssl: /localhost|127\.0\.0\.1/.test(appUrl) ? false : 'require', onnotice: () => {} });
    works = await login`select 1`.then(() => true, () => false);
    await login.end({ timeout: 1 });
  }
  if (!works || !putAppLogin(appUrl).ok) {
    console.log(`The app did NOT get the login (${works ? 'Cloudflare refused it' : 'the new login did not answer'}). ${PUBLIC ? 'Run the workflow again with app_login = new' : 'Run this again and type CONNECT'}, or tell Claude.`);
    await done(1);
  }
  console.log(PUBLIC ? 'The app has the review login. Publish the app once: Actions > Deploy Property OS > Run workflow.'
    : 'The app has the review login. Tell Claude: "publish Conts, then check the review sign-ins".');
} else if (GUIDED || PUBLIC) console.log('The app was not changed.');
await done(0);
