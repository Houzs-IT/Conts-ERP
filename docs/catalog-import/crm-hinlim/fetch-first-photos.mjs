import { execFile } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import sharp from "sharp";
import { runInParallel } from "./run-in-parallel.mjs";

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const ENGINE_DEV_VARS = join(REPO_ROOT, "engine", "backend", ".dev.vars");
const MIGRATION_0346 = join(REPO_ROOT, "migrations-pg", "0346_crm_hinlim_skus.sql");
const flagValue = (name) => process.argv.find((arg) => arg.startsWith(`--${name}=`))?.slice(name.length + 3) ?? null;
const OUTPUT_DIR = flagValue("photos") ?? join(homedir(), "Downloads", "hinlim-photos");
const ONLY_OUR_CODES = flagValue("only")?.split(",").map((code) => code.trim()).filter(Boolean) ?? null;
const API_BASE = "https://pim.hinlim.com:11115/api/v1";
const SFTP_BASE = "sftp://pim.hinlim.com:2022";
const SFTP_CURL = process.platform === "win32" ? "C:\\Program Files\\Git\\mingw64\\bin\\curl.exe" : "curl";
const MAX_IDS_PER_DETAIL_CALL = 100;
const DISPLAY_WIDTH_PX = 800;
const THUMB_WIDTH_PX = 400;
const WEBP_QUALITY = 80;
const PARALLEL_DOWNLOADS = 8;
const execFileAsync = promisify(execFile);
const MAX_PHOTO_BYTES = 50 * 1024 * 1024;

