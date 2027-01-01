// What a closed Conts server says: the status address every screen and the IT Hub ask, and the refusal.
import { announced, upgradeStatus, type KeepAlive, type UpgradeHome, type UpgradeStatus } from "./state";

export const UPGRADE_HEADER = "X-System-Upgrade";
export const UPGRADE_STATUS_PATH = "/api/system-upgrade";
export const TESTER_HEADER = "X-Tester-Pass";
const TESTER_COOKIE = "hz_tester";
export const REFUSED_WORDS =
  "The system is under maintenance. This press was not accepted. If you already pressed Save before this message, check the list first.";

export const isRead = (r: Request): boolean => r.method === "GET" || r.method === "HEAD";

/** The tester code this request brings, if any. */
export function testerPass(request: Request): string {
  const sent = request.headers.get(TESTER_HEADER)?.trim();
  if (sent) return sent;
  const kept = (request.headers.get("cookie") ?? "").split(/;\s*/).find((c) => c.startsWith(`${TESTER_COOKIE}=`));
  try {
    return decodeURIComponent(kept?.slice(TESTER_COOKIE.length + 1) ?? "").trim();
  } catch {
    return "";
  }
}

/** The code only opens this door, for this window: the tester still signs in as usual. */
export async function isTester(request: Request, status: UpgradeStatus): Promise<boolean> {
  const hash = status.window?.testerHash;
  const pass = testerPass(request);
  if (!hash || !pass || pass.length > 200) return false;
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(pass)));
  let diff = 0;
  digest.forEach((b, i) => (diff |= b ^ parseInt(hash.slice(i * 2, i * 2 + 2), 16)));
  return diff === 0;
}

/** Shown on the IT Hub's page as it stands. The hub closes only a system whose `missing` is empty. */
export interface Readiness {
  missing: string[];
  held: number | null;
  failed: number | null;
}

const iso = (at: number | null | undefined): string | null => (at === null || at === undefined ? null : new Date(at).toISOString());

const json = (request: Request, status: number, body: unknown, extra: Record<string, string>): Response =>
  new Response(request.method === "HEAD" ? null : JSON.stringify(body), {
    status,
    headers: { ...extra, "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });

export const NO_CODE: UpgradeStatus = { phase: "open", window: null, forcedOpen: false, forcedOpenUntil: null };

/** GET /api/system-upgrade. The hub is asked first: an old "open" here would lift a cover or mislead the IT Hub. */
export async function ownStatus(
  request: Request, home: UpgradeHome, code: string | null, keepAlive: KeepAlive, ready: () => Promise<Readiness>, headers: Record<string, string>,
): Promise<Response> {
  const status = code ? await upgradeStatus(home, code, keepAlive, 0) : NO_CODE;
  const shown = status.phase === "open" ? null : status.window;
  const detail = new URL(request.url).searchParams.get("detail") === "1" ? await ready() : null;
  return json(request, 200, {
    state: status.phase,
    covered: code !== null,
    forcedOpen: status.forcedOpen,
    forcedOpenUntil: iso(status.forcedOpenUntil),
    changedAt: status.window?.changedAt ?? null,
    windowId: shown?.windowId ?? null,
    now: new Date().toISOString(),
    startsAt: iso(shown?.startsAt),
    serverClosesAt: iso(shown?.serverClosesAt),
    expectedEndAt: shown?.expectedEndAt ?? null,
    note: shown ? { en: shown.note, zh: "" } : null,
    ...announced(status, Date.now()),
    tester: await isTester(request, status),
    ...(detail && { ready: detail.missing.length === 0, ...detail }),
  }, headers);
}

/** `body` is the shape this server's screens read an error in. */
export const refuse = (request: Request, status: UpgradeStatus, body: Record<string, unknown>, headers: Record<string, string>): Response =>
  json(request, 503, { ...body, code: "SYSTEM_UPGRADE", message: REFUSED_WORDS, expectedEndAt: status.window?.expectedEndAt ?? null },
    { ...headers, "retry-after": "60", [UPGRADE_HEADER]: "closed" });

/** From the announced time on, 90 seconds before the door closes, no timer starts: none is cut in the middle. */
export const timersPaused = (status: UpgradeStatus): boolean =>
  status.phase === "closed" || (status.phase === "soon" && Date.now() >= (status.window?.startsAt ?? Infinity));

/** When the system last opened, for work that waited for it; null while it is not open or was never closed. */
export function openedAt(status: UpgradeStatus): number | null {
  if (status.forcedOpen) return 0;
  const { window } = status;
  if (status.phase !== "open" || !window || window.changedAt === 0) return null;
  return window.on && Date.now() >= (window.startsAt ?? 0) ? null : window.changedAt;
}
