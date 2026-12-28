// Hands the app the review login (the Pages secret REVIEW_DATABASE_URL) so nobody assembles a connection string by
// hand (scripts/review-setup.mjs). The password goes to wrangler on its input; nothing here prints it.
import { existsSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const PROJECT = 'theconts-os';

/** The review login on the same server as the admin connection: a Supabase pooler string, or a database on this
 *  machine. Null for anything else (the direct db.<ref>.supabase.co address is not one the app can use). */
export function appLoginUrl(adminUrl, password) {
  const u = new URL(adminUrl);
  const ref = u.username.match(/^postgres\.([a-z0-9]{20})$/)?.[1];
  const pooled = ref && /\.pooler\.supabase\.com$/.test(u.hostname);
  if (!pooled && !/^(127\.0\.0\.1|localhost)$/.test(u.hostname)) return null;
  u.username = pooled ? `pos_review.${ref}` : 'pos_review';
  u.password = password;
  if (pooled) { u.port = '5432'; u.search = '?sslmode=require'; }
  return u.toString();
}

/** The "Conts ERP" Cloudflare account, as the workflow that publishes the app names it. */
function accountId() {
  const workflow = readFileSync(`${ROOT}/.github/workflows/deploy-property-os.yml`, 'utf8');
  return workflow.match(/CLOUDFLARE_ACCOUNT_ID: ([0-9a-f]{32})/)?.[1];
}

function wrangler(args, options = {}) {
  const bin = process.env.REVIEW_WRANGLER_JS || `${ROOT}/node_modules/wrangler/bin/wrangler.js`;
  if (!existsSync(bin)) return { ok: false, out: '' };
  const id = process.env.CLOUDFLARE_ACCOUNT_ID || accountId();
  const env = id ? { ...process.env, CLOUDFLARE_ACCOUNT_ID: id } : { ...process.env };
  // Wrangler needs Cloudflare only, not the database or the reviewer's sign-ins.
  for (const name of ['DATABASE_URL', 'REVIEW_DB_PASSWORD', 'REVIEW_PASSWORD', 'REVIEW_PIN']) delete env[name];
  const r = spawnSync(process.execPath, [bin, ...args], { cwd: ROOT, env, encoding: 'utf8', ...options });
  return { ok: r.status === 0, out: `${r.stdout ?? ''}${r.stderr ?? ''}` };
}

const seesProject = () => {
  const list = wrangler(['pages', 'project', 'list']);
  return list.ok && new RegExp(`\\b${PROJECT}\\b`).test(list.out);
};

/** True when wrangler can reach the app's project, signing in through the browser first if it has to. */
export function cloudflareReady(say) {
  if (seesProject()) return true;
  say('Cloudflare needs a sign-in. A browser window opens: sign in to the Conts ERP account and press Allow.');
  wrangler(['login'], { stdio: 'inherit' });
  return seesProject();
}

/** Without signing in (a workflow has no browser): whether wrangler sees the app's project and its secrets (`ok`),
 *  and whether the app already holds a review login (`has`). Secret names only; Cloudflare returns no values. */
export function appLoginState() {
  if (!seesProject()) return { ok: false, has: false };
  const list = wrangler(['pages', 'secret', 'list', '--project-name', PROJECT]);
  return { ok: list.ok, has: /\bREVIEW_DATABASE_URL\b/.test(list.out) };
}

export const putAppLogin = (url) => wrangler(['pages', 'secret', 'put', 'REVIEW_DATABASE_URL', '--project-name', PROJECT], { input: url });
