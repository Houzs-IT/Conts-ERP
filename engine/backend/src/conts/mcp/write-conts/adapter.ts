// Conts only (Dream Crafter AI Connector writes): the engine's adapter for the write framework (../write/). It says where
// this engine keeps the switches (app_settings, the table the email channel toggles use), how it writes its audit trail
// (services/audit.ts -> audit_events, the trail Settings > Activity reads), and how it re-enters itself as the person
// (../routes.ts innerGet / innerWrite: the same in-process door the read tools use, now with a write permit).
import type { Env } from "../../../types";
import type { AuthUser } from "../../../services/auth";
import { hasPermission } from "../../../services/permissions";
import { meetsLevel, type AccessLevel } from "../../../services/pageAccess";
import { isSalesUser } from "../../../services/pmsAccess";
import { writeAudit } from "../../../services/audit";
import { redactSecrets } from "../access";
import type { Gate, InvokeResult, ReadResult, WriteAdapter, WriteDb, WritePerson } from "../write/types";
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
  read: (path: string) => Promise<ReadResult>;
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

export function contsWriteAdapter(d: ContsAdapterDeps): WriteAdapter<ContsPerson> {
  return {
    systemName: "Dream Crafter ERP",
    catalog: WRITE_CATALOG,
    modules: WRITE_MODULES,
    wrappers: CONTS_WRAPPERS,
    db: d.env.DB as unknown as WriteDb,
    async switchesOn(keys) {
      const on = await readSwitches(d.env.DB);
      return new Set(keys.filter((k) => on.has(k)));
    },
    personMay: (p, gates) => contsPersonMay(p.user, gates),
    readAs: (_p, path) => d.read(path),
    async invoke(_p, call): Promise<InvokeResult> {
      const res = await d.write(call.method, call.path, call.body, call.permitId);
      return { status: res.status, value: redactSecrets(await bodyOf(res)).value };
    },
    async audit(row) {
      await writeAudit(d.env, {
        action: `ai_connector.${row.actionId}`,
        entityType: `ai_connector:${row.module}`,
        entityId: row.path,
        summary: `${row.summary} (via AI connector${row.ok ? "" : `, refused ${row.status}`})`,
        meta: {
          via: row.via,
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
