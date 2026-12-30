// Builds the engine store review copy's database: the structure this repository's migrations make, then invented rows
// (seed.mjs). Run by .github/workflows/review-engine-copy.yml, or by hand:
//
//   SCRATCH_DATABASE_URL=postgres://postgres@127.0.0.1:5432/postgres node scripts/review-engine/build.mjs
//
//   SCRATCH_DATABASE_URL  required: a Postgres 16 server on this machine, where the build is rehearsed
//   REVIEW_DATABASE_URL   the copy's own database (its admin login). Without it the rehearsal is all that happens
//   REVIEW_PROJECT_REF    the project that address must belong to
//   REVIEW_APP_PASSWORD   the password of the copy's `review_app` login; needed until the login exists
//   MODE                  plan (default) writes nothing outside this machine; apply empties and builds the copy
//   CONFIRM               apply only: REBUILD THE ENGINE REVIEW COPY
//   PG_DUMP               optional: the pg_dump to use
//
// It refuses the live and staging projects, any other project than the one named, and a database holding tables that an
// earlier run did not make. The log may be public: no address, password or row is printed.
//
// After an apply to a hosted project it sets the REST API's exposed schemas (public, scm) on the role authenticator.
//
// RE-RUN: each apply empties the copy and builds it again, so nothing is doubled; what reviewers typed is gone and the
// dates move to that day.
import { buildCopy, buildStructure, checkTarget, CONFIRM_PHRASE, exposeSchemas, freshDatabase, isLoopback, open, targetProblem } from './lib.mjs';

const env = (name) => String(process.env[name] ?? '').trim();
const SCRATCH = env('SCRATCH_DATABASE_URL');
const TARGET = env('REVIEW_DATABASE_URL');
const REF = env('REVIEW_PROJECT_REF');
const PASSWORD = env('REVIEW_APP_PASSWORD');
const APPLY = env('MODE').toLowerCase() === 'apply';
const say = (m) => console.log(m);

/** A server's message can quote a value: keep what comes before the colon, and take out every part of the addresses. */
function reason(e) {
  let text = e.code ? `${[e.code, e.table_name, e.column_name, e.constraint_name].filter(Boolean).join(' ')} ${String(e.message).replace(/:\s.*$/s, '')}` : String(e.message).split('\n')[0];
  const secrets = [TARGET, PASSWORD, REF];
  try {
    const u = new URL(TARGET);
    secrets.push(u.hostname, u.username, u.password, decodeURIComponent(u.password));
  } catch { /* no address given */ }
  for (const s of secrets) if (s.length > 7 && s !== '127.0.0.1') text = text.replaceAll(s, '***');
  return text;
}

async function main() {
  if (!isLoopback(SCRATCH)) throw new Error('SCRATCH_DATABASE_URL must be a Postgres server on this machine');
  if (APPLY) {
    if (env('CONFIRM') !== CONFIRM_PHRASE) throw new Error(`MODE=apply needs CONFIRM="${CONFIRM_PHRASE}"`);
    if (!TARGET) throw new Error('MODE=apply needs REVIEW_DATABASE_URL');
  }
  if (TARGET) {
    const problem = targetProblem(TARGET, REF);
    if (problem) throw new Error(problem);
  }
  say(`mode: ${APPLY ? 'apply' : 'plan'}`);

  const structure = await buildStructure(SCRATCH, env('PG_DUMP') || 'pg_dump');
  say(`structure: ${structure.statements.length} statements from the migrations`);
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kuala_Lumpur' }).format(new Date());
  // The whole build, on this machine first: a seed that no longer fits the schema stops here.
  const rehearsal = await freshDatabase(SCRATCH, 'review_rehearsal');
  await buildCopy({ url: rehearsal, structure, today, password: PASSWORD || 'rehearsal-only-password-000000' });
  say('rehearsal on this machine: built and read back');
  // The login is shared by the whole scratch server: give it no password anyone knows.
  const scratch = open(SCRATCH);
  await scratch.unsafe('alter role review_app nologin');
  await scratch.end({ timeout: 5 });

  if (!TARGET) return say('no review database is set (REVIEW_DATABASE_URL): nothing else to do');
  if (!APPLY) {
    await checkTarget(TARGET);
    return say('plan finished: the review database may be built; nothing was written to it');
  }
  await buildCopy({ url: TARGET, structure, today, password: PASSWORD || null });
  say('the review copy is built and read back on a fresh connection');
  if (isLoopback(TARGET)) return;
  say(await exposeSchemas(TARGET) ? 'REST API: asked to serve the schemas public and scm (the publish workflow checks it)'
    : 'REST API: could not set the exposed schemas; add public and scm in the project\'s API settings');
}

main().catch((e) => {
  console.error(`FAILED: ${reason(e)}`);
  process.exit(1);
});
