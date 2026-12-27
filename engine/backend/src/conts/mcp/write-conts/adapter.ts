// Conts only (Dream Crafter AI Connector writes): the engine's adapter for the write framework (../write/). It says where
// this engine keeps the switches (app_settings, the table the email channel toggles use), how it writes its audit trail
// (services/audit.ts -> audit_events, the trail Settings > Activity reads), and how it re-enters itself as the person
// (../routes.ts innerGet / innerWrite: the same in-process door the read tools use, now with a write permit).
import { fieldLabel } from "../write/words";
import type { Env } from "../../../types";
import type { AuthUser } from "../../../services/auth";
import { hasPermission } from "../../../services/permissions";
import { meetsLevel, type AccessLevel } from "../../../services/pageAccess";
import { isSalesUser } from "../../../services/pmsAccess";
import { writeAudit } from "../../../services/audit";
import { LINK_KEY, PERSONAL_ID_KEY, redactSecrets, SIGNIN_LINK } from "../access";
import type { Gate, InvokeResult, ReadResult, WriteAdapter, WriteDb, WritePerson } from "../write/types";
import { NORMAL_BODY_LIMITS } from "./normal-allow";
import { CONTS_BODY_DROP } from "./rules";
import { WRITE_CATALOG } from "./catalog.generated";
import { WRITE_MODULES } from "./modules";
import { CONTS_WRAPPERS } from "./wrappers";

export type ContsPerson = WritePerson & { user: AuthUser };

export const personOf = (user: AuthUser): ContsPerson => ({ id: user.id, name: user.name || user.email, email: user.email, user });

/** Switch values as the Settings screen stores them: {"value": true} (services/email.ts setSetting). */
export function switchValueOn(raw: unknown): boolean {
  if (raw === null || raw === undefined) return false;
  let v: unknown = raw;
  if (typeof raw === "string") {
    try {
      v = JSON.parse(raw);
    } catch {
      v = raw;
    }
  }
  if (v && typeof v === "object" && "value" in (v as Record<string, unknown>)) v = (v as Record<string, unknown>).value;
  return v === true || v === 1 || v === "1" || v === "true";
}

export async function readSwitches(db: Env["DB"]): Promise<Set<string>> {
  const rows = await db.prepare(`SELECT key, value FROM app_settings WHERE key LIKE 'mcp.write.%'`).all<{ key: string; value: string }>();
  return new Set(rows.results.filter((r) => switchValueOn(r.value)).map((r) => r.key));
}

/** Advisory gate check for the list (the route checks again when the write runs). */
export function contsPersonMay(user: AuthUser, gates: readonly Gate[]): boolean {
  // A user built outside hydrateAuthUser (tests, scripts) may lack the Set or the map: the same fallback the gates use.
  const loose = user as Partial<AuthUser>;
  const granted = loose.permissions_set ?? loose.permissions ?? [];
  if (hasPermission(granted, "*")) return true;
  const pa = (loose.page_access ?? {}) as Record<string, string | undefined>;
  return gates.every((g) => {
    if (g.kind === "perm") return g.any.some((p) => p.startsWith("(") || hasPermission(granted, p));
    if (g.kind === "page") return meetsLevel((pa[g.key] ?? "none") as AccessLevel, g.level as AccessLevel);
    // An area the person's position never configured falls through to the coarse gate (scm/middleware/area-guard.ts).
    if (g.kind === "area") return pa[g.key] === undefined || meetsLevel(pa[g.key] as AccessLevel, g.writeLevel as AccessLevel);
    return hasPermission(granted, "scm.access") || Object.entries(pa).some(([k, l]) => k.startsWith("scm") && l !== undefined && l !== "none") || isSalesUser(user);
  });
}

export interface ContsAdapterDeps {
  env: Env;
  /** One GET as the person (../routes.ts readAs: credential and money keys already stripped). */
  read: (path: string, query?: Readonly<Record<string, string>>) => Promise<ReadResult>;
  /** The one write, in-process, as the person, with the permit header. */
  write: (method: string, path: string, body: string | null, permitId: string) => Promise<Response>;
}

async function bodyOf(res: Response): Promise<unknown> {
  const text = await res.text();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return text.slice(0, 500);
  }
}

/** Where a person approves a high-tier change (frontend src/pages/AiActions.tsx). */
export const APPROVAL_PAGE = "/ai-actions";

/** Keys whose value can open an account or a door: an invite URL, a reset link, a token, a secret. */
const SECRET_KEY = /token|secret|password|passcode|otp|totp|invite_?url|invitation_?url|reset_?(url|link)|magic|signed_?url|api_?key|private_?key|session/i;