function readHinlimLogin() {
  const loginValues = { HINLIM_API_USER: process.env.HINLIM_API_USER, HINLIM_API_PASSWORD: process.env.HINLIM_API_PASSWORD };
  const devVarsLines = loginValues.HINLIM_API_USER || !existsSync(ENGINE_DEV_VARS) ? [] : readFileSync(ENGINE_DEV_VARS, "utf8").split(/\r?\n/);
  for (const line of devVarsLines) {
    const match = line.match(/^(HINLIM_API_USER|HINLIM_API_PASSWORD)\s*=\s*(.*)$/);
    if (match) loginValues[match[1]] = match[2].trim().replace(/^["']|["']$/g, "");
  }
  if (!loginValues.HINLIM_API_USER || !loginValues.HINLIM_API_PASSWORD) {
    throw new Error(`HINLIM_API_USER / HINLIM_API_PASSWORD missing in the environment and in ${ENGINE_DEV_VARS}`);
  }
  return { user: loginValues.HINLIM_API_USER, password: loginValues.HINLIM_API_PASSWORD };
}

function readOurHinlimSkus() {
  const migrationSql = readFileSync(MIGRATION_0346, "utf8");
  const skuPattern = /"code":\s*"([^"]+)"[\s\S]*?"supplier_sku":\s*"([^"]+)"/g;
  const ourCodeByHinlimCode = new Map();
  for (const match of migrationSql.matchAll(skuPattern)) ourCodeByHinlimCode.set(match[2], match[1]);
  return ourCodeByHinlimCode;
}

async function postJson(path, body, token) {
  const headers = { Accept: "application/json", "Content-Type": "application/json" };
  if (token) headers.Authorization = `Bearer ${token}`;
  const response = await fetch(`${API_BASE}${path}`, { method: "POST", headers, body: JSON.stringify(body) });
  if (!response.ok) throw new Error(`${path} returned HTTP ${response.status}`);
  const parsedBody = await response.json();
  if (parsedBody?.result !== true) throw new Error(`${path} returned result=${String(parsedBody?.result)}`);
  return parsedBody;
}

function pickFirstPhoto(product) {
  const photos = (Array.isArray(product.Assets) ? product.Assets : []).filter((asset) => asset?.type === "p");
  return photos.find((asset) => asset.file === `${product.Id}.jpg`) ?? photos[0] ?? null;
}

async function downloadOverSftp(remotePath, login) {
  const curlConfig = `user = "${login.user}:${login.password}"\n`;
  const pendingCurl = execFileAsync(SFTP_CURL, ["-sS", "-k", "--connect-timeout", "20", "--max-time", "120", "--retry", "2", "-K", "-", `${SFTP_BASE}${remotePath}`], {
    encoding: "buffer",
    maxBuffer: MAX_PHOTO_BYTES,
  });
  pendingCurl.child.stdin.end(curlConfig);
  const { stdout } = await pendingCurl;
  return stdout;
}

const toFileName = (hinlimCode) => hinlimCode.replaceAll("/", "-");

async function saveWebpVersions(jpegBytes, hinlimCode) {
  const displayPath = join(OUTPUT_DIR, `${toFileName(hinlimCode)}.webp`);
  const thumbPath = join(OUTPUT_DIR, `${toFileName(hinlimCode)}-thumb.webp`);
  const displayInfo = await sharp(jpegBytes).resize({ width: DISPLAY_WIDTH_PX, withoutEnlargement: true }).webp({ quality: WEBP_QUALITY }).toFile(displayPath);
  const thumbInfo = await sharp(jpegBytes).resize({ width: THUMB_WIDTH_PX, withoutEnlargement: true }).webp({ quality: WEBP_QUALITY }).toFile(thumbPath);
  return { displayBytes: displayInfo.size, thumbBytes: thumbInfo.size };
}

async function main() {
  const login = readHinlimLogin();
  const ourCodeByHinlimCode = readOurHinlimSkus();
  console.log(`0346 SKUs with a Hinlim code: ${ourCodeByHinlimCode.size}`);
  mkdirSync(OUTPUT_DIR, { recursive: true });
  const manifestPath = join(OUTPUT_DIR, "manifest.json");
  const previousManifest = existsSync(manifestPath) ? JSON.parse(readFileSync(manifestPath, "utf8")) : {};
  const manifest = { ...previousManifest };

  const { token } = await postJson("/login", { apiClientId: login.user, password: login.password });
  const hinlimCodes = [...ourCodeByHinlimCode.keys()].filter((hinlimCode) => !ONLY_OUR_CODES || ONLY_OUR_CODES.includes(ourCodeByHinlimCode.get(hinlimCode)));
  const productsByCode = new Map();
  for (let offset = 0; offset < hinlimCodes.length; offset += MAX_IDS_PER_DETAIL_CALL) {
    const detailResponse = await postJson("/product", { id: hinlimCodes.slice(offset, offset + MAX_IDS_PER_DETAIL_CALL) }, token);
    for (const product of detailResponse.products ?? []) productsByCode.set(String(product.Id), product);
  }

  const notInApi = [];
  const withoutPhoto = [];
  const failedDownloads = [];
  let downloadedCount = 0;
  let unchangedCount = 0;
  await runInParallel(hinlimCodes, PARALLEL_DOWNLOADS, async (hinlimCode) => {
    const product = productsByCode.get(hinlimCode);
    if (!product) { notInApi.push(hinlimCode); return; }
    const firstPhoto = pickFirstPhoto(product);
    if (!firstPhoto) { withoutPhoto.push(hinlimCode); return; }
    const isUnchanged = previousManifest[hinlimCode]?.hash === firstPhoto.hash && existsSync(join(OUTPUT_DIR, `${toFileName(hinlimCode)}.webp`));
    if (isUnchanged) { unchangedCount += 1; return; }
    try {
      const jpegBytes = await downloadOverSftp(firstPhoto.path, login);
      if (jpegBytes.length !== firstPhoto.size) throw new Error(`size ${jpegBytes.length}, API says ${firstPhoto.size}`);
      const savedSizes = await saveWebpVersions(jpegBytes, hinlimCode);
      manifest[hinlimCode] = {
        ourCode: ourCodeByHinlimCode.get(hinlimCode),
        name: product.Name,
        sourcePath: firstPhoto.path,
        sourceBytes: firstPhoto.size,
        hash: firstPhoto.hash,
        updatedAt: firstPhoto.updated_at,
        ...savedSizes,
      };
      downloadedCount += 1;
      if (downloadedCount % 25 === 0) {
        writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
        console.log(`downloaded ${downloadedCount}...`);
      }
    } catch (downloadError) {
      failedDownloads.push(`${hinlimCode}: ${downloadError instanceof Error ? downloadError.message : String(downloadError)}`);
    }
  });
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));

  const savedEntries = Object.values(manifest);
  const sumOf = (field) => savedEntries.reduce((total, entry) => total + (entry[field] ?? 0), 0);
  console.log(`downloaded ${downloadedCount}, unchanged ${unchangedCount}, saved in total ${savedEntries.length}`);
  console.log(`original JPG ${(sumOf("sourceBytes") / 1e6).toFixed(1)} MB, WebP ${DISPLAY_WIDTH_PX}px ${(sumOf("displayBytes") / 1e6).toFixed(1)} MB, thumbs ${(sumOf("thumbBytes") / 1e6).toFixed(1)} MB`);
  console.log(`not in Hinlim API (${notInApi.length}): ${notInApi.join(", ")}`);
  console.log(`in API but no photo (${withoutPhoto.length}): ${withoutPhoto.join(", ")}`);
  console.log(`failed (${failedDownloads.length}):${failedDownloads.length ? "\n  " + failedDownloads.join("\n  ") : ""}`);
  console.log(`folder: ${OUTPUT_DIR}`);
  if (failedDownloads.length) process.exitCode = 1;
}

main().catch((fatalError) => {
  console.error(fatalError instanceof Error ? fatalError.message : fatalError);
  process.exitCode = 1;
});
