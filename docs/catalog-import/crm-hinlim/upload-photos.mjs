import { execFile } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import postgres from "postgres";
import { runInParallel } from "./run-in-parallel.mjs";

const USAGE = "node docs/catalog-import/crm-hinlim/upload-photos.mjs --target=staging|production [--photos=<dir>] [--only=FUR-HLM-133064,...] [--apply]";
const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const ENGINE_BACKEND = join(REPO_ROOT, "engine", "backend");
const flagValue = (name) => process.argv.find((arg) => arg.startsWith(`--${name}=`))?.slice(name.length + 3) ?? null;
const PHOTO_DIR = flagValue("photos") ?? join(homedir(), "Downloads", "hinlim-photos");
const BUCKET_BY_PROJECT_REF = { ecgyrmblqfxvbfjlqkdq: "theconts-scm-staging", cweomoenhsjvsxfsmiiw: "theconts-scm" };
const CONTS_CLOUDFLARE_ACCOUNT_ID = "3a9ff01edda85702f9e2649fb340f1cc";
const THE_CONTS_COMPANY_ID = 1;
const MFG_PHOTO_PREFIX = "mfg-product-photos/";
const HINLIM_KEY_TAG = "hinlim-";
const WEBP_MIME = "image/webp";
const PARALLEL_UPLOADS = 8;
const execFileAsync = promisify(execFile);

const toFileName = (hinlimCode) => hinlimCode.replaceAll("/", "-");

function readArgs() {
  const target = flagValue("target");
  if (target !== "staging" && target !== "production") throw new Error(`--target must be staging or production\n${USAGE}`);
  const onlyCodes = flagValue("only")?.split(",").map((code) => code.trim()).filter(Boolean) ?? null;
  return { target, onlyCodes, shouldApply: process.argv.includes("--apply") };
}