function carriesSecret(v: unknown, depth = 0): boolean {
  if (depth > 8 || v === null || typeof v !== "object") return false;
  for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
    if (SECRET_KEY.test(k) || LINK_KEY.test(k)) return true;
    if (typeof x === "string" && (/[?&](token|code|sig|signature|key)=/i.test(x) || SIGNIN_LINK.test(x))) return true;
    if (carriesSecret(x, depth + 1)) return true;
  }
  return false;
}

/**
 * What a write's reply may tell the AI app (security review round 2, engine HIGH): a reply that can carry a token,
 * invite URL, reset link or secret (by key or by a URL with a token-like query) comes back as its status and the
 * record's id only. Everything else passes the usual secret strip.
 */
/** Routes whose whole purpose is to make a link someone outside can open (portal links, share links): their reply is
 *  status and id only, whatever its keys are called (independent review of 8cbe2dde, blocker 1). */
export const LINK_ROUTE = /(-link|\/share-link|\/portal-token|\/invite)(\/|$)/;

/** The first personal ID or bank number key anywhere in a body (nested objects and arrays included). */
export function personalIdKeyIn(v: unknown, depth = 0): string | null {
  if (depth > 20 || v === null || typeof v !== "object") return null;
  for (const [k, x] of Array.isArray(v) ? v.map((y, i) => [String(i), y] as const) : Object.entries(v as Record<string, unknown>)) {
    if (!Array.isArray(v) && PERSONAL_ID_KEY.test(k)) return k;
    const inner = personalIdKeyIn(x, depth + 1);
    if (inner) return inner;
  }
  return null;
}

export function writeReplyForModel(status: number, value: unknown, path = ""): unknown {
  if (LINK_ROUTE.test(path) || carriesSecret(value)) {
    const o = value && typeof value === "object" ? (value as Record<string, unknown>) : {};
    const id = o.id ?? o.uuid ?? o.docNo ?? o.doc_no ?? null;
    return { status, ...(id !== null && (typeof id === "string" || typeof id === "number") ? { id } : {}), note: "The reply carried a link, token or secret, so only its status and id are shown." };
  }
  return redactSecrets(value).value;
}

export function contsWriteAdapter(d: ContsAdapterDeps): WriteAdapter<ContsPerson> {
  return {
    systemName: "Dream Crafter ERP",
    approvalPlace: `Dream Crafter ERP: open AI actions (${APPROVAL_PAGE}, also linked from the AI Connector settings) while signed in as yourself`,
    catalog: WRITE_CATALOG,
    modules: WRITE_MODULES,
    wrappers: CONTS_WRAPPERS,
    db: d.env.DB as unknown as WriteDb,
    async switchesOn(keys) {
      const on = await readSwitches(d.env.DB);
      return new Set(keys.filter((k) => on.has(k)));
    },
    personMay: (p, gates) => contsPersonMay(p.user, gates),
    readAs: (_p, path, query) => d.read(path, query),
    async invoke(_p, call): Promise<InvokeResult> {
      const res = await d.write(call.method, call.path, call.body, call.permitId);
      return { status: res.status, value: writeReplyForModel(res.status, await bodyOf(res), call.path) };
    },
    bodyRefusal: (e, body) => {
      const id = personalIdKeyIn(body);
      if (id) return `${fieldLabel(id)} is a personal ID or bank number: the AI never sends one. Make this change in Dream Crafter ERP directly.`;
      const drop = CONTS_BODY_DROP[`${e.method} ${e.path}`] as readonly string[] | undefined;
      const hit = drop?.find((k) => body !== null && k in body);
      return hit ? `"${hit}" decides who holds access or money, so it is never set through the AI connector. Leave it out, or make this change in Dream Crafter ERP directly.` : null;
    },
    normalBodyRefusal: (e, body) => {
      const limit = NORMAL_BODY_LIMITS[`${e.method} ${e.path}`] as ((b: Readonly<Record<string, unknown>>) => string | null) | undefined;
      return limit ? limit(body ?? {}) : null;
    },
    async audit(row) {
      await writeAudit(d.env, {
        action: row.event === "write" ? `ai_connector.${row.actionId}` : `ai_connector.${row.event}`,
        entityType: `ai_connector:${row.module}`,
        entityId: row.path,
        summary: `${row.summary} (via AI connector${row.appName ? `, ${row.appName}` : ""}${row.event === "write" && !row.ok ? `, refused ${row.status}` : ""})`,
        meta: {
          via: row.via,
          event: row.event,
          appName: row.appName,
          approvedInAppAt: row.approvedInAppAt,
          confirmationId: row.confirmationId,
          actionId: row.actionId,
          tier: row.tier,
          method: row.method,
          path: row.path,
          status: row.status,
          ok: row.ok,
          before: redactSecrets(row.before).value,
          after: redactSecrets(row.after).value,
          changes: redactSecrets(row.changes).value,
        },
        actorId: row.personId,
        actorEmail: row.personEmail,
      });
    },
    now: () => Date.now(),
  };
}
