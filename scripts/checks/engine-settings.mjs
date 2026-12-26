// The supply chain engine's production settings name only Conts's own things. scripts/engine-production.mjs refuses to
// publish when they do not; this check says so before the merge instead of after it (#1994).
import { runCheck, runIfMain } from './_lib.mjs';

export const SETTINGS = 'engine/backend/wrangler.production.toml';
const WORKER = 'conts-scm-engine', BUCKET = 'theconts-scm', DATASET = 'conts_engine_metrics';

/** Why these settings are not safe to publish; an empty list when they are. */
export function settingsProblems(t) {
  const bad = [];
  if (!new RegExp(`^name = "${WORKER}"$`, 'm').test(t)) bad.push(`the worker is not named ${WORKER}`);
  for (const b of t.matchAll(/bucket_name = "([^"]+)"/g)) if (b[1] !== BUCKET) bad.push(`storage bucket ${b[1]} is not ${BUCKET}`);
  if (/^\s*(route|routes|workers_dev\s*=\s*false|\[triggers\]|\[\[queues|\[\[services|\[\[d1_databases|\[\[durable_objects|account_id)/m.test(t)) bad.push('it has routes, scheduled jobs, queues or another account, which this instance must not have');
  // Request timings only, into Conts's own dataset (26 Dec 2026): writing them acts on nothing outside this account.
  for (const d of t.matchAll(/^dataset = "([^"]+)"/gm)) if (d[1] !== DATASET) bad.push(`metrics dataset ${d[1]} is not ${DATASET}`);
  if (/^\s*\[\[analytics_engine/m.test(t) && !new RegExp(`^dataset = "${DATASET}"$`, 'm').test(t)) bad.push(`the metrics binding does not name ${DATASET}`);
  if (!/AUTOCOUNT_SYNC_DISABLED = "true"/.test(t) || !/AUTOCOUNT_API_URL = "https:\/\/autocount\.invalid\/"/.test(t)) bad.push('AutoCount is not switched off');
  if (/houzs(?!_OWNS_2990)/i.test(t.replace(/HOUZS_OWNS_2990/g, ''))) bad.push('it mentions Houzs');
  return bad;
}

const SAFE = `name = "${WORKER}"\nbucket_name = "${BUCKET}"\nAUTOCOUNT_SYNC_DISABLED = "true"\nAUTOCOUNT_API_URL = "https://autocount.invalid/"\nHOUZS_OWNS_2990 = "false"\n`;

export const def = {
  name: 'engine-settings',
  rule: 'the engine\'s production settings name only Conts\'s own things',
  files: () => [SETTINGS],
  scan: (text) => settingsProblems(text).map(msg => ({ line: 0, msg })),
  selfTest: {
    bad: [
      { path: SETTINGS, text: `${SAFE}# the hub: https://support.houzscentury.com\n` },
      { path: SETTINGS, text: SAFE.replace(BUCKET, 'other-bucket') },
      { path: SETTINGS, text: SAFE.replace('"true"', '"false"') },
      { path: SETTINGS, text: `${SAFE}[[analytics_engine_datasets]]\nbinding = "ERP_METRICS"\ndataset = "other_metrics"\n` },
      { path: SETTINGS, text: `${SAFE}[[analytics_engine_datasets]]\nbinding = "ERP_METRICS"\n` },
    ],
    good: [{ path: SETTINGS, text: SAFE }, { path: SETTINGS, text: `${SAFE}[[analytics_engine_datasets]]\nbinding = "ERP_METRICS"\ndataset = "conts_engine_metrics"\n` }],
  },
};

runIfMain(import.meta.url, def);
void runCheck;