function readDatabaseUrl(target) {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
  const envKey = `DATABASE_URL_${target.toUpperCase()}`;
  for (const line of readFileSync(join(REPO_ROOT, ".dev.vars"), "utf8").split(/\r?\n/)) {
    const match = line.match(/^([A-Z0-9_]+)\s*=\s*(.*)$/);
    if (match?.[1] === envKey) return match[2].trim().replace(/^["']|["']$/g, "");
  }
  throw new Error(`${envKey} missing in .dev.vars`);
}

function projectRefOf(databaseUrl) {
  return Object.keys(BUCKET_BY_PROJECT_REF).find((projectRef) => databaseUrl.includes(projectRef)) ?? null;
}

async function putToR2(bucket, key, filePath) {
  try {
    await execFileAsync(
      "npx",
      ["wrangler", "r2", "object", "put", `${bucket}/${key}`, "--file", filePath, "--content-type", WEBP_MIME, "--remote"],
      { cwd: ENGINE_BACKEND, shell: process.platform === "win32", encoding: "utf8", env: { ...process.env, CLOUDFLARE_ACCOUNT_ID: CONTS_CLOUDFLARE_ACCOUNT_ID } },
    );
  } catch (putError) {
    throw new Error(`R2 put failed for ${key}: ${(putError.stderr || putError.stdout || putError.message || "").slice(-300)}`);
  }
}

async function readHinlimProducts(sql) {
  return sql`
    select p.id, p.code, p.status,
           (select count(*)::int from scm.mfg_product_photos ph where ph.product_id = p.id) as photo_count,
           exists (select 1 from scm.mfg_product_photos ph where ph.product_id = p.id and ph.is_primary) as has_primary,
           exists (select 1 from scm.mfg_product_photos ph where ph.product_id = p.id and ph.r2_key like ${`${MFG_PHOTO_PREFIX}%/${HINLIM_KEY_TAG}%`}) as has_hinlim_photo
      from scm.mfg_products p
     where p.company_id = ${THE_CONTS_COMPANY_ID} and p.code like '%-HLM-%'`;
}

async function insertPhotoRow(sql, productId, r2Key, sizeBytes) {
  const inserted = await sql`
    insert into scm.mfg_product_photos (company_id, product_id, r2_key, thumb_key, sort_order, is_primary, mime_type, size_bytes)
    select ${THE_CONTS_COMPANY_ID}, ${productId}, ${r2Key}, ${`${r2Key}.thumb`},
           coalesce((select max(sort_order) + 1 from scm.mfg_product_photos where product_id = ${productId}), 0),
           not exists (select 1 from scm.mfg_product_photos where product_id = ${productId} and is_primary),
           ${WEBP_MIME}, ${sizeBytes}
    on conflict (r2_key) do nothing`;
  return inserted.count === 1;
}

function planUploads(manifest, productsByCode, onlyCodes) {
  const planned = [];
  const skipped = { notInDatabase: [], alreadyHasHinlimPhoto: 0, missingFile: [] };
  for (const [hinlimCode, photoEntry] of Object.entries(manifest)) {
    if (onlyCodes && !onlyCodes.includes(photoEntry.ourCode)) continue;
    const product = productsByCode.get(photoEntry.ourCode);
    if (!product) { skipped.notInDatabase.push(photoEntry.ourCode); continue; }
    if (product.has_hinlim_photo) { skipped.alreadyHasHinlimPhoto += 1; continue; }
    const displayFile = join(PHOTO_DIR, `${toFileName(hinlimCode)}.webp`);
    const thumbFile = join(PHOTO_DIR, `${toFileName(hinlimCode)}-thumb.webp`);
    if (!existsSync(displayFile) || !existsSync(thumbFile)) { skipped.missingFile.push(photoEntry.ourCode); continue; }
    const r2Key = `${MFG_PHOTO_PREFIX}${product.id}/${HINLIM_KEY_TAG}${photoEntry.hash}.webp`;
    planned.push({ product, r2Key, displayFile, thumbFile, sizeBytes: statSync(displayFile).size, willBePrimary: !product.has_primary });
  }
  return { planned, skipped };
}

async function main() {
  const { target, onlyCodes, shouldApply } = readArgs();
  const databaseUrl = readDatabaseUrl(target);
  const projectRef = projectRefOf(databaseUrl);
  if (!projectRef) throw new Error(`DATABASE_URL_${target.toUpperCase()} is not a known Conts project`);
  const bucket = BUCKET_BY_PROJECT_REF[projectRef];
  console.log(`Target: ${target} database ${projectRef}, R2 bucket ${bucket}${shouldApply ? "" : " (dry run)"}`);

  const manifest = JSON.parse(readFileSync(join(PHOTO_DIR, "manifest.json"), "utf8"));
  const sql = postgres(databaseUrl, { prepare: false, max: 1 });
  try {
    const hinlimProducts = await readHinlimProducts(sql);
    const productsByCode = new Map(hinlimProducts.map((product) => [product.code, product]));
    const statusCounts = hinlimProducts.reduce((counts, product) => ({ ...counts, [product.status]: (counts[product.status] ?? 0) + 1 }), {});
    console.log(`-HLM- SKUs in database: ${hinlimProducts.length} ${JSON.stringify(statusCounts)}, with any photo already: ${hinlimProducts.filter((product) => product.photo_count > 0).length}`);

    const { planned, skipped } = planUploads(manifest, productsByCode, onlyCodes);
    console.log(`To upload: ${planned.length} (${planned.filter((upload) => upload.willBePrimary).length} become the primary photo), already done: ${skipped.alreadyHasHinlimPhoto}`);
    if (skipped.notInDatabase.length) console.log(`Not in database (${skipped.notInDatabase.length}): ${skipped.notInDatabase.join(", ")}`);
    if (skipped.missingFile.length) console.log(`Photo file missing (${skipped.missingFile.length}): ${skipped.missingFile.join(", ")}`);
    if (planned[0]) console.log(`Example: ${planned[0].product.code} -> ${planned[0].r2Key} (+ .thumb)`);
    if (!shouldApply) { console.log("Dry run: nothing uploaded or written. Add --apply to run."); return; }

    let insertedCount = 0;
    await runInParallel(planned, PARALLEL_UPLOADS, async (upload) => {
      await Promise.all([
        putToR2(bucket, upload.r2Key, upload.displayFile),
        putToR2(bucket, `${upload.r2Key}.thumb`, upload.thumbFile),
      ]);
      if (await insertPhotoRow(sql, upload.product.id, upload.r2Key, upload.sizeBytes)) insertedCount += 1;
      console.log(`  ${upload.product.code} done (${insertedCount}/${planned.length})`);
    });
    console.log(`Uploaded and linked ${insertedCount} photos.`);
  } finally {
    await sql.end();
  }
}

main().catch((fatalError) => {
  console.error(fatalError instanceof Error ? fatalError.message : fatalError);
  process.exitCode = 1;
});
