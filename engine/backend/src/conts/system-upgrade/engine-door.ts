// The outermost door of the supply chain engine: in front of every route, its public links and its AI connector. It
// follows the same switch (code CONTS) as the website, so the two close and open together.
import type { Env } from "../../types";
import { SAVE_TRUSTS_MS, upgradeCode, upgradeStatus, type UpgradeHome, type UpgradeStatus } from "./state";
import { anyHeld, heldCounts, hold, holdKeys, putBackRound, rememberIfEmpty, timeToLook } from "./held";
import { isRead, isTester, openedAt, ownStatus, refuse, timersPaused, REFUSED_WORDS, UPGRADE_HEADER, UPGRADE_STATUS_PATH, type Readiness } from "./door";
import { MAX_INBOUND_BYTES, isMailSender } from "../../routes/mail-inbound";

const MAIL_PATH = "/api/mail-center/inbound";
export const ARRIVED_HEADER = "X-Arrived-At";

type Run = (request: Request) => Response | Promise<Response>;

const homeOf = (env: Env): UpgradeHome => ({
  SYSTEM_UPGRADE_CODE: env.SYSTEM_UPGRADE_CODE,
  SYSTEM_UPGRADE_FORCE_OPEN_UNTIL: env.SYSTEM_UPGRADE_FORCE_OPEN_UNTIL,
  SYSTEM_UPGRADE_HOLD_KEYS: env.SYSTEM_UPGRADE_HOLD_KEYS,
  files: env.POD_BUCKET,
});

async function readiness(home: UpgradeHome, code: string | null): Promise<Readiness> {
  const counts = code ? await heldCounts(home, code) : null;
  const missing = [
    !code && "The supply chain server does not know which system it is (SYSTEM_UPGRADE_CODE).",
    holdKeys(home).size === 0 && "The key that protects email kept during maintenance is not set on the supply chain server (SYSTEM_UPGRADE_HOLD_KEYS).",
    code && !counts && "The file store of the supply chain server does not answer.",
  ].filter((m): m is string => typeof m === "string" && m !== "");
  return { missing, held: counts?.held ?? null, failed: counts?.failed ?? null };
}

/** Keeps one received email. Answers the request to go on with when it cannot be kept. */
async function keepMail(request: Request, env: Env, home: UpgradeHome, code: string): Promise<Response | Request> {
  if (!isMailSender(request, env) || Number(request.headers.get("content-length") ?? 0) > MAX_INBOUND_BYTES) return request;
  const body = await request.arrayBuffer();
  try {
    if (body.byteLength > MAX_INBOUND_BYTES) throw new Error("it is too large");
    await hold(home, code, body);
    return Response.json({ ok: true, held: true });
  } catch (e) {
    console.error("[system-upgrade] a received email could not be kept", e instanceof Error ? e.message : e);
    return new Request(request.url, { method: "POST", headers: request.headers, body });
  }
}

/** After an opening: the kept email goes in through its own route, with the time it arrived. */
function putMailBack(env: Env, home: UpgradeHome, code: string, opened: number, run: Run, ctx: ExecutionContext): void {
  const stillOpen = async () => openedAt(await upgradeStatus(home, code, null, 0)) !== null;
  ctx.waitUntil(
    putBackRound(home, code, stillOpen, async (body, at) => {
      const res = await run(new Request(`https://engine.internal${MAIL_PATH}`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-mail-secret": env.MAIL_INBOUND_SECRET ?? "", [ARRIVED_HEADER]: at },
        body,
      }));
      await res.arrayBuffer();
      if (!res.ok) throw new Error(`the mail route answered ${res.status}`);
    })
      .then(() => rememberIfEmpty(home, code, opened))
      .catch((e: unknown) => { console.error("[system-upgrade] kept email was not put back", e instanceof Error ? e.message : e); }),
  );
}

const closed = (request: Request, status: UpgradeStatus, headers: Record<string, string>) => refuse(request, status, { error: REFUSED_WORDS }, headers);

/** `allowedOrigin` says which other addresses' pages may read an answer. */
export async function engineDoor(
  request: Request, env: Env, ctx: ExecutionContext, run: Run, allowedOrigin: (origin: string | null, env: Env) => string | undefined,
): Promise<Response> {
  const path = new URL(request.url).pathname;
  if (request.method === "OPTIONS") return run(request);
  const origin = allowedOrigin(request.headers.get("origin"), env);
  const cors: Record<string, string> = origin ? { "access-control-allow-origin": origin, "access-control-expose-headers": UPGRADE_HEADER, vary: "Origin" } : {};
  const home = homeOf(env);
  const code = upgradeCode(home);
  const keepAlive = (work: Promise<unknown>) => { ctx.waitUntil(work); };
  if (path === UPGRADE_STATUS_PATH && isRead(request)) {
    const answer = await ownStatus(request, home, code, keepAlive, () => readiness(home, code), cors);
    // The timer worker asks this after an opening, when at night nobody else may.
    const reopened = code ? openedAt(await upgradeStatus(home, code, keepAlive)) : null;
    if (code && reopened !== null && timeToLook(code, reopened)) putMailBack(env, home, code, reopened, run, ctx);
    return answer;
  }
  if (!code || (isRead(request) && (path === "/" || path === "/health" || path === "/health/db"))) return run(request);

  const isMail = path === MAIL_PATH && request.method === "POST";
  const isTimer = path.startsWith("/api/conts-cron/");
  const status = await upgradeStatus(home, code, keepAlive, isMail || isTimer ? 0 : isRead(request) ? Infinity : SAVE_TRUSTS_MS);
  if (isTimer && timersPaused(status)) return closed(request, status, cors);
  if (status.phase === "closed") {
    const kept = isMail ? await keepMail(request, env, home, code) : request;
    if (kept instanceof Response) return kept;
    return (await isTester(request, status)) ? run(request) : closed(request, status, cors);
  }
  const opened = openedAt(status);
  if (opened !== null) {
    const kept = isMail && (await anyHeld(home, code, opened)) ? await keepMail(request, env, home, code) : request;
    if (timeToLook(code, opened)) putMailBack(env, home, code, opened, run, ctx);
    return kept instanceof Response ? kept : run(kept);
  }
  return run(request);
}
